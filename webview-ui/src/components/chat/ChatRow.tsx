import { COMMAND_OUTPUT_STRING, COMMAND_REQ_APP_STRING } from "@shared/combineCommandSequences"
import {
	ClineApiReqInfo,
	ClineAskQuestion,
	ClineAskUseMcpServer,
	ClineMessage,
	ClinePlanModeResponse,
	ClineSayGenerateExplanation, // CARETI MODIFICATION: Added for generate_explanation UI
	ClineSayTool,
	COMPLETION_RESULT_CHANGES_FLAG,
} from "@shared/ExtensionMessage"
import { BooleanRequest, EmptyRequest, StringRequest } from "@shared/proto/cline/common"
import { VSCodeButton, VSCodeProgressRing } from "@vscode/webview-ui-toolkit/react"
import deepEqual from "fast-deep-equal"
import React, { MouseEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSize } from "react-use"
import styled from "styled-components"
// CARETI MODIFICATION: PersonaAvatar import for persona system
import PersonaAvatar from "@/careti/components/PersonaAvatar"
import PersonaMessageLayout from "@/careti/components/PersonaMessageLayout"
import { useCaretiState } from "@/careti/context/CaretiStateContext"
// CARETI MODIFICATION: use brand-aware generated assets path for image fallback
import { getBrandGeneratedAssetsDirName } from "@/careti/utils/brand-utils"
// CARETI MODIFICATION: use CaretiWebviewLogger for webview logs
import WebviewLogger from "@/careti/utils/CaretiWebviewLogger"
import { t } from "@/careti/utils/i18n"
import { OptionsButtons } from "@/components/chat/OptionsButtons"
import TaskFeedbackButtons from "@/components/chat/TaskFeedbackButtons"
import { CheckmarkControl } from "@/components/common/CheckmarkControl"
import CodeBlock, { CODE_BLOCK_BG_COLOR } from "@/components/common/CodeBlock"
import { WithCopyButton } from "@/components/common/CopyButton"
import MarkdownBlock from "@/components/common/MarkdownBlock"
import McpResponseDisplay from "@/components/mcp/chat-display/McpResponseDisplay"
import McpResourceRow from "@/components/mcp/configuration/tabs/installed/server-row/McpResourceRow"
import McpToolRow from "@/components/mcp/configuration/tabs/installed/server-row/McpToolRow"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { CaretAccountServiceClient, FileServiceClient, UiServiceClient } from "@/services/grpc-client"
import { findMatchingResourceOrTemplate, getMcpServerDisplayName } from "@/utils/mcp"
import { CheckpointControls } from "../common/CheckpointControls"
import CodeAccordian, { cleanPathPrefix } from "../common/CodeAccordian"
import { ErrorBlockTitle } from "./ErrorBlockTitle"
import ErrorRow from "./ErrorRow"
// CARETI MODIFICATION: Import RequestStartRow for unified UI (ThinkingRow is rendered inside RequestStartRow)
import { RequestStartRow } from "./RequestStartRow"
// CARETI MODIFICATION: Import CompletionOutputRow for task completed UI (ported from ref-cline)
import { CompletionOutputRow } from "./CompletionOutputRow"
import HookMessage from "./HookMessage"
import NewTaskPreview from "./NewTaskPreview"
import QuoteButton from "./QuoteButton"
import ReportBugPreview from "./ReportBugPreview"
import UserMessage from "./UserMessage"

const normalColor = "var(--vscode-foreground)"
const errorColor = "var(--vscode-errorForeground)"
const successColor = "var(--vscode-charts-green)"
const _cancelledColor = "var(--vscode-descriptionForeground)"
const logger = new WebviewLogger("ChatRow")

// CARETI MODIFICATION: Direct Careti login handler matching CaretiProvider pattern
const handleCaretLogin = () => {
	CaretAccountServiceClient.caretAccountLoginClicked(EmptyRequest.create()).catch((err) =>
		console.error(t("providers.careti.loginError", "settings"), err),
	)
}

const ChatRowContainer = styled.div`
	padding: 10px 6px 10px 15px;
	position: relative;

	&:hover ${CheckpointControls} {
		opacity: 1;
	}
`

// CARETI MODIFICATION: Import Mode type for ChatRow props
import { Mode } from "@shared/storage/types"

interface ChatRowProps {
	message: ClineMessage
	isExpanded: boolean
	onToggleExpand: (ts: number) => void
	lastModifiedMessage?: ClineMessage
	isLast: boolean
	onHeightChange: (isTaller: boolean) => void
	inputValue?: string
	sendMessageFromChatRow?: (text: string, images: string[], files: string[]) => void
	onSetQuote: (text: string) => void
	// CARETI MODIFICATION: Additional props for ThinkingRow, RequestStartRow and UI improvements
	onCancelCommand?: () => void
	mode?: Mode
	reasoningContent?: string
	responseStarted?: boolean
	isRequestInProgress?: boolean
	clineMessages?: ClineMessage[]
}

export interface QuoteButtonState {
	visible: boolean
	top: number
	left: number
	selectedText: string
}

interface ChatRowContentProps extends Omit<ChatRowProps, "onHeightChange"> {}

export const ProgressIndicator = () => (
	<div
		style={{
			width: "16px",
			height: "16px",
			display: "flex",
			alignItems: "center",
			justifyContent: "center",
		}}>
		<div style={{ transform: "scale(0.55)", transformOrigin: "center" }}>
			<VSCodeProgressRing />
		</div>
	</div>
)

// CARETI MODIFICATION: avatar를 받으면 본문 왼쪽에 띄운다 (#13)
const Markdown = memo(({ markdown, avatar }: { markdown?: string; avatar?: React.ReactNode }) => {
	return (
		<div
			style={{
				wordBreak: "break-word",
				overflowWrap: "anywhere",
				marginBottom: -15,
				marginTop: -15,
				overflow: "hidden", // contain child margins so that parent diff matches height of children
			}}>
			<PersonaMessageLayout avatar={avatar}>
				<MarkdownBlock markdown={markdown} />
			</PersonaMessageLayout>
		</div>
	)
})

const ChatRow = memo(
	(props: ChatRowProps) => {
		const { isLast, onHeightChange, message } = props
		// Store the previous height to compare with the current height
		// This allows us to detect changes without causing re-renders
		const prevHeightRef = useRef(0)

		const [chatrow, { height }] = useSize(
			<ChatRowContainer>
				<ChatRowContent {...props} />
			</ChatRowContainer>,
		)

		useEffect(() => {
			// used for partials command output etc.
			// NOTE: it's important we don't distinguish between partial or complete here since our scroll effects in chatview need to handle height change during partial -> complete
			const isInitialRender = prevHeightRef.current === 0 // prevents scrolling when new element is added since we already scroll for that
			// height starts off at Infinity
			if (isLast && height !== 0 && height !== Infinity && height !== prevHeightRef.current) {
				if (!isInitialRender) {
					onHeightChange(height > prevHeightRef.current)
				}
				prevHeightRef.current = height
			}
		}, [height, isLast, onHeightChange, message])

		// we cannot return null as virtuoso does not support it so we use a separate visibleMessages array to filter out messages that should not be rendered
		return chatrow
	},
	// memo does shallow comparison of props, so we need to do deep comparison of arrays/objects whose properties might change
	deepEqual,
)

export default ChatRow

export const ChatRowContent = memo(
	({
		message,
		isExpanded,
		onToggleExpand,
		lastModifiedMessage,
		isLast,
		inputValue,
		sendMessageFromChatRow,
		onSetQuote,
		// CARETI MODIFICATION: Additional props for RequestStartRow
		mode,
		reasoningContent,
		responseStarted,
		clineMessages = [],
	}: ChatRowContentProps) => {
		// CARETI MODIFICATION: Use featureConfig from ExtensionState instead of getCurrentFeatureConfig
		const {
			mcpServers,
			mcpMarketplaceCatalog,
			onRelinquishControl,
			enablePersonaSystem,
			featureConfig,
			vscodeTerminalExecutionMode,
		} = useExtensionState()

		// CARETI MODIFICATION: Get persona profile from Careti context
		const { personaProfile } = useCaretiState()
		const [seeNewChangesDisabled, setSeeNewChangesDisabled] = useState(false)
		// CARETI MODIFICATION: Add explainChangesDisabled state for CompletionOutputRow
		const [explainChangesDisabled, setExplainChangesDisabled] = useState(false)
		const [quoteButtonState, setQuoteButtonState] = useState<QuoteButtonState>({
			visible: false,
			top: 0,
			left: 0,
			selectedText: "",
		})
		const [resolvedImageUrl, setResolvedImageUrl] = useState<string | undefined>(undefined)
		const [resolvedImageRelativePath, setResolvedImageRelativePath] = useState<string | undefined>(undefined)
		const lastImageRequestKeyRef = useRef<string | null>(null)
		const contentRef = useRef<HTMLDivElement>(null)
		const [cost, apiReqCancelReason, apiReqStreamingFailedMessage, retryStatus] = useMemo(() => {
			if (message.text != null && message.say === "api_req_started") {
				const info: ClineApiReqInfo = JSON.parse(message.text)
				return [info.cost, info.cancelReason, info.streamingFailedMessage, info.retryStatus]
			}
			return [undefined, undefined, undefined, undefined, undefined]
		}, [message.text, message.say])

		// when resuming task last won't be api_req_failed but a resume_task message so api_req_started will show loading spinner. that's why we just remove the last api_req_started that failed without streaming anything
		const apiRequestFailedMessage =
			isLast && lastModifiedMessage?.ask === "api_req_failed" // if request is retried then the latest message is a api_req_retried
				? lastModifiedMessage?.text
				: undefined

		const isCommandExecuting =
			isLast &&
			(lastModifiedMessage?.ask === "command" || lastModifiedMessage?.say === "command") &&
			lastModifiedMessage?.text?.includes(COMMAND_OUTPUT_STRING)

		const isMcpServerResponding = isLast && lastModifiedMessage?.say === "mcp_server_request_started"

		const type = message.type === "ask" ? message.ask : message.say

		const handleToggle = useCallback(() => {
			onToggleExpand(message.ts)
		}, [onToggleExpand, message.ts])

		// Use the onRelinquishControl hook instead of message event
		useEffect(() => {
			return onRelinquishControl(() => {
				setSeeNewChangesDisabled(false)
			})
		}, [onRelinquishControl])

		// --- Quote Button Logic ---
		// MOVE handleQuoteClick INSIDE ChatRowContent
		const handleQuoteClick = useCallback(() => {
			onSetQuote(quoteButtonState.selectedText)
			window.getSelection()?.removeAllRanges() // Clear the browser selection
			setQuoteButtonState({ visible: false, top: 0, left: 0, selectedText: "" })
		}, [onSetQuote, quoteButtonState.selectedText]) // <-- Use onSetQuote from props

		const handleMouseUp = useCallback((event: MouseEvent<HTMLDivElement>) => {
			// Get the target element immediately, before the timeout
			const targetElement = event.target as Element
			const isClickOnButton = !!targetElement.closest(".quote-button-class")

			// Delay the selection check slightly
			setTimeout(() => {
				// Now, check the selection state *after* the browser has likely updated it
				const selection = window.getSelection()
				const selectedText = selection?.toString().trim() ?? ""

				let shouldShowButton = false
				let buttonTop = 0
				let buttonLeft = 0
				let textToQuote = ""

				// Condition 1: Check if there's a valid, non-collapsed selection within bounds
				// Ensure contentRef.current still exists in case component unmounted during timeout
				if (selectedText && contentRef.current && selection && selection.rangeCount > 0 && !selection.isCollapsed) {
					const range = selection.getRangeAt(0)
					const rangeRect = range.getBoundingClientRect()
					// Re-check ref inside timeout and ensure containerRect is valid
					const containerRect = contentRef.current?.getBoundingClientRect()

					if (containerRect) {
						// Check if containerRect was successfully obtained
						const tolerance = 5 // Allow for a small pixel overflow (e.g., for margins)
						const isSelectionWithin =
							rangeRect.top >= containerRect.top &&
							rangeRect.left >= containerRect.left &&
							rangeRect.bottom <= containerRect.bottom + tolerance && // Added tolerance
							rangeRect.right <= containerRect.right

						if (isSelectionWithin) {
							shouldShowButton = true // Mark that we should show the button
							const buttonHeight = 30
							// Calculate the raw top position relative to the container, placing it above the selection
							const calculatedTop = rangeRect.top - containerRect.top - buttonHeight - 5 // Subtract button height and a small margin
							// Allow the button to potentially have a negative top value
							buttonTop = calculatedTop
							buttonLeft = Math.max(0, rangeRect.left - containerRect.left) // Still prevent going left of container
							textToQuote = selectedText
						}
					}
				}

				// Decision: Set the state based on whether we should show or hide
				if (shouldShowButton) {
					// Scenario A: Valid selection exists -> Show button
					setQuoteButtonState({
						visible: true,
						top: buttonTop,
						left: buttonLeft,
						selectedText: textToQuote,
					})
				} else if (!isClickOnButton) {
					// Scenario B: No valid selection AND click was NOT on button -> Hide button
					setQuoteButtonState({ visible: false, top: 0, left: 0, selectedText: "" })
				}
				// Scenario C (Click WAS on button): Do nothing here, handleQuoteClick takes over.
			}, 0) // Delay of 0ms pushes execution after current event cycle
		}, []) // Dependencies remain empty

		const [icon, title] = useMemo(() => {
			switch (type) {
				case "error":
					return [
						<span
							className="codicon codicon-error"
							style={{
								color: errorColor,
								marginBottom: "-1.5px",
							}}></span>,
						<span style={{ color: errorColor, fontWeight: "bold" }}>{t("error.label", "chat")}</span>,
					]
				case "mistake_limit_reached":
					return [
						<span
							className="codicon codicon-error"
							style={{
								color: errorColor,
								marginBottom: "-1.5px",
							}}></span>,
						<span style={{ color: errorColor, fontWeight: "bold" }}>{t("error.mistakeLimitReached", "chat")}</span>,
					]
				case "auto_approval_max_req_reached":
					return [
						<span
							className="codicon codicon-warning"
							style={{
								color: errorColor,
								marginBottom: "-1.5px",
							}}></span>,
						<span style={{ color: errorColor, fontWeight: "bold" }}>{t("error.maxRequestsReached", "chat")}</span>,
					]
				case "command":
					return [
						isCommandExecuting ? (
							<ProgressIndicator />
						) : (
							<span
								className="codicon codicon-terminal"
								style={{
									color: normalColor,
									marginBottom: "-1.5px",
								}}></span>
						),
						<span style={{ color: normalColor, fontWeight: "bold" }}>{t("executeCommand", "chat")}:</span>,
					]
				case "use_mcp_server":
					const mcpServerUse = JSON.parse(message.text || "{}") as ClineAskUseMcpServer
					return [
						isMcpServerResponding ? (
							<ProgressIndicator />
						) : (
							<span
								className="codicon codicon-server"
								style={{
									color: normalColor,
									marginBottom: "-1.5px",
								}}></span>
						),
						<span
							className="ph-no-capture"
							style={{ color: normalColor, fontWeight: "bold", wordBreak: "break-word" }}>
							{t("mcp.useServer", "chat", {
								type: mcpServerUse.type === "use_mcp_tool" ? t("mcp.tool", "chat") : t("mcp.resource", "chat"),
								serverName: getMcpServerDisplayName(mcpServerUse.serverName, mcpMarketplaceCatalog),
							})}
						</span>,
					]
				case "completion_result":
					return [
						<span
							className="codicon codicon-check"
							style={{
								color: successColor,
								marginBottom: "-1.5px",
							}}></span>,
						<span style={{ color: successColor, fontWeight: "bold" }}>{t("taskCompleted", "chat")}</span>,
					]
				case "api_req_started":
					return ErrorBlockTitle({
						cost,
						apiReqCancelReason,
						apiRequestFailedMessage,
						retryStatus,
					})
				case "followup":
					return [
						<span
							className="codicon codicon-question"
							style={{
								color: normalColor,
								marginBottom: "-1.5px",
							}}></span>,
						<span style={{ color: normalColor, fontWeight: "bold" }}>{t("caretHasQuestion", "chat")}:</span>,
					]
				default:
					return [null, null]
			}
		}, [
			type,
			cost,
			apiRequestFailedMessage,
			isCommandExecuting,
			apiReqCancelReason,
			isMcpServerResponding,
			message.text,
			mcpMarketplaceCatalog,
		])

		const headerStyle: React.CSSProperties = {
			display: "flex",
			alignItems: "center",
			gap: "10px",
			marginBottom: "12px",
		}

		const _pStyle: React.CSSProperties = {
			margin: 0,
			whiteSpace: "pre-wrap",
			wordBreak: "break-word",
			overflowWrap: "anywhere",
		}

		const tool = useMemo(() => {
			if (message.ask === "tool" || message.say === "tool") {
				return JSON.parse(message.text || "{}") as ClineSayTool
			}
			return null
		}, [message.ask, message.say, message.text])

		const imageRelativePath = tool?.tool === "generateImage" ? tool.workspaceRelativePath : undefined
		const imageAbsolutePath = tool?.tool === "generateImage" ? tool.workspaceAbsolutePath : undefined
		const imageInlineUrl = tool?.tool === "generateImage" ? tool.imageUrl : undefined
		const imageAbsoluteFallback = !imageAbsolutePath && imageRelativePath?.startsWith("/") ? imageRelativePath : undefined
		const imageAbsoluteCandidate = imageAbsolutePath ?? imageAbsoluteFallback
		const imageRequestId = tool?.tool === "generateImage" ? tool.requestId : undefined
		const imageId = tool?.tool === "generateImage" ? tool.imageId : undefined
		const imageStatus = tool?.tool === "generateImage" ? tool.status : undefined

		useEffect(() => {
			if (imageInlineUrl) {
				setResolvedImageUrl(imageInlineUrl)
				setResolvedImageRelativePath(undefined)
				lastImageRequestKeyRef.current = `inline:${imageRequestId ?? "unknown"}`
				return
			}

			if (!imageRelativePath && !imageAbsoluteCandidate && !imageRequestId) {
				setResolvedImageUrl(undefined)
				setResolvedImageRelativePath(undefined)
				lastImageRequestKeyRef.current = null
				return
			}

			const requestKey = `${imageRequestId ?? "unknown"}:${imageRelativePath ?? ""}:${imageAbsoluteCandidate ?? ""}:${imageStatus ?? ""}`
			if (lastImageRequestKeyRef.current === requestKey) {
				return
			}
			lastImageRequestKeyRef.current = requestKey
			setResolvedImageUrl(undefined)
			setResolvedImageRelativePath(undefined)

			let cancelled = false
			const loadImage = async () => {
				try {
					const tryRead = async (pathValue: string) => {
						const response = await FileServiceClient.readFileDataUrlRelativePath(
							StringRequest.create({ value: pathValue }),
						)
						if (!cancelled && response.value) {
							setResolvedImageUrl(response.value)
							return true
						}
						return false
					}

					if (imageAbsoluteCandidate) {
						await tryRead(imageAbsoluteCandidate)
						return
					}

					if (imageRelativePath && (await tryRead(imageRelativePath))) {
						return
					}

					if (!imageRequestId) {
						return
					}

					// CARETI MODIFICATION: Only try extension-guessing when image generation is complete
					// to avoid race condition where webview tries to load before file is saved
					if (imageStatus !== "completed") {
						return
					}

					const extensions = ["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"]
					for (const extension of extensions) {
						const candidate = `${getBrandGeneratedAssetsDirName()}/${imageRequestId}.${extension}`
						if (await tryRead(candidate)) {
							setResolvedImageRelativePath(candidate)
							return
						}
						if (cancelled) {
							return
						}
					}
				} catch (err: unknown) {
					if (!cancelled) {
						logger.error("Failed to load image file", err)
						setResolvedImageUrl(undefined)
					}
				}
			}

			void loadImage()

			return () => {
				cancelled = true
			}
		}, [imageRelativePath, imageAbsoluteCandidate, imageRequestId, imageStatus, imageInlineUrl])

		// Helper function to check if file is an image
		const isImageFile = (filePath: string): boolean => {
			const imageExtensions = [".png", ".jpg", ".jpeg", ".webp"]
			const extension = filePath.toLowerCase().split(".").pop()
			return extension ? imageExtensions.includes(`.${extension}`) : false
		}

		if (tool) {
			const colorMap = {
				red: "var(--vscode-errorForeground)",
				yellow: "var(--vscode-editorWarning-foreground)",
				green: "var(--vscode-charts-green)",
			}
			const toolIcon = (name: string, color?: string, rotation?: number, title?: string) => (
				<span
					className={`codicon codicon-${name} ph-no-capture`}
					style={{
						color: color ? colorMap[color as keyof typeof colorMap] || color : "var(--vscode-foreground)",
						marginBottom: "-1.5px",
						transform: rotation ? `rotate(${rotation}deg)` : undefined,
					}}
					title={title}></span>
			)

			switch (tool.tool) {
				case "editedExistingFile":
					return (
						<>
							<div style={headerStyle}>
								{toolIcon("edit")}
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.outsideWorkspace", "chat"))}
								<span style={{ fontWeight: "bold" }}>{t("tool.editFile", "chat")}:</span>
							</div>
							<CodeAccordian
								// isLoading={message.partial}
								code={tool.content}
								isExpanded={isExpanded}
								onToggleExpand={handleToggle}
								path={tool.path!}
							/>
						</>
					)
				case "newFileCreated":
					return (
						<>
							<div style={headerStyle}>
								{toolIcon("new-file")}
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.outsideWorkspace", "chat"))}
								<span style={{ fontWeight: "bold" }}>{t("tool.createFile", "chat")}:</span>
							</div>
							<CodeAccordian
								code={tool.content!}
								isExpanded={isExpanded}
								isLoading={message.partial}
								onToggleExpand={handleToggle}
								path={tool.path!}
							/>
						</>
					)
				case "readFile":
					const isImage = isImageFile(tool.path || "")
					return (
						<>
							<div style={headerStyle}>
								{toolIcon(isImage ? "file-media" : "file-code")}
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.outsideWorkspace", "chat"))}
								<span style={{ fontWeight: "bold" }}>{t("tool.readFile", "chat")}:</span>
							</div>
							<div
								style={{
									borderRadius: 3,
									backgroundColor: CODE_BLOCK_BG_COLOR,
									overflow: "hidden",
									border: "1px solid var(--vscode-editorGroup-border)",
								}}>
								<div
									onClick={
										isImage
											? undefined
											: () => {
													FileServiceClient.openFile(
														StringRequest.create({ value: tool.content }),
													).catch((err) => logger.error("Failed to open file", err))
												}
									}
									style={{
										color: "var(--vscode-descriptionForeground)",
										display: "flex",
										alignItems: "center",
										padding: "9px 10px",
										cursor: isImage ? "default" : "pointer",
										userSelect: isImage ? "text" : "none",
										WebkitUserSelect: isImage ? "text" : "none",
										MozUserSelect: isImage ? "text" : "none",
										msUserSelect: isImage ? "text" : "none",
									}}>
									{tool.path?.startsWith(".") && <span>.</span>}
									<span
										className="ph-no-capture"
										style={{
											whiteSpace: "nowrap",
											overflow: "hidden",
											textOverflow: "ellipsis",
											marginRight: "8px",
											direction: "rtl",
											textAlign: "left",
										}}>
										{cleanPathPrefix(tool.path ?? "") + "\u200E"}
									</span>
									<div style={{ flexGrow: 1 }}></div>
									{!isImage && (
										<span
											className={`codicon codicon-link-external`}
											style={{
												fontSize: 13.5,
												margin: "1px 0",
											}}></span>
									)}
								</div>
							</div>
						</>
					)
				case "listFilesTopLevel":
					return (
						<>
							<div style={headerStyle}>
								{toolIcon("folder-opened")}
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.outsideWorkspace", "chat"))}
								<span style={{ fontWeight: "bold" }}>
									{message.type === "ask"
										? t("tool.listFilesTopLevel", "chat")
										: t("tool.listFilesTopLevel", "chat")}
								</span>
							</div>
							<CodeAccordian
								code={tool.content!}
								isExpanded={isExpanded}
								language="shell-session"
								onToggleExpand={handleToggle}
								path={tool.path!}
							/>
						</>
					)
				case "listFilesRecursive":
					return (
						<>
							<div style={headerStyle}>
								{toolIcon("folder-opened")}
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.outsideWorkspace", "chat"))}
								<span style={{ fontWeight: "bold" }}>
									{message.type === "ask"
										? t("tool.listFilesRecursive", "chat")
										: t("tool.listFilesRecursive", "chat")}
								</span>
							</div>
							<CodeAccordian
								code={tool.content!}
								isExpanded={isExpanded}
								language="shell-session"
								onToggleExpand={handleToggle}
								path={tool.path!}
							/>
						</>
					)
				case "listCodeDefinitionNames":
					return (
						<>
							<div style={headerStyle}>
								{toolIcon("file-code")}
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.outsideWorkspace", "chat"))}
								<span style={{ fontWeight: "bold" }}>
									{message.type === "ask"
										? t("tool.listCodeDefinitionNames", "chat")
										: t("tool.listCodeDefinitionNames", "chat")}
								</span>
							</div>
							<CodeAccordian
								code={tool.content!}
								isExpanded={isExpanded}
								onToggleExpand={handleToggle}
								path={tool.path!}
							/>
						</>
					)
				case "searchFiles":
					return (
						<>
							<div style={headerStyle}>
								{toolIcon("search")}
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.outsideWorkspace", "chat"))}
								<span style={{ fontWeight: "bold" }}>
									{t("tool.searchFiles", "chat")} <code>{tool.regex}</code>:
								</span>
							</div>
							<CodeAccordian
								code={tool.content!}
								isExpanded={isExpanded}
								language="plaintext"
								onToggleExpand={handleToggle}
								path={tool.path! + (tool.filePattern ? `/(${tool.filePattern})` : "")}
							/>
						</>
					)
				case "summarizeTask":
					return (
						<>
							<div style={headerStyle}>
								{toolIcon("book")}
								<span style={{ fontWeight: "bold" }}>{t("tool.summarizeTask", "chat")}:</span>
							</div>
							<div
								style={{
									borderRadius: 3,
									backgroundColor: CODE_BLOCK_BG_COLOR,
									overflow: "hidden",
									border: "1px solid var(--vscode-editorGroup-border)",
								}}>
								<div
									onClick={handleToggle}
									style={{
										color: "var(--vscode-descriptionForeground)",
										padding: "9px 10px",
										cursor: "pointer",
										userSelect: "none",
										WebkitUserSelect: "none",
										MozUserSelect: "none",
										msUserSelect: "none",
									}}>
									{isExpanded ? (
										<div>
											<div style={{ display: "flex", alignItems: "center", marginBottom: "8px" }}>
												<span style={{ fontWeight: "bold", marginRight: "4px" }}>
													{t("tool.summary", "chat")}:
												</span>
												<div style={{ flexGrow: 1 }}></div>
												<span
													className="codicon codicon-chevron-up"
													style={{
														fontSize: 13.5,
														margin: "1px 0",
													}}></span>
											</div>
											<span
												className="ph-no-capture"
												style={{
													whiteSpace: "pre-wrap",
													wordBreak: "break-word",
													overflowWrap: "anywhere",
												}}>
												{tool.content}
											</span>
										</div>
									) : (
										<div style={{ display: "flex", alignItems: "center" }}>
											<span
												className="ph-no-capture"
												style={{
													whiteSpace: "nowrap",
													overflow: "hidden",
													textOverflow: "ellipsis",
													marginRight: "8px",
													direction: "rtl",
													textAlign: "left",
													flex: 1,
												}}>
												{tool.content + "\u200E"}
											</span>
											<span
												className="codicon codicon-chevron-down"
												style={{
													fontSize: 13.5,
													margin: "1px 0",
													flexShrink: 0,
												}}></span>
										</div>
									)}
								</div>
							</div>
						</>
					)
				case "webFetch":
					return (
						<>
							<div style={headerStyle}>
								<span
									className="codicon codicon-link"
									style={{ color: normalColor, marginBottom: "-1.5px" }}></span>
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.externalUrl", "chat"))}
								<span style={{ fontWeight: "bold" }}>
									{message.type === "ask" ? t("tool.webFetch", "chat") : t("tool.webFetch", "chat")}
								</span>
							</div>
							<div
								onClick={() => {
									// Open the URL in the default browser using gRPC
									if (tool.path) {
										UiServiceClient.openUrl(StringRequest.create({ value: tool.path })).catch((err) => {
											logger.error("Failed to open URL", err)
										})
									}
								}}
								style={{
									borderRadius: 3,
									backgroundColor: CODE_BLOCK_BG_COLOR,
									overflow: "hidden",
									border: "1px solid var(--vscode-editorGroup-border)",
									padding: "9px 10px",
									cursor: "pointer",
									userSelect: "none",
									WebkitUserSelect: "none",
									MozUserSelect: "none",
									msUserSelect: "none",
								}}>
								<span
									className="ph-no-capture"
									style={{
										whiteSpace: "nowrap",
										overflow: "hidden",
										textOverflow: "ellipsis",
										marginRight: "8px",
										direction: "rtl",
										textAlign: "left",
										color: "var(--vscode-textLink-foreground)",
										textDecoration: "underline",
									}}>
									{tool.path + "\u200E"}
								</span>
							</div>
							{/* Displaying the 'content' which now holds "Fetching URL: [URL]" */}
							{/* <div style={{ paddingTop: 5, fontSize: '0.9em', opacity: 0.8 }}>{tool.content}</div> */}
						</>
					)
				case "generateImage": {
					const imageUrl = resolvedImageUrl ?? imageInlineUrl
					const workspaceRelativePath = tool.workspaceRelativePath ?? resolvedImageRelativePath
					const workspaceAbsolutePath = tool.workspaceAbsolutePath
					const displayPath = workspaceAbsolutePath ?? workspaceRelativePath
					const status = tool.status || (message.partial ? "generating" : "completed")
					const isGenerating = status === "pending" || status === "generating" || message.partial
					const handleOpenImage = () => {
						if (workspaceAbsolutePath) {
							FileServiceClient.openFile(StringRequest.create({ value: workspaceAbsolutePath })).catch((err) => {
								logger.error("Failed to open image", err)
							})
							return
						}
						if (workspaceRelativePath) {
							FileServiceClient.openFileRelativePath(StringRequest.create({ value: workspaceRelativePath })).catch(
								(err) => {
									logger.error("Failed to open image", err)
								},
							)
							return
						}
						if (!imageUrl) {
							return
						}
						FileServiceClient.openImage(StringRequest.create({ value: imageUrl })).catch((err) => {
							logger.error("Failed to open image", err)
						})
					}

					return (
						<>
							<div style={headerStyle}>
								{toolIcon("device-camera")}
								<span style={{ fontWeight: "bold" }}>{t("tool.generateImage", "chat")}:</span>
								{isGenerating && <ProgressIndicator />}
							</div>
							<div
								style={{
									borderRadius: 3,
									backgroundColor: CODE_BLOCK_BG_COLOR,
									overflow: "hidden",
									border: "1px solid var(--vscode-editorGroup-border)",
								}}>
								<div style={{ padding: "9px 10px", display: "flex", flexDirection: "column", gap: "6px" }}>
									{tool.prompt && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.generateImagePrompt", "chat")}:
											</span>
											<span style={{ color: "var(--vscode-foreground)" }}>{tool.prompt}</span>
										</div>
									)}
									{tool.model && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.generateImageModel", "chat")}:
											</span>
											<span style={{ color: "var(--vscode-foreground)" }}>{tool.model}</span>
										</div>
									)}
									{tool.aspectRatio && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.generateImageAspectRatio", "chat")}:
											</span>
											<span style={{ color: "var(--vscode-foreground)" }}>{tool.aspectRatio}</span>
										</div>
									)}
									{tool.imageSize && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.generateImageSize", "chat")}:
											</span>
											<span style={{ color: "var(--vscode-foreground)" }}>{tool.imageSize}</span>
										</div>
									)}
									{imageId && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.generateImageId", "chat")}:
											</span>
											<span style={{ color: "var(--vscode-foreground)" }}>{imageId}</span>
										</div>
									)}
									{tool.progressText && (
										<div className="ph-no-capture" style={{ color: "var(--vscode-descriptionForeground)" }}>
											{tool.progressText}
										</div>
									)}
									{status === "error" &&
										tool.errorMessage &&
										(() => {
											// CARETI MODIFICATION: Parse auth_required error and show login UI
											let authError: {
												type?: string
												action?: string
												toolName?: string
												brandName?: string
											} | null = null
											try {
												authError = JSON.parse(tool.errorMessage)
											} catch {
												authError = null
											}
											if (authError?.type === "auth_required") {
												const action = authError.action ?? ""
												const brandName = authError.brandName ?? ""
												return (
													<div
														className="ph-no-capture"
														style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
														<div style={{ color: errorColor, whiteSpace: "pre-wrap" }}>
															{t("imageTools.loginRequired.title", "chat", { action, brandName })}
															{"\n\n"}
															{t("imageTools.loginRequired.toUseFeature", "chat")}
															{"\n"}
															{t("imageTools.loginRequired.loginStep", "chat", { brandName })}
														</div>
														<div
															style={{
																color: "var(--vscode-charts-green)",
																fontWeight: "bold",
																textAlign: "center",
																padding: "4px 0",
															}}>
															{t("imageTools.loginRequired.freeCreditsPromo", "chat")}
														</div>
														<VSCodeButton onClick={handleCaretLogin} style={{ width: "100%" }}>
															{t("providers.careti.login", "settings")}
														</VSCodeButton>
													</div>
												)
											}
											return (
												<div className="ph-no-capture" style={{ color: errorColor }}>
													{tool.errorMessage}
												</div>
											)
										})()}
								</div>
								<div
									style={{
										borderTop: "1px solid var(--vscode-editorGroup-border)",
										backgroundColor: "var(--vscode-editor-background)",
									}}>
									{imageUrl ? (
										<>
											<img
												alt={t("tool.generateImageAlt", "chat")}
												onClick={handleOpenImage}
												src={imageUrl}
												style={{ width: "100%", height: "auto", display: "block", cursor: "pointer" }}
												title="Open image"
											/>
											{workspaceRelativePath && (
												<div
													className="ph-no-capture"
													onClick={handleOpenImage}
													style={{
														padding: "8px 10px",
														color: "var(--vscode-descriptionForeground)",
														fontSize: 12,
														cursor: "pointer",
														borderTop: "1px solid rgba(255, 255, 255, 0.1)",
													}}
													title={workspaceRelativePath}>
													{t("tool.generateImageSavedPath", "chat", { path: workspaceRelativePath })}
												</div>
											)}
										</>
									) : (
										<div
											className="ph-no-capture"
											style={{
												padding: "10px",
												color: "var(--vscode-descriptionForeground)",
											}}>
											{isGenerating
												? t("tool.generateImageStatusGenerating", "chat")
												: t("tool.generateImageImageUnavailable", "chat")}
											{displayPath && (
												<div
													className="ph-no-capture"
													onClick={handleOpenImage}
													style={{
														paddingTop: "8px",
														color: "var(--vscode-descriptionForeground)",
														fontSize: 12,
														cursor: "pointer",
														whiteSpace: "nowrap",
														overflow: "hidden",
														textOverflow: "ellipsis",
													}}
													title={displayPath}>
													{t("tool.generateImageSavedPath", "chat", { path: displayPath })}
												</div>
											)}
										</div>
									)}
								</div>
							</div>
						</>
					)
				}
				// CARETI MODIFICATION: Add readDocument case for document reading progress UI
				case "readDocument": {
					const status = tool.status || (message.partial ? "reading" : "completed")
					const isReading = status === "pending" || status === "reading" || message.partial
					const documentPath = tool.documentPath

					return (
						<>
							<div style={headerStyle}>
								{toolIcon("file")}
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.outsideWorkspace", "chat"))}
								<span style={{ fontWeight: "bold" }}>{t("tool.readDocument", "chat")}:</span>
								{isReading && <ProgressIndicator />}
							</div>
							<div
								style={{
									borderRadius: 3,
									backgroundColor: CODE_BLOCK_BG_COLOR,
									overflow: "hidden",
									border: "1px solid var(--vscode-editorGroup-border)",
								}}>
								<div style={{ padding: "9px 10px", display: "flex", flexDirection: "column", gap: "6px" }}>
									{documentPath && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.readDocumentPath", "chat")}:
											</span>
											<span
												style={{
													color: "var(--vscode-foreground)",
													wordBreak: "break-all",
												}}>
												{documentPath}
											</span>
										</div>
									)}
									{tool.format && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.readDocumentFormat", "chat")}:
											</span>
											<span style={{ color: "var(--vscode-foreground)" }}>{tool.format.toUpperCase()}</span>
										</div>
									)}
									{tool.fileSize && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.readDocumentSize", "chat")}:
											</span>
											<span style={{ color: "var(--vscode-foreground)" }}>{tool.fileSize}</span>
										</div>
									)}
									{isReading && (
										<div className="ph-no-capture" style={{ color: "var(--vscode-descriptionForeground)" }}>
											{t("tool.readDocumentReading", "chat")}
										</div>
									)}
									{status === "error" && tool.errorMessage && (
										<div className="ph-no-capture" style={{ color: errorColor }}>
											{tool.errorMessage}
										</div>
									)}
									{status === "completed" && !tool.errorMessage && (
										<div className="ph-no-capture" style={{ color: "var(--vscode-descriptionForeground)" }}>
											{t("tool.readDocumentCompleted", "chat")}
										</div>
									)}
								</div>
							</div>
						</>
					)
				}
				// CARETI MODIFICATION: Add analyzeImage case for image analysis progress UI
				case "analyzeImage": {
					const status = tool.status || (message.partial ? "analyzing" : "completed")
					const isAnalyzing = status === "pending" || status === "analyzing" || message.partial
					const imagePath = tool.imagePath

					return (
						<>
							<div style={headerStyle}>
								{toolIcon("eye")}
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.outsideWorkspace", "chat"))}
								<span style={{ fontWeight: "bold" }}>{t("tool.analyzeImage", "chat")}:</span>
								{isAnalyzing && <ProgressIndicator />}
							</div>
							<div
								style={{
									borderRadius: 3,
									backgroundColor: CODE_BLOCK_BG_COLOR,
									overflow: "hidden",
									border: "1px solid var(--vscode-editorGroup-border)",
								}}>
								<div style={{ padding: "9px 10px", display: "flex", flexDirection: "column", gap: "6px" }}>
									{imagePath && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.analyzeImagePath", "chat")}:
											</span>
											<span
												style={{
													color: "var(--vscode-foreground)",
													wordBreak: "break-all",
												}}>
												{imagePath}
											</span>
										</div>
									)}
									{tool.question && (
										<div className="ph-no-capture">
											<span style={{ fontWeight: "bold", marginRight: 6 }}>
												{t("tool.analyzeImageQuestion", "chat")}:
											</span>
											<span style={{ color: "var(--vscode-foreground)" }}>{tool.question}</span>
										</div>
									)}
									{isAnalyzing && (
										<div className="ph-no-capture" style={{ color: "var(--vscode-descriptionForeground)" }}>
											{t("tool.analyzeImageAnalyzing", "chat")}
										</div>
									)}
									{status === "error" &&
										tool.errorMessage &&
										(() => {
											// CARETI MODIFICATION: Parse auth_required error and show login UI
											let authError: {
												type?: string
												action?: string
												toolName?: string
												brandName?: string
											} | null = null
											try {
												authError = JSON.parse(tool.errorMessage)
											} catch {
												authError = null
											}
											if (authError?.type === "auth_required") {
												const action = authError.action ?? ""
												const brandName = authError.brandName ?? ""
												return (
													<div
														className="ph-no-capture"
														style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
														<div style={{ color: errorColor, whiteSpace: "pre-wrap" }}>
															{t("imageTools.loginRequired.title", "chat", { action, brandName })}
															{"\n\n"}
															{t("imageTools.loginRequired.toUseFeature", "chat")}
															{"\n"}
															{t("imageTools.loginRequired.loginStep", "chat", { brandName })}
														</div>
														<div
															style={{
																color: "var(--vscode-charts-green)",
																fontWeight: "bold",
																textAlign: "center",
																padding: "4px 0",
															}}>
															{t("imageTools.loginRequired.freeCreditsPromo", "chat")}
														</div>
														<VSCodeButton onClick={handleCaretLogin} style={{ width: "100%" }}>
															{t("providers.careti.login", "settings")}
														</VSCodeButton>
													</div>
												)
											}
											return (
												<div className="ph-no-capture" style={{ color: errorColor }}>
													{tool.errorMessage}
												</div>
											)
										})()}
									{status === "completed" && !tool.errorMessage && (
										<div className="ph-no-capture" style={{ color: "var(--vscode-descriptionForeground)" }}>
											{t("tool.analyzeImageCompleted", "chat")}
										</div>
									)}
								</div>
							</div>
						</>
					)
				}
				// CARETI MODIFICATION: Add webSearch case for web search UI (ported from ref-cline v3.49.1)
				case "webSearch":
					return (
						<>
							<div style={headerStyle}>
								<span
									className="codicon codicon-search"
									style={{
										color: normalColor,
										marginBottom: "-1.5px",
										transform: "rotate(90deg)",
									}}></span>
								{tool.operationIsLocatedInWorkspace === false &&
									toolIcon("sign-out", "yellow", -90, t("tool.externalSearch", "chat"))}
								<span style={{ fontWeight: "bold" }}>
									{message.type === "ask" ? t("tool.webSearchWants", "chat") : t("tool.webSearchDid", "chat")}
								</span>
							</div>
							<div
								style={{
									borderRadius: 3,
									backgroundColor: CODE_BLOCK_BG_COLOR,
									overflow: "hidden",
									border: "1px solid var(--vscode-editorGroup-border)",
									padding: "9px 10px",
								}}>
								<span
									className="ph-no-capture"
									style={{
										whiteSpace: "nowrap",
										overflow: "hidden",
										textOverflow: "ellipsis",
										marginRight: "8px",
										direction: "rtl",
										textAlign: "left",
									}}>
									{tool.path + "\u200E"}
								</span>
							</div>
						</>
					)
				// CARETI MODIFICATION: Add useSkill case for skill UI (ported from ref-cline v3.49.1)
				case "useSkill":
					return (
						<>
							<div style={headerStyle}>
								<i
									className="codicon codicon-lightbulb"
									style={{
										color: normalColor,
										marginBottom: "-1.5px",
									}}></i>
								<span style={{ fontWeight: "bold" }}>{t("tool.skillLoaded", "chat")}</span>
							</div>
							<div
								style={{
									borderRadius: 3,
									backgroundColor: CODE_BLOCK_BG_COLOR,
									overflow: "hidden",
									border: "1px solid var(--vscode-editorGroup-border)",
									padding: "9px 10px",
								}}>
								<span className="ph-no-capture" style={{ fontWeight: 500 }}>
									{tool.path}
								</span>
							</div>
						</>
					)
				default:
					return null
			}
		}

		if (message.ask === "command" || message.say === "command") {
			const splitMessage = (text: string) => {
				const outputIndex = text.indexOf(COMMAND_OUTPUT_STRING)
				if (outputIndex === -1) {
					return { command: text, output: "" }
				}
				return {
					command: text.slice(0, outputIndex).trim(),
					output: text
						.slice(outputIndex + COMMAND_OUTPUT_STRING.length)
						.trim()
						.split("")
						.map((char) => {
							switch (char) {
								case "\t":
									return "→   "
								case "\b":
									return "⌫"
								case "\f":
									return "⏏"
								case "\v":
									return "⇳"
								default:
									return char
							}
						})
						.join(""),
				}
			}

			const { command: rawCommand, output } = splitMessage(message.text || "")

			const requestsApproval = rawCommand.endsWith(COMMAND_REQ_APP_STRING)
			const command = requestsApproval ? rawCommand.slice(0, -COMMAND_REQ_APP_STRING.length) : rawCommand

			return (
				<>
					<div style={headerStyle}>
						{icon}
						{title}
					</div>
					<div
						style={{
							borderRadius: 3,
							border: "1px solid var(--vscode-editorGroup-border)",
							overflow: "hidden",
							backgroundColor: CODE_BLOCK_BG_COLOR,
						}}>
						<CodeBlock forceWrap={true} source={`${"```"}shell\n${command}\n${"```"}`} />
						{output.length > 0 && (
							<div style={{ width: "100%" }}>
								<div
									onClick={handleToggle}
									style={{
										display: "flex",
										alignItems: "center",
										gap: "4px",
										width: "100%",
										justifyContent: "flex-start",
										cursor: "pointer",
										padding: `2px 8px ${isExpanded ? 0 : 8}px 8px`,
									}}>
									<span className={`codicon codicon-chevron-${isExpanded ? "down" : "right"}`}></span>
									<span style={{ fontSize: "0.8em" }}>{t("commandOutput", "chat")}</span>
								</div>
								{isExpanded && <CodeBlock source={`${"```"}shell\n${output}\n${"```"}`} />}
							</div>
						)}
					</div>
					{requestsApproval && (
						<div
							style={{
								display: "flex",
								alignItems: "center",
								gap: 10,
								padding: 8,
								fontSize: "12px",
								color: "var(--vscode-editorWarning-foreground)",
							}}>
							<i className="codicon codicon-warning"></i>
							<span>{t("commandApprovalRequired", "chat")}</span>
						</div>
					)}
				</>
			)
		}

		if (message.ask === "use_mcp_server" || message.say === "use_mcp_server") {
			const useMcpServer = JSON.parse(message.text || "{}") as ClineAskUseMcpServer
			const server = mcpServers.find((server) => server.name === useMcpServer.serverName)
			return (
				<>
					<div style={headerStyle}>
						{icon}
						{title}
					</div>

					<div
						style={{
							background: "var(--vscode-textCodeBlock-background)",
							borderRadius: "3px",
							padding: "8px 10px",
							marginTop: "8px",
						}}>
						{useMcpServer.type === "access_mcp_resource" && (
							<McpResourceRow
								item={{
									...(findMatchingResourceOrTemplate(
										useMcpServer.uri || "",
										server?.resources,
										server?.resourceTemplates,
									) || {
										name: "",
										mimeType: "",
										description: "",
									}),
									uri: useMcpServer.uri || "",
								}}
							/>
						)}

						{useMcpServer.type === "use_mcp_tool" && (
							<>
								<div onClick={(e) => e.stopPropagation()}>
									<McpToolRow
										serverName={useMcpServer.serverName}
										tool={{
											name: useMcpServer.toolName || "",
											description:
												server?.tools?.find((tool) => tool.name === useMcpServer.toolName)?.description ||
												"",
											autoApprove:
												server?.tools?.find((tool) => tool.name === useMcpServer.toolName)?.autoApprove ||
												false,
										}}
									/>
								</div>
								{useMcpServer.arguments && useMcpServer.arguments !== "{}" && (
									<div style={{ marginTop: "8px" }}>
										<div
											style={{
												marginBottom: "4px",
												opacity: 0.8,
												fontSize: "12px",
												textTransform: "uppercase",
											}}>
											Arguments
										</div>
										<CodeAccordian
											code={useMcpServer.arguments}
											isExpanded={true}
											language="json"
											onToggleExpand={handleToggle}
										/>
									</div>
								)}
							</>
						)}
					</div>
				</>
			)
		}

		switch (message.type) {
			case "say":
				switch (message.say) {
					case "api_req_started":
						// CARETI MODIFICATION: Use RequestStartRow for unified API request display
						return (
							<RequestStartRow
								apiReqStreamingFailedMessage={apiReqStreamingFailedMessage}
								apiRequestFailedMessage={apiRequestFailedMessage}
								clineMessages={clineMessages}
								cost={cost}
								handleToggle={handleToggle}
								isExpanded={isExpanded}
								message={message}
								mode={mode}
								reasoningContent={reasoningContent}
								responseStarted={responseStarted}
								personaProfile={personaProfile}
								showPersonaAvatar={!!(featureConfig?.showPersonaSettings && enablePersonaSystem)}
							/>
						)
					case "api_req_finished":
						return null // we should never see this message type
					case "mcp_server_response":
						return <McpResponseDisplay responseText={message.text || ""} />
					case "mcp_notification":
						return (
							<div
								style={{
									display: "flex",
									alignItems: "flex-start",
									gap: "8px",
									padding: "8px 12px",
									backgroundColor: "var(--vscode-textBlockQuote-background)",
									borderRadius: "4px",
									fontSize: "13px",
									color: "var(--vscode-foreground)",
									opacity: 0.9,
									marginBottom: "8px",
								}}>
								<i
									className="codicon codicon-bell"
									style={{
										marginTop: "2px",
										fontSize: "14px",
										color: "var(--vscode-notificationsInfoIcon-foreground)",
										flexShrink: 0,
									}}
								/>
								<div style={{ flex: 1, wordBreak: "break-word" }}>
									<span style={{ fontWeight: 500 }}>MCP Notification: </span>
									<span className="ph-no-capture">{message.text}</span>
								</div>
							</div>
						)
					case "text":
						return (
							<WithCopyButton
								onMouseUp={handleMouseUp}
								position="bottom-right"
								ref={contentRef}
								textToCopy={message.text}>
								{/* CARETI MODIFICATION: 아바타를 본문 옆 칸이 아니라 본문 안 왼쪽에 띄워, 아바타 아래로는 본문이 전체 폭을 쓴다 (#13) */}
								<Markdown
									avatar={
										// CARETI MODIFICATION: Hide PersonaAvatar when 3D avatar is enabled
										featureConfig?.showPersonaSettings &&
										enablePersonaSystem &&
										!featureConfig?.avatarEnabled ? (
											<PersonaAvatar isThinking={false} personaProfile={personaProfile} size={64} />
										) : null
									}
									markdown={message.text}
								/>
								{quoteButtonState.visible && (
									<QuoteButton
										left={quoteButtonState.left}
										onClick={() => {
											handleQuoteClick()
										}}
										top={quoteButtonState.top}
									/>
								)}
							</WithCopyButton>
						)
					case "reasoning":
						// CARETI MODIFICATION: Skip rendering here - reasoning is handled by RequestStartRow
						// via findReasoningForApiReq() which collects reasoning content and displays it
						// in ThinkingRow. Rendering here would cause duplicate thinking sections.
						return null
					case "user_feedback":
						return (
							<UserMessage
								files={message.files}
								images={message.images}
								messageTs={message.ts}
								sendMessageFromChatRow={sendMessageFromChatRow}
								text={message.text}
							/>
						)
					case "user_feedback_diff":
						const tool = JSON.parse(message.text || "{}") as ClineSayTool
						return (
							<div
								style={{
									marginTop: -10,
									width: "100%",
								}}>
								<CodeAccordian
									diff={tool.diff!}
									isExpanded={isExpanded}
									isFeedback={true}
									onToggleExpand={handleToggle}
								/>
							</div>
						)
					case "error":
						return <ErrorRow errorType="error" message={message} />
					case "diff_error":
						return <ErrorRow errorType="diff_error" message={message} />
					case "clineignore_error":
						return <ErrorRow errorType="clineignore_error" message={message} />
					case "checkpoint_created":
						return <CheckmarkControl isCheckpointCheckedOut={message.isCheckpointCheckedOut} messageTs={message.ts} />
					case "load_mcp_documentation":
						return (
							<div
								style={{
									display: "flex",
									alignItems: "center",
									color: "var(--vscode-foreground)",
									opacity: 0.7,
									fontSize: 12,
									padding: "4px 0",
								}}>
								<i className="codicon codicon-book" style={{ marginRight: 6 }} />
								Loading MCP documentation
							</div>
						)
					// CARETI MODIFICATION: Add generate_explanation case (ported from ref-cline v3.49.1)
					case "generate_explanation": {
						let explanationInfo: ClineSayGenerateExplanation = {
							title: "code changes",
							fromRef: "",
							toRef: "",
							status: "generating",
						}
						try {
							if (message.text) {
								explanationInfo = JSON.parse(message.text)
							}
						} catch {
							// Use defaults if parsing fails
						}
						// Check if generation was interrupted:
						// 1. If status is "generating" but this isn't the last message, it was interrupted
						// 2. If status is "generating" and lastModifiedMessage is a resume ask, task was just cancelled
						const wasCancelled =
							explanationInfo.status === "generating" &&
							(!isLast ||
								lastModifiedMessage?.ask === "resume_task" ||
								lastModifiedMessage?.ask === "resume_completed_task")
						const isGenerating = explanationInfo.status === "generating" && !wasCancelled
						const isError = explanationInfo.status === "error"
						return (
							<div
								style={{
									backgroundColor: CODE_BLOCK_BG_COLOR,
									display: "flex",
									flexDirection: "column",
									border: "1px solid var(--vscode-editorGroup-border)",
									borderRadius: 3,
									padding: "10px 12px",
								}}>
								<div style={{ display: "flex", alignItems: "center" }}>
									{isGenerating ? (
										<ProgressIndicator />
									) : isError ? (
										<span
											className="codicon codicon-error"
											style={{
												color: errorColor,
												marginRight: 8,
												marginBottom: "-1.5px",
											}}></span>
									) : wasCancelled ? (
										<span
											className="codicon codicon-circle-slash"
											style={{
												marginRight: 8,
												marginBottom: "-1.5px",
											}}></span>
									) : (
										<span
											className="codicon codicon-check"
											style={{
												color: successColor,
												marginRight: 8,
												marginBottom: "-1.5px",
											}}></span>
									)}
									<span style={{ fontWeight: 600 }}>
										{isGenerating
											? t("tool.generateExplanationGenerating", "chat")
											: isError
												? t("tool.generateExplanationFailed", "chat")
												: wasCancelled
													? t("tool.generateExplanationCancelled", "chat")
													: t("tool.generateExplanationGenerated", "chat")}
									</span>
								</div>
								{isError && explanationInfo.error && (
									<div
										style={{
											opacity: 0.8,
											marginLeft: 24,
											marginTop: 6,
											color: errorColor,
											wordBreak: "break-word",
										}}>
										{explanationInfo.error}
									</div>
								)}
								{!isError && (explanationInfo.title || explanationInfo.fromRef) && (
									<div style={{ opacity: 0.8, marginLeft: 24, marginTop: 6 }}>
										<div>{explanationInfo.title}</div>
										{explanationInfo.fromRef && (
											<div
												style={{
													opacity: 0.7,
													marginTop: 6,
													fontSize: 12,
													wordBreak: "break-all",
												}}>
												<code
													style={{
														backgroundColor: "var(--vscode-textBlockQuote-background)",
														borderRadius: 3,
														padding: "2px 6px",
													}}>
													{explanationInfo.fromRef}
												</code>
												<span style={{ margin: "0 4px" }}>→</span>
												<code
													style={{
														backgroundColor: "var(--vscode-textBlockQuote-background)",
														borderRadius: 3,
														padding: "2px 6px",
													}}>
													{explanationInfo.toRef || "working directory"}
												</code>
											</div>
										)}
									</div>
								)}
							</div>
						)
					}
					case "completion_result": {
						// CARETI MODIFICATION: Use new CompletionOutputRow component ported from ref-cline
						const hasChanges = message.text?.endsWith(COMPLETION_RESULT_CHANGES_FLAG) ?? false
						const completionText = hasChanges
							? message.text?.slice(0, -COMPLETION_RESULT_CHANGES_FLAG.length)
							: message.text
						return (
							<>
								{/* CARETI MODIFICATION: Keep TaskFeedbackButtons for Careti-specific feedback */}
								<div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "8px" }}>
									<TaskFeedbackButtons
										isFromHistory={
											!isLast ||
											lastModifiedMessage?.ask === "resume_completed_task" ||
											lastModifiedMessage?.ask === "resume_task"
										}
										messageTs={message.ts}
									/>
								</div>
								<CompletionOutputRow
									explainChangesDisabled={explainChangesDisabled}
									handleQuoteClick={handleQuoteClick}
									messageTs={message.ts}
									quoteButtonState={quoteButtonState}
									seeNewChangesDisabled={seeNewChangesDisabled}
									setExplainChangesDisabled={setExplainChangesDisabled}
									setSeeNewChangesDisabled={setSeeNewChangesDisabled}
									showActionRow={message.partial !== true && hasChanges}
									text={completionText || ""}
								/>
							</>
						)
					}
					case "shell_integration_warning":
						return (
							<div
								style={{
									display: "flex",
									flexDirection: "column",
									backgroundColor: "var(--vscode-textBlockQuote-background)",
									padding: 8,
									borderRadius: 3,
									fontSize: 12,
								}}>
								<div
									style={{
										display: "flex",
										alignItems: "center",
										marginBottom: 4,
									}}>
									<i
										className="codicon codicon-warning"
										style={{
											marginRight: 8,
											fontSize: 14,
											color: "var(--vscode-descriptionForeground)",
										}}></i>
									<span
										style={{
											fontWeight: 500,
											color: "var(--vscode-foreground)",
										}}>
										Shell Integration Unavailable
									</span>
								</div>
								<div style={{ color: "var(--vscode-foreground)", opacity: 0.8 }}>
									{/* CARETI MODIFICATION: Use brand-neutral language for shell integration warning */}
									The assistant may have trouble viewing the command's output. Please update VSCode (
									<code>CMD/CTRL + Shift + P</code> → "Update") and make sure you're using a supported shell:
									zsh, bash, fish, or PowerShell (<code>CMD/CTRL + Shift + P</code> → "Terminal: Select Default
									Profile").{" "}
									<a
										href="https://github.com/cline/cline/wiki/Troubleshooting-%E2%80%90-Shell-Integration-Unavailable"
										style={{
											color: "inherit",
											textDecoration: "underline",
										}}>
										Still having trouble?
									</a>
								</div>
							</div>
						)
					// CARETI MODIFICATION: Added shell_integration_warning_with_suggestion case (ported from ref-cline v3.49.1)
					case "shell_integration_warning_with_suggestion": {
						const isBackgroundModeEnabled = vscodeTerminalExecutionMode === "backgroundExec"
						return (
							<div
								style={{
									display: "flex",
									flexDirection: "column",
									backgroundColor: "rgba(0, 122, 204, 0.1)", // Link color at 10% opacity
									padding: 8,
									borderRadius: 3,
									fontSize: 12,
									border: "1px solid rgba(0, 122, 204, 0.3)", // Link color at 30% opacity
								}}>
								<div
									style={{
										display: "flex",
										alignItems: "center",
										marginBottom: 4,
									}}>
									<i
										className="codicon codicon-lightbulb"
										style={{
											marginRight: 8,
											fontSize: 14,
											color: "var(--vscode-textLink-foreground)",
										}}></i>
									<span
										style={{
											fontWeight: 500,
											color: "var(--vscode-foreground)",
										}}>
										Shell integration issues
									</span>
								</div>
								<div style={{ color: "var(--vscode-foreground)", opacity: 0.9, marginBottom: 8 }}>
									Since you're experiencing repeated shell integration issues, we recommend switching to
									Background Terminal mode for better reliability.
								</div>
								<button
									style={{
										backgroundColor: isBackgroundModeEnabled
											? "var(--vscode-testing-iconPassed)"
											: "var(--vscode-button-background)",
										color: "var(--vscode-button-foreground)",
										border: "none",
										borderRadius: 3,
										padding: "6px 12px",
										fontSize: 12,
										display: "flex",
										alignItems: "center",
										gap: 6,
										cursor: isBackgroundModeEnabled ? "default" : "pointer",
										opacity: isBackgroundModeEnabled ? 0.8 : 1,
									}}
									disabled={isBackgroundModeEnabled}
									onClick={async () => {
										try {
											// Enable background terminal execution mode
											await UiServiceClient.setTerminalExecutionMode(BooleanRequest.create({ value: true }))
										} catch (error) {
											console.error("Failed to enable background terminal:", error)
										}
									}}>
									<i className="codicon codicon-settings-gear" style={{ fontSize: 12 }}></i>
									{isBackgroundModeEnabled
										? "Background Terminal Enabled"
										: "Enable Background Terminal (Recommended)"}
								</button>
							</div>
						)
					}
					case "hook":
						return <HookMessage message={message} />
					case "hook_output":
						return null
					case "task_progress":
						return null // task_progress messages should be displayed in TaskHeader only, not in chat
					default:
						return (
							<>
								{title && (
									<div style={headerStyle}>
										{icon}
										{title}
									</div>
								)}
								<div style={{ paddingTop: 10 }}>
									<Markdown markdown={message.text} />
								</div>
							</>
						)
				}
			case "ask":
				switch (message.ask) {
					case "mistake_limit_reached":
						return <ErrorRow errorType="mistake_limit_reached" message={message} />
					case "auto_approval_max_req_reached":
						return <ErrorRow errorType="auto_approval_max_req_reached" message={message} />
					case "completion_result": {
						// CARETI MODIFICATION: Use new CompletionOutputRow component ported from ref-cline
						if (message.text) {
							const hasChanges = message.text.endsWith(COMPLETION_RESULT_CHANGES_FLAG) ?? false
							const askCompletionText = hasChanges
								? message.text.slice(0, -COMPLETION_RESULT_CHANGES_FLAG.length)
								: message.text
							return (
								<>
									{/* CARETI MODIFICATION: Keep TaskFeedbackButtons for Careti-specific feedback */}
									<div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "8px" }}>
										<TaskFeedbackButtons
											isFromHistory={
												!isLast ||
												lastModifiedMessage?.ask === "resume_completed_task" ||
												lastModifiedMessage?.ask === "resume_task"
											}
											messageTs={message.ts}
										/>
									</div>
									<CompletionOutputRow
										explainChangesDisabled={explainChangesDisabled}
										handleQuoteClick={handleQuoteClick}
										messageTs={message.ts}
										quoteButtonState={quoteButtonState}
										seeNewChangesDisabled={seeNewChangesDisabled}
										setExplainChangesDisabled={setExplainChangesDisabled}
										setSeeNewChangesDisabled={setSeeNewChangesDisabled}
										showActionRow={message.partial !== true && hasChanges}
										text={askCompletionText || ""}
									/>
								</>
							)
						} else {
							return null // Don't render anything when we get a completion_result ask without text
						}
					}
					case "followup":
						let question: string | undefined
						let options: string[] | undefined
						let selected: string | undefined
						try {
							const parsedMessage = JSON.parse(message.text || "{}") as ClineAskQuestion
							question = parsedMessage.question
							options = parsedMessage.options
							selected = parsedMessage.selected
						} catch (_e) {
							// legacy messages would pass question directly
							question = message.text
						}

						return (
							<>
								{title && (
									<div style={headerStyle}>
										{icon}
										{title}
									</div>
								)}
								<WithCopyButton
									onMouseUp={handleMouseUp}
									position="bottom-right"
									ref={contentRef}
									style={{ paddingTop: 10 }}
									textToCopy={question}>
									<Markdown markdown={question} />
									<OptionsButtons
										inputValue={inputValue}
										isActive={
											(isLast && lastModifiedMessage?.ask === "followup") ||
											(!selected && options && options.length > 0)
										}
										options={options}
										selected={selected}
									/>
									{quoteButtonState.visible && (
										<QuoteButton
											left={quoteButtonState.left}
											onClick={() => {
												handleQuoteClick()
											}}
											top={quoteButtonState.top}
										/>
									)}
								</WithCopyButton>
							</>
						)
					case "new_task":
						return (
							<>
								<div style={headerStyle}>
									<span
										className="codicon codicon-new-file"
										style={{
											color: normalColor,
											marginBottom: "-1.5px",
										}}></span>
									<span style={{ color: normalColor, fontWeight: "bold" }}>
										Careti wants to start a new task:
									</span>
								</div>
								<NewTaskPreview context={message.text || ""} />
							</>
						)
					case "condense":
						return (
							<>
								<div style={headerStyle}>
									<span
										className="codicon codicon-new-file"
										style={{
											color: normalColor,
											marginBottom: "-1.5px",
										}}></span>
									<span style={{ color: normalColor, fontWeight: "bold" }}>
										Careti wants to condense your conversation:
									</span>
								</div>
								<NewTaskPreview context={message.text || ""} />
							</>
						)
					case "report_bug":
						return (
							<>
								<div style={headerStyle}>
									<span
										className="codicon codicon-new-file"
										style={{
											color: normalColor,
											marginBottom: "-1.5px",
										}}></span>
									<span style={{ color: normalColor, fontWeight: "bold" }}>
										Careti wants to create a Github issue:
									</span>
								</div>
								<ReportBugPreview data={message.text || ""} />
							</>
						)
					case "plan_mode_respond": {
						let response: string | undefined
						let options: string[] | undefined
						let selected: string | undefined
						try {
							const parsedMessage = JSON.parse(message.text || "{}") as ClinePlanModeResponse
							response = parsedMessage.response
							options = parsedMessage.options
							selected = parsedMessage.selected
						} catch (_e) {
							// legacy messages would pass response directly
							response = message.text
						}
						return (
							<WithCopyButton
								onMouseUp={handleMouseUp}
								position="bottom-right"
								ref={contentRef}
								textToCopy={response}>
								<Markdown markdown={response} />
								<OptionsButtons
									inputValue={inputValue}
									isActive={
										(isLast && lastModifiedMessage?.ask === "plan_mode_respond") ||
										(!selected && options && options.length > 0)
									}
									options={options}
									selected={selected}
								/>
								{quoteButtonState.visible && (
									<QuoteButton
										left={quoteButtonState.left}
										onClick={() => {
											handleQuoteClick()
										}}
										top={quoteButtonState.top}
									/>
								)}
							</WithCopyButton>
						)
					}
					default:
						return null
				}
		}
	},
)
