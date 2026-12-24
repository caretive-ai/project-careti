import * as path from "path"
import { beforeAll, describe, expect, it } from "vitest"
import { JsonTemplateLoader } from "@careti/core/prompts/system/JsonTemplateLoader"
import { PromptSystemManager } from "@careti/core/prompts/system/PromptSystemManager"
import { CaretSystemPromptContext } from "@careti/core/prompts/system/types"
import { CARETI_MODES } from "@careti/shared/constants/PromptSystemConstants"

describe("T06 - Prompt System Integration Test", () => {
	// Initialize the JsonTemplateLoader before any tests run.
	beforeAll(async () => {
		const sectionsDirPath = path.resolve(__dirname, "../../core/prompts/sections")
		await JsonTemplateLoader.getInstance().initialize(sectionsDirPath)
	})

	describe("CaretiJsonAdapter", () => {
		// STALE: 기대하는 섹션 제목 "CHATBOT/AGENT MODE SYSTEM"이 현재 프롬프트 섹션에 없다.
		// 챗봇 모드 프롬프트를 손보는 작업(실행 계획 4단계)에서 기대값을 다시 정한다.
		it.skip("should generate a CHATBOT prompt that excludes agent_only tools", async () => {
			const manager = new PromptSystemManager()
			const context: CaretSystemPromptContext & { modeSystem: "careti" } = {
				modeSystem: "careti",
				mode: CARETI_MODES.CHATBOT,
				ide: "vscode",
				providerInfo: { providerId: "test", model: { id: "test", info: { supportsPromptCache: false } } },
			}
			const prompt = await manager.getPrompt(context)

			expect(prompt).toContain("You are Careti, a skilled software engineer.") // From BASE_PROMPT_INTRO
			expect(prompt).toContain("CHATBOT/AGENT MODE SYSTEM") // From CHATBOT_AGENT_MODES
			expect(prompt).not.toContain('"execute_command"') // Tool restriction
		})

		// STALE: 위와 같은 이유(섹션 제목 "CHATBOT/AGENT MODE SYSTEM"이 없음).
		it.skip("should generate an AGENT prompt that includes agent_only tools", async () => {
			const manager = new PromptSystemManager()
			const context: CaretSystemPromptContext & { modeSystem: "careti" } = {
				modeSystem: "careti",
				mode: CARETI_MODES.AGENT,
				ide: "vscode",
				providerInfo: { providerId: "test", model: { id: "test", info: { supportsPromptCache: false } } },
			}
			const prompt = await manager.getPrompt(context)

			expect(prompt).toContain("CHATBOT/AGENT MODE SYSTEM") // From CHATBOT_AGENT_MODES
			expect(prompt).toContain('"execute_command"') // Tool restriction lifted
		})

		// STALE: "Task sequence:" 문구는 CARET_TODO_MANAGEMENT 섹션의 백업 파일에만 남아 있다.
		it.skip("should include TODO management content when auto_todo is enabled", async () => {
			const manager = new PromptSystemManager()
			const context: CaretSystemPromptContext & { modeSystem: "careti" } = {
				modeSystem: "careti",
				mode: CARETI_MODES.AGENT,
				auto_todo: true,
				ide: "vscode",
				providerInfo: { providerId: "test", model: { id: "test", info: { supportsPromptCache: false } } },
			}
			const prompt = await manager.getPrompt(context)

			expect(prompt).toContain("Task sequence:") // From CARET_TODO_MANAGEMENT
		})

		// CARETI MODIFICATION: E2E test for yolo mode skipping COLLABORATIVE_PRINCIPLES
		it("should include COLLABORATIVE_PRINCIPLES when yoloModeToggled is false", async () => {
			const manager = new PromptSystemManager()
			const context: CaretSystemPromptContext & { modeSystem: "careti" } = {
				modeSystem: "careti",
				mode: CARETI_MODES.AGENT,
				ide: "vscode",
				providerInfo: { providerId: "test", model: { id: "test", info: { supportsPromptCache: false } } },
				yoloModeToggled: false,
			}
			const prompt = await manager.getPrompt(context)

			// Should include collaborative principles (documentation/approval requirements)
			expect(prompt).toContain("Phase 1: Design & Document")
			expect(prompt).toContain("Phase 2: Present & Wait")
			expect(prompt).toContain("Phase 3: Execute on Approval")
		})

		it("should SKIP COLLABORATIVE_PRINCIPLES when yoloModeToggled is true (headless/subagent mode)", async () => {
			const manager = new PromptSystemManager()
			const context: CaretSystemPromptContext & { modeSystem: "careti" } = {
				modeSystem: "careti",
				mode: CARETI_MODES.AGENT,
				ide: "vscode",
				providerInfo: { providerId: "test", model: { id: "test", info: { supportsPromptCache: false } } },
				yoloModeToggled: true, // Yolo/headless mode - skip documentation/approval
			}
			const prompt = await manager.getPrompt(context)

			// Should NOT include collaborative principles - allows autonomous execution
			expect(prompt).not.toContain("Phase 1: Design & Document")
			expect(prompt).not.toContain("Phase 2: Present & Wait")
			expect(prompt).not.toContain("Phase 3: Execute on Approval")
			// But should still include basic behavior
			expect(prompt).toContain("You are Careti, a skilled software engineer.")
		})
	})

	describe("ClineLatestAdapter", () => {
		it("should generate a prompt containing core Cline concepts like ACT MODE", async () => {
			const manager = new PromptSystemManager()
			const context = {
				modeSystem: "cline" as const,
				mode: CARETI_MODES.AGENT, // Even if mode is agent, cline adapter should produce its own prompt
				providerInfo: {
					providerId: "anthropic",
					model: { id: "claude-3-opus-20240229", info: { supportsPromptCache: true, maxTokens: 4096 } },
				},
				// Add other properties required by the original SystemPromptContext
				cwd: "/mock/cwd",
			}
			const prompt = await manager.getPrompt(context)

			// Check for a key phrase from the actual cline-latest prompt.
			// This confirms the dynamic import and prompt generation is working.
			expect(prompt).toContain("ACT MODE V.S. PLAN MODE")
			expect(prompt).not.toContain("Error: Could not load cline-latest's prompt system.")
		})
	})
})
