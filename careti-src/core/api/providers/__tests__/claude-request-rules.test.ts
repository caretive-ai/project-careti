// 회귀 테스트: Claude 모델 세대에 맞는 요청을 만든다.
// 배경: 4.7 이후 세대는 temperature를 받지 않고, 5.x 세대는 thinking을 끌 수 없으며 도구 사용 강제(tool_choice any)를
//       거부한다. 예전 핸들러는 모든 모델에 temperature 0과 tool_choice any를 보내 새 모델에서 400이 났다.
//       또 thinking 예산을 effort로 바꿀 때 "8,192 이하면 low"로 정했는데 슬라이더 최댓값이 6,000이라 항상 low였다.

import { parseClaudeGeneration, resolveClaudeRequestRules } from "@careti/core/api/providers/claude-request-rules"
import { AnthropicHandler } from "@core/api/providers/anthropic"
import {
	ANTHROPIC_MAX_THINKING_BUDGET,
	ANTHROPIC_MIN_THINKING_BUDGET,
	anthropicDefaultModelId,
	anthropicModels,
} from "@shared/api"
import { claudeSupportsThinkingControl } from "@shared/claude-generation"
import { expect } from "chai"
import { describe, it } from "mocha"

const MID_BUDGET = Math.round((ANTHROPIC_MIN_THINKING_BUDGET + ANTHROPIC_MAX_THINKING_BUDGET) / 2)

describe("Claude 요청 규칙", () => {
	describe("모델 세대 판별", () => {
		it("모델 ID에서 계열과 세대를 읽는다", () => {
			expect(parseClaudeGeneration("claude-opus-5-6")).to.deep.include({ family: "opus", major: 5, minor: 6 })
			expect(parseClaudeGeneration("claude-fable-5-2")).to.deep.include({ family: "fable", major: 5, minor: 2 })
			expect(parseClaudeGeneration("claude-sonnet-5")).to.deep.include({ family: "sonnet", major: 5, minor: 0 })
			expect(parseClaudeGeneration("claude-opus-4-8")).to.deep.include({ major: 4, minor: 8 })
		})

		it("날짜 접미사를 세대 번호로 착각하지 않는다", () => {
			expect(parseClaudeGeneration("claude-sonnet-4-20250514")).to.deep.include({ major: 4, minor: 0 })
			expect(parseClaudeGeneration("claude-sonnet-4-5-20250929")).to.deep.include({ major: 4, minor: 5 })
			expect(parseClaudeGeneration("claude-haiku-4-5-20251001")).to.deep.include({ family: "haiku", major: 4, minor: 5 })
			expect(parseClaudeGeneration("claude-opus-4-1-20250805")).to.deep.include({ major: 4, minor: 1 })
		})

		it("3.x 세대의 ID 형식도 읽는다", () => {
			expect(parseClaudeGeneration("claude-3-7-sonnet-20250219")).to.deep.include({ family: "sonnet", major: 3, minor: 7 })
			expect(parseClaudeGeneration("claude-3-5-haiku-20241022")).to.deep.include({ family: "haiku", major: 3, minor: 5 })
		})

		it("Claude 모델이 아니면 undefined다", () => {
			expect(parseClaudeGeneration("gpt-6")).to.equal(undefined)
		})
	})

	describe("thinking 조절 슬라이더를 보일 모델", () => {
		it("목록에 있는 4 이후 세대와 3.7은 모두 해당한다", () => {
			for (const modelId of Object.keys(anthropicModels)) {
				const expected = !modelId.includes("claude-3-5")
				expect(claudeSupportsThinkingControl(modelId), modelId).to.equal(expected)
			}
			expect(claudeSupportsThinkingControl("claude-3-7-sonnet-20250219")).to.equal(true)
			expect(claudeSupportsThinkingControl("gpt-6")).to.equal(false)
		})
	})

	describe("temperature", () => {
		it("4.7 이후 세대에는 보내지 않는다", () => {
			for (const model of [
				"claude-opus-4-7",
				"claude-opus-4-8",
				"claude-sonnet-5",
				"claude-opus-5-5",
				"claude-sonnet-5-6",
				"claude-haiku-5-5",
				"claude-fable-5-2",
			]) {
				expect(resolveClaudeRequestRules(model, 0).temperature, `${model}, thinking 끔`).to.equal(undefined)
				expect(resolveClaudeRequestRules(model, MID_BUDGET).temperature, `${model}, thinking 켬`).to.equal(undefined)
			}
		})

		it("4.6 이전 세대에는 thinking을 끈 경우에만 0을 보낸다", () => {
			for (const model of ["claude-sonnet-4-6", "claude-sonnet-4-5-20250929", "claude-3-7-sonnet-20250219"]) {
				expect(resolveClaudeRequestRules(model, 0).temperature, model).to.equal(0)
				expect(resolveClaudeRequestRules(model, MID_BUDGET).temperature, model).to.equal(undefined)
			}
		})
	})

	describe("thinking", () => {
		it("5.x 세대는 항상 adaptive이고, 생각 내용을 요약으로 받는다", () => {
			for (const model of [
				"claude-opus-5-6",
				"claude-sonnet-5-6",
				"claude-opus-5",
				"claude-haiku-5-5",
				"claude-fable-5-2",
			]) {
				for (const budget of [0, MID_BUDGET]) {
					expect(resolveClaudeRequestRules(model, budget).thinking, `${model}, 예산 ${budget}`).to.deep.equal({
						type: "adaptive",
						display: "summarized",
					})
				}
			}
		})

		it("4.6~4.8 세대는 켰을 때만 adaptive를 보낸다", () => {
			for (const model of ["claude-opus-4-8", "claude-opus-4-7", "claude-sonnet-4-6"]) {
				expect(resolveClaudeRequestRules(model, 0).thinking, model).to.equal(undefined)
				expect(resolveClaudeRequestRules(model, MID_BUDGET).thinking, model).to.deep.equal({
					type: "adaptive",
					display: "summarized",
				})
			}
		})

		it("4.5 이전 세대는 예산 방식(enabled + budget_tokens)을 쓴다", () => {
			expect(resolveClaudeRequestRules("claude-sonnet-4-5-20250929", 4000).thinking).to.deep.equal({
				type: "enabled",
				budget_tokens: 4000,
			})
			expect(resolveClaudeRequestRules("claude-sonnet-4-5-20250929", 0).thinking).to.equal(undefined)
		})

		it("thinking을 지원하지 않는 모델에는 보내지 않는다", () => {
			expect(resolveClaudeRequestRules("claude-3-5-haiku-20241022", 4000).thinking).to.equal(undefined)
			expect(resolveClaudeRequestRules("claude-3-5-haiku-20241022", 4000).temperature).to.equal(0)
		})
	})

	describe("effort", () => {
		it("슬라이더 위치에 따라 low, medium, high가 모두 나온다", () => {
			const effortAt = (budget: number) => resolveClaudeRequestRules("claude-opus-5-6", budget).outputConfig?.effort
			expect(effortAt(ANTHROPIC_MIN_THINKING_BUDGET)).to.equal("low")
			expect(effortAt(MID_BUDGET)).to.equal("medium")
			expect(effortAt(ANTHROPIC_MAX_THINKING_BUDGET)).to.equal("high")
		})

		it("thinking 예산을 0으로 두면 effort를 보내지 않는다 (모델 기본값을 쓴다)", () => {
			expect(resolveClaudeRequestRules("claude-opus-5-6", 0).outputConfig).to.equal(undefined)
		})

		it("예산 방식 세대에는 effort를 보내지 않는다", () => {
			expect(resolveClaudeRequestRules("claude-sonnet-4-5-20250929", 4000).outputConfig).to.equal(undefined)
		})
	})

	describe("도구 사용 강제", () => {
		it("5.x 세대에는 강제하지 않는다", () => {
			for (const model of [
				"claude-opus-5-6",
				"claude-sonnet-5-6",
				"claude-sonnet-5-5",
				"claude-opus-5",
				"claude-fable-5-2",
			]) {
				expect(resolveClaudeRequestRules(model, 0).canForceToolChoice, model).to.equal(false)
			}
		})

		it("4.x 이전 세대는 thinking을 끈 경우에만 강제한다", () => {
			expect(resolveClaudeRequestRules("claude-opus-4-8", 0).canForceToolChoice).to.equal(true)
			expect(resolveClaudeRequestRules("claude-opus-4-8", MID_BUDGET).canForceToolChoice).to.equal(false)
			expect(resolveClaudeRequestRules("claude-sonnet-4-5-20250929", 0).canForceToolChoice).to.equal(true)
		})
	})

	describe("Anthropic 핸들러가 보내는 요청", () => {
		const tools = [{ name: "read_file", description: "read", input_schema: { type: "object", properties: {} } }] as any

		/** 실제 createMessage()를 돌리고, API로 나갈 요청 본문을 가로챈다 */
		async function capture(modelId: string, thinkingBudgetTokens: number, events: any[] = []) {
			const handler = new AnthropicHandler({ apiKey: "test-key", apiModelId: modelId, thinkingBudgetTokens })
			let body: any
			;(handler as any).client = {
				messages: {
					create: async (requestBody: any) => {
						body = requestBody
						return (async function* () {
							yield* events
						})()
					},
				},
			}
			const chunks: any[] = []
			for await (const chunk of handler.createMessage("system", [{ role: "user", content: "hi" }] as any, tools)) {
				chunks.push(chunk)
			}
			return { body, chunks }
		}

		it("새 세대 모델: temperature와 도구 강제 없이 adaptive thinking으로 보낸다", async () => {
			const { body } = await capture("claude-opus-5-6", 0)
			expect(body.model).to.equal("claude-opus-5-6")
			// undefined인 값은 JSON으로 보낼 때 빠진다
			const sent = JSON.parse(JSON.stringify(body))
			expect(sent).to.not.have.property("temperature")
			expect(sent).to.not.have.property("tool_choice")
			expect(body.thinking).to.deep.equal({ type: "adaptive", display: "summarized" })
			expect(sent).to.not.have.property("output_config")
			expect(sent.tools).to.have.length(1)
		})

		it("새 세대 모델: thinking 예산은 effort로 바뀐다", async () => {
			const { body } = await capture("claude-sonnet-5-6", ANTHROPIC_MAX_THINKING_BUDGET)
			expect(body.output_config).to.deep.equal({ effort: "high" })
			expect(JSON.stringify(body)).to.not.include("budget_tokens")
		})

		it("예전 세대 모델: 기존 동작을 유지한다", async () => {
			const { body } = await capture("claude-sonnet-4-5-20250929", 0)
			expect(body.temperature).to.equal(0)
			expect(body.tool_choice).to.deep.equal({ type: "any" })
			expect(body.thinking).to.equal(undefined)
		})

		it("모델이 응답을 거절하면(stop_reason: refusal) 빈 응답 대신 그 사실을 알린다", async () => {
			const { chunks } = await capture("claude-opus-5-6", 0, [
				{ type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 0 } } },
				{ type: "message_delta", delta: { stop_reason: "refusal" }, usage: { output_tokens: 0 } },
				{ type: "message_stop" },
			])
			const text = chunks
				.filter((chunk) => chunk.type === "text")
				.map((chunk) => chunk.text)
				.join("")
			expect(text).to.include("refus")
		})
	})

	describe("모델 목록", () => {
		it("현재 세대 모델이 들어 있다", () => {
			for (const model of ["claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"]) {
				expect(anthropicModels, model).to.have.property(model)
			}
		})

		it("기본 모델은 현재 Sonnet이다", () => {
			expect(anthropicDefaultModelId).to.equal("claude-sonnet-5-6")
		})

		it("목록의 모든 모델에 프롬프트 캐싱 요청을 쓴다", async () => {
			// 캐싱 분기에 없는 모델은 시스템 프롬프트에 cache_control이 붙지 않아 매 요청 전체 요금을 낸다
			for (const modelId of Object.keys(anthropicModels)) {
				const handler = new AnthropicHandler({ apiKey: "test-key", apiModelId: modelId })
				let body: any
				;(handler as any).client = {
					messages: {
						create: async (requestBody: any) => {
							body = requestBody
							return (async function* () {})()
						},
					},
				}
				for await (const _ of handler.createMessage("system", [{ role: "user", content: "hi" }] as any)) {
					// 요청 본문만 본다
				}
				if (anthropicModels[modelId as keyof typeof anthropicModels].supportsPromptCache) {
					expect(body.system[0].cache_control, modelId).to.deep.equal({ type: "ephemeral" })
				}
			}
		})
	})
})
