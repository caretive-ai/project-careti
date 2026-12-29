// 회귀 테스트: Careti 챗봇 모드에서는 읽기 전용 도구만 실행된다 (F07의 도구 제한 시스템).
// 배경: CaretiModeManager.isToolAllowed()는 있었지만 도구 실행기가 부르지 않았다.
//       그래서 챗봇 모드에서도 모델이 execute_command 등을 요청하면 그대로 실행됐다.
//       프롬프트에서 도구 설명만 뺐을 뿐, 실행 단계의 차단은 없었다.
// 요구: 챗봇 모드에서 파일 쓰기·명령 실행 등은 실행 단계에서 거부한다.
//       에이전트 모드와 Cline 모드 시스템은 영향을 받지 않는다.

import * as path from "node:path"
import { getChatbotModeToolBlockMessage, isToolAllowedInChatbotMode } from "@careti/core/modes/chatbot-tool-policy"
import { CaretiModeManager } from "@careti/core/modes/CaretiModeManager"
import { JsonTemplateLoader } from "@careti/core/prompts/system/JsonTemplateLoader"
import { PromptSystemManager } from "@careti/core/prompts/system/PromptSystemManager"
import { CARETI_MODES } from "@careti/shared/constants/PromptSystemConstants"
import { ToolExecutor } from "@core/task/ToolExecutor"
import { expect } from "chai"
import { afterEach, before, describe, it } from "mocha"
import { registerClineToolSets } from "@/core/prompts/system-prompt/tools/init"
import { HostProvider } from "@/hosts/host-provider"

function setCaretMode(mode: "chatbot" | "agent") {
	;(CaretiModeManager as any).caretMode = mode
	;(CaretiModeManager as any).initialized = true
}

/** 실제 ToolExecutor.execute()를 돌리되, 도구 실행 자체와 화면 출력은 기록만 한다 */
function createExecutor(modeSystem: "careti" | "cline" | undefined) {
	const calls = { executed: [] as string[], errors: [] as string[], toolResults: [] as string[] }
	const executor = Object.create(ToolExecutor.prototype) as any
	executor.coordinator = { has: () => true }
	executor.taskState = { didRejectTool: false, didAlreadyUseTool: false, userMessageContent: [] }
	executor.stateManager = {
		getGlobalSettingsKey: () => false,
		getGlobalStateKey: (key: string) => (key === "caretModeSystem" ? modeSystem : undefined),
	}
	executor.browserSession = { closeBrowser: async () => {} }
	executor.asToolConfig = () => ({})
	executor.say = async (type: string, text: string) => {
		if (type === "error") {
			calls.errors.push(text)
		}
	}
	executor.pushToolResult = (content: unknown) => {
		calls.toolResults.push(String(content))
	}
	executor.saveCheckpoint = async () => {}
	executor.handlePartialBlock = async (block: any) => {
		calls.executed.push(block.name)
	}
	executor.handleCompleteBlock = async (block: any) => {
		calls.executed.push(block.name)
	}
	const run = async (name: string, partial = false) => {
		await executor.execute({ type: "tool_use", name, params: {}, partial })
		return calls
	}
	return { run, calls }
}

describe("Careti 챗봇 모드의 도구 제한", function () {
	this.timeout(30_000)

	afterEach(() => {
		setCaretMode("agent")
	})

	describe("도구 실행기", () => {
		for (const tool of ["write_to_file", "replace_in_file", "execute_command", "browser_action", "use_mcp_tool"]) {
			it(`챗봇 모드: ${tool} 요청을 거부한다`, async () => {
				setCaretMode("chatbot")
				const { run } = createExecutor("careti")
				const calls = await run(tool)

				expect(calls.executed, "도구가 실행되면 안 된다").to.deep.equal([])
				expect(calls.errors).to.have.length(1)
				expect(calls.errors[0]).to.include(tool).and.include("CHATBOT")
				expect(calls.toolResults).to.have.length(1)
				expect(calls.toolResults[0]).to.include(tool) // 모델에게도 거부 이유를 돌려준다
			})
		}

		for (const tool of [
			"read_file",
			"list_files",
			"search_files",
			"ask_followup_question",
			"web_fetch",
			"attempt_completion",
		]) {
			it(`챗봇 모드: ${tool}은 실행한다`, async () => {
				setCaretMode("chatbot")
				const { run } = createExecutor("careti")
				const calls = await run(tool)
				expect(calls.executed).to.deep.equal([tool])
				expect(calls.errors).to.deep.equal([])
			})
		}

		it("챗봇 모드: 스트리밍 중인(부분) 요청도 거부한다", async () => {
			setCaretMode("chatbot")
			const { run } = createExecutor("careti")
			const calls = await run("execute_command", true)
			expect(calls.executed).to.deep.equal([])
			expect(calls.errors).to.have.length(1)
		})

		it("에이전트 모드: 모든 도구를 실행한다", async () => {
			setCaretMode("agent")
			for (const tool of ["write_to_file", "execute_command", "browser_action"]) {
				const calls = await createExecutor("careti").run(tool)
				expect(calls.executed).to.deep.equal([tool])
				expect(calls.errors).to.deep.equal([])
			}
		})

		it("Cline 모드 시스템: Careti 모드 값과 무관하게 제한하지 않는다", async () => {
			setCaretMode("chatbot")
			const { run } = createExecutor("cline")
			const calls = await run("execute_command")
			expect(calls.executed).to.deep.equal(["execute_command"])
			expect(calls.errors).to.deep.equal([])
		})
	})

	describe("판정 규칙", () => {
		it("대화 요약·새 작업처럼 시스템이나 사용자가 시킨 도구는 챗봇 모드에서도 허용한다", () => {
			// 막으면 긴 대화의 자동 요약과 /newtask, /smol, /reportbug 명령이 챗봇 모드에서 동작하지 않는다
			for (const tool of ["summarize_task", "condense", "new_task", "report_bug", "plan_mode_respond", "focus_chain"]) {
				expect(isToolAllowedInChatbotMode(tool), tool).to.equal(true)
			}
		})

		it("작업 공간이나 외부에 영향을 주는 도구는 허용하지 않는다", () => {
			for (const tool of [
				"write_to_file",
				"replace_in_file",
				"apply_patch",
				"new_rule",
				"execute_command",
				"browser_action",
				"use_mcp_tool",
				"generate_image",
			]) {
				expect(isToolAllowedInChatbotMode(tool), tool).to.equal(false)
			}
		})

		it("CaretiModeManager.isToolAllowed()도 같은 규칙을 쓴다", () => {
			setCaretMode("chatbot")
			expect(CaretiModeManager.isToolAllowed("read_file")).to.equal(true)
			expect(CaretiModeManager.isToolAllowed("execute_command")).to.equal(false)
			setCaretMode("agent")
			expect(CaretiModeManager.isToolAllowed("execute_command")).to.equal(true)
		})

		it("모드 시스템이 저장돼 있지 않으면 기본 모드 시스템을 따른다", () => {
			expect(getChatbotModeToolBlockMessage("execute_command", undefined, "chatbot", "careti")).to.be.a("string")
			expect(getChatbotModeToolBlockMessage("execute_command", undefined, "chatbot", "cline")).to.equal(undefined)
		})
	})

	describe("프롬프트와의 일치", () => {
		before(async () => {
			HostProvider.reset()
			HostProvider.initialize(
				() => ({}) as any,
				() => ({}) as any,
				{
					workspaceClient: { getWorkspacePaths: async () => ({ paths: [] }) },
					envClient: {},
					windowClient: {},
					diffClient: {},
				} as any,
				() => {},
				async () => "http://localhost:1234/",
				async (name) => `/mock/path/${name}`,
				"/mock/extension",
				"/mock/globalstorage",
			)
			await JsonTemplateLoader.getInstance().initialize(path.resolve(__dirname, "../../prompts/sections"))
			registerClineToolSets()
		})

		it("챗봇 모드 프롬프트가 안내하는 도구는 모두 실행 단계에서도 허용된다", async () => {
			const prompt = await new PromptSystemManager().getPrompt({
				modeSystem: "careti",
				mode: CARETI_MODES.CHATBOT,
				ide: "vscode",
				cwd: process.cwd(),
				providerInfo: {
					providerId: "zai",
					model: { id: "glm-4.7", info: { supportsImages: false, supportsPromptCache: true } },
				},
			} as any)
			const advertised = [...prompt.matchAll(/^## ([a-z_]+)$/gm)].map((match) => match[1])
			expect(advertised).to.include("read_file")
			expect(advertised).to.not.include("write_to_file")
			expect(advertised).to.not.include("execute_command")
			for (const tool of advertised) {
				expect(isToolAllowedInChatbotMode(tool), `${tool}은 안내하면서 실행은 막는다`).to.equal(true)
			}
		})
	})
})
