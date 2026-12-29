import { Anthropic } from "@anthropic-ai/sdk"
import { Tool as AnthropicTool } from "@anthropic-ai/sdk/resources/index"
import { Stream as AnthropicStream } from "@anthropic-ai/sdk/streaming"
import { AnthropicModelId, anthropicDefaultModelId, anthropicModels, CLAUDE_SONNET_1M_SUFFIX, ModelInfo } from "@shared/api"
import { ClineStorageMessage } from "@/shared/messages/content"
import { fetch } from "@/shared/net"
import { ClineTool } from "@/shared/tools"
import { ApiHandler, CommonApiHandlerOptions } from "../index"
import { withRetry } from "../retry"
import { sanitizeAnthropicMessages } from "../transform/anthropic-format"
import { ApiStream } from "../transform/stream"
// CARETI MODIFICATION: 모델 세대별 요청 규칙
import { resolveClaudeRequestRules } from "@careti/core/api/providers/claude-request-rules"

// CARETI MODIFICATION: 모델이 응답을 거절했을 때 보이는 문구
const REFUSAL_NOTICE =
	"The model refused to respond to this request (stop_reason: refusal). Try rephrasing the request or use a different model."

interface AnthropicHandlerOptions extends CommonApiHandlerOptions {
	apiKey?: string
	anthropicBaseUrl?: string
	apiModelId?: string
	thinkingBudgetTokens?: number
}

export class AnthropicHandler implements ApiHandler {
	private options: AnthropicHandlerOptions
	private client: Anthropic | undefined

	constructor(options: AnthropicHandlerOptions) {
		this.options = options
	}

	private ensureClient(): Anthropic {
		if (!this.client) {
			if (!this.options.apiKey) {
				throw new Error("Anthropic API key is required")
			}
			try {
				this.client = new Anthropic({
					apiKey: this.options.apiKey,
					baseURL: this.options.anthropicBaseUrl || undefined,
					fetch, // Use configured fetch with proxy support
				})
			} catch (error) {
				throw new Error(`Error creating Anthropic client: ${error.message}`)
			}
		}
		return this.client
	}

	@withRetry()
	async *createMessage(systemPrompt: string, messages: ClineStorageMessage[], tools?: ClineTool[]): ApiStream {
		const client = this.ensureClient()

		const model = this.getModel()
		let stream: AnthropicStream<Anthropic.RawMessageStreamEvent>

		const modelId = model.id.endsWith(CLAUDE_SONNET_1M_SUFFIX) ? model.id.slice(0, -CLAUDE_SONNET_1M_SUFFIX.length) : model.id
		const enable1mContextWindow = model.id.endsWith(CLAUDE_SONNET_1M_SUFFIX)

		const budget_tokens = this.options.thinkingBudgetTokens || 0

		// Tools are available only when native tools are enabled.
		const nativeToolsOn = tools?.length && tools?.length > 0
		// CARETI MODIFICATION: 모델 세대별 요청 규칙(thinking 방식, effort, temperature, 도구 사용 강제)은
		// careti-src에 있다. 세대에 맞지 않는 파라미터를 보내면 API가 400으로 거부한다
		const requestRules = resolveClaudeRequestRules(modelId, budget_tokens)

		switch (modelId) {
			// 'latest' alias does not support cache_control
			// CARETI MODIFICATION: 모델 카탈로그 현행화(2026-10) — 5.x/4.6+ 추가, retire된 claude-3 세대 제거
			case "claude-sonnet-5-6":
			case "claude-opus-5-6":
			case "claude-fable-5-2":
			case "claude-sonnet-5-5":
			case "claude-opus-5-5":
			case "claude-haiku-5-5":
			case "claude-opus-5":
			case "claude-sonnet-5":
			case "claude-opus-4-8":
			case "claude-opus-4-7":
			case "claude-sonnet-4-6":
			case "claude-opus-4-6":
			case "claude-haiku-4-5-20251001":
			case "claude-sonnet-4-5-20250929:1m":
			case "claude-sonnet-4-5-20250929":
			case "claude-sonnet-4-20250514":
			case "claude-3-7-sonnet-20250219":
			case "claude-3-5-haiku-20241022":
			case "claude-opus-4-5-20251101":
			case "claude-opus-4-20250514":
			case "claude-opus-4-1-20250805": {
				/*
				The latest message will be the new user message, one before will be the assistant message from a previous request, and the user message before that will be a previously cached user message. So we need to mark the latest user message as ephemeral to cache it for the next request, and mark the second to last user message as ephemeral to let the server know the last message to retrieve from the cache for the current request..
				*/
				const userMsgIndices = messages.reduce((acc, msg, index) => {
					if (msg.role === "user") {
						acc.push(index)
					}
					return acc
				}, [] as number[])
				const lastUserMsgIndex = userMsgIndices[userMsgIndices.length - 1] ?? -1
				const secondLastMsgUserIndex = userMsgIndices[userMsgIndices.length - 2] ?? -1

				const anthropicMessages = sanitizeAnthropicMessages(messages, lastUserMsgIndex, secondLastMsgUserIndex)

				stream = await client.messages.create(
					{
						model: modelId,
						thinking: requestRules.thinking as unknown as Anthropic.ThinkingConfigParam,
						...(requestRules.outputConfig ? ({ output_config: requestRules.outputConfig } as object) : {}),
						max_tokens: model.info.maxTokens || 8192,
						// "Thinking isn’t compatible with temperature, top_p, or top_k modifications as well as forced tool use."
						// (https://docs.anthropic.com/en/docs/build-with-claude/extended-thinking#important-considerations-when-using-extended-thinking)
						temperature: requestRules.temperature, // CARETI MODIFICATION: 4.7 이후 세대는 temperature를 받지 않는다
						system: [
							{
								text: systemPrompt,
								type: "text",
								cache_control: { type: "ephemeral" },
							},
						], // setting cache breakpoint for system prompt so new tasks can reuse it
						messages: anthropicMessages,
						// tools, // cache breakpoints go from tools > system > messages, and since tools dont change, we can just set the breakpoint at the end of system (this avoids having to set a breakpoint at the end of tools which by itself does not meet min requirements for haiku caching)
						stream: true,
						tools: nativeToolsOn ? (tools as AnthropicTool[]) : undefined,
						// tool_choice options:
						// - none: disables tool use, even if tools are provided. Claude will not call any tools.
						// - auto: allows Claude to decide whether to call any provided tools or not. This is the default value when tools are provided.
						// - any: tells Claude that it must use one of the provided tools, but doesn’t force a particular tool.
						// NOTE: Forcing tool use when tools are provided will result in error when thinking is also enabled.
						// CARETI MODIFICATION: 5.x 세대는 thinking이 켜져 있어 도구 사용을 강제할 수 없다
						tool_choice: nativeToolsOn && requestRules.canForceToolChoice ? { type: "any" } : undefined,
					},
					(() => {
						// 1m context window beta header
						if (enable1mContextWindow) {
							return {
								headers: {
									"anthropic-beta": "context-1m-2025-08-07",
								},
							}
						} else {
							return undefined
						}
					})(),
				)
				break
			}
			default: {
				stream = await client.messages.create({
					model: modelId,
					max_tokens: model.info.maxTokens || 8192,
					temperature: 0,
					system: [{ text: systemPrompt, type: "text" }],
					messages: sanitizeAnthropicMessages(messages),
					// tools,
					// tool_choice: { type: "auto" },
					stream: true,
				})
				break
			}
		}

		const lastStartedToolCall = { id: "", name: "", arguments: "" }

		for await (const chunk of stream) {
			switch (chunk?.type) {
				case "message_start":
					{
						// tells us cache reads/writes/input/output
						const usage = chunk.message.usage
						yield {
							type: "usage",
							inputTokens: usage.input_tokens || 0,
							outputTokens: usage.output_tokens || 0,
							cacheWriteTokens: usage.cache_creation_input_tokens || undefined,
							cacheReadTokens: usage.cache_read_input_tokens || undefined,
						}
					}
					break
				case "message_delta":
					// tells us stop_reason, stop_sequence, and output tokens along the way and at the end of the message

					yield {
						type: "usage",
						inputTokens: 0,
						outputTokens: chunk.usage.output_tokens || 0,
					}
					// CARETI MODIFICATION: 안전 분류기가 요청을 거절하면 내용 없이 stop_reason "refusal"로 끝난다.
					// 빈 응답으로 두면 원인을 알 수 없으므로 그 사실을 응답으로 보인다
					if ((chunk.delta?.stop_reason as string | null | undefined) === "refusal") {
						yield { type: "text", text: REFUSAL_NOTICE }
					}
					break
				case "message_stop":
					// no usage data, just an indicator that the message is done
					break
				case "content_block_start":
					switch (chunk.content_block.type) {
						case "thinking":
							yield {
								type: "reasoning",
								reasoning: chunk.content_block.thinking || "",
								signature: chunk.content_block.signature,
							}
							break
						case "redacted_thinking":
							// Content is encrypted, and we don't to pass placeholder text back to the API
							yield {
								type: "reasoning",
								reasoning: "[Redacted thinking block]",
								redacted_data: chunk.content_block.data,
							}
							break
						case "tool_use":
							if (chunk.content_block.id && chunk.content_block.name) {
								// Convert Anthropic tool_use to OpenAI-compatible format
								lastStartedToolCall.id = chunk.content_block.id
								lastStartedToolCall.name = chunk.content_block.name
								lastStartedToolCall.arguments = ""
							}
							break
						case "text":
							// we may receive multiple text blocks, in which case just insert a line break between them
							if (chunk.index > 0) {
								yield {
									type: "text",
									text: "\n",
								}
							}
							yield {
								type: "text",
								text: chunk.content_block.text,
							}
							break
					}
					break
				case "content_block_delta":
					switch (chunk.delta.type) {
						case "thinking_delta":
							// 'reasoning' type just displays in the UI, but reasoning with signature will be used to send the thinking traces back to the API
							yield {
								type: "reasoning",
								reasoning: chunk.delta.thinking,
							}
							break
						case "signature_delta":
							// It's used when sending the thinking block back to the API
							// API expects this in completed form, not as array of deltas
							if (chunk.delta.signature) {
								yield {
									type: "reasoning",
									reasoning: "", // reasoning text is already sent via thinking_delta
									signature: chunk.delta.signature,
								}
							}
							break
						case "text_delta":
							yield {
								type: "text",
								text: chunk.delta.text,
							}
							break
						case "input_json_delta":
							if (lastStartedToolCall.id && lastStartedToolCall.name && chunk.delta.partial_json) {
								// 	// Convert Anthropic tool_use to OpenAI-compatible format
								yield {
									type: "tool_calls",
									tool_call: {
										...lastStartedToolCall,
										function: {
											...lastStartedToolCall,
											id: lastStartedToolCall.id,
											name: lastStartedToolCall.name,
											arguments: chunk.delta.partial_json,
										},
									},
								}
							}
							break
					}
					break

				case "content_block_stop":
					lastStartedToolCall.id = ""
					lastStartedToolCall.name = ""
					lastStartedToolCall.arguments = ""
					break
			}
		}
	}

	getModel(): { id: AnthropicModelId; info: ModelInfo } {
		const modelId = this.options.apiModelId
		if (modelId && modelId in anthropicModels) {
			const id = modelId as AnthropicModelId
			return { id, info: anthropicModels[id] }
		}
		return {
			id: anthropicDefaultModelId,
			info: anthropicModels[anthropicDefaultModelId],
		}
	}
}
