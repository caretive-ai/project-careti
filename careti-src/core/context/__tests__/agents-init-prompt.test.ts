// 회귀 테스트: AGENTS 표준 초기화 질문은 UI 언어로 나오고, 워크스페이스마다 한 번만 묻는다.
// 배경: 질문 문구와 선택지가 한국어로 코드에 박혀 있어 영어 UI에서도 한국어로 나왔다.
//       또 "건너뛰기"를 골라도 새 태스크를 시작할 때마다 다시 물었다.
// 요구: 질문은 사용자의 언어 설정에 맞춰 나온다(UI가 지원하지 않는 언어면 영어).
//       한 번 답한 워크스페이스에서는 다시 묻지 않는다.

import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import { getAgentsInitPrompt, isInitializeAnswer } from "@careti/core/context/agents-init-prompt"
import { Task } from "@core/task"
import { TaskState } from "@core/task/TaskState"
import { expect } from "chai"
import { afterEach, beforeEach, describe, it } from "mocha"
import { HostProvider } from "@/hosts/host-provider"

const KOREAN = /[가-힣]/

/** 워크스페이스 단위 저장소(vscode의 workspaceState) 대역 */
function createWorkspaceState() {
	const values = new Map<string, unknown>()
	return {
		get: (key: string) => values.get(key),
		update: async (key: string, value: unknown) => {
			values.set(key, value)
		},
	}
}

describe("AGENTS 초기화 질문", () => {
	describe("문구", () => {
		it("영어 설정이면 질문과 선택지가 영어다", () => {
			const prompt = getAgentsInitPrompt("English")
			expect(prompt.question).to.not.match(KOREAN)
			expect(prompt.initialize).to.not.match(KOREAN)
			expect(prompt.skip).to.not.match(KOREAN)
			expect(prompt.question).to.include("AGENTS")
		})

		it("한국어 설정이면 한국어다", () => {
			const prompt = getAgentsInitPrompt("Korean - 한국어")
			expect(prompt.question).to.match(KOREAN)
			expect(prompt.initialize).to.match(KOREAN)
		})

		it("UI가 지원하는 7개 언어마다 문구가 있고 서로 다르다", () => {
			const settings = [
				"English",
				"Korean - 한국어",
				"Japanese - 日本語",
				"Simplified Chinese - 简体中文",
				"French - Français",
				"German - Deutsch",
				"Russian - Русский",
			]
			const questions = settings.map((setting) => getAgentsInitPrompt(setting).question)
			expect(new Set(questions).size).to.equal(settings.length)
		})

		it("UI가 지원하지 않는 언어나 설정이 없을 때는 영어다", () => {
			const english = getAgentsInitPrompt("English")
			expect(getAgentsInitPrompt("Spanish - Español")).to.deep.equal(english)
			expect(getAgentsInitPrompt(undefined)).to.deep.equal(english)
		})

		it("어느 언어의 초기화 선택지를 골라도 초기화로 알아듣는다", () => {
			for (const setting of ["English", "Korean - 한국어", "Japanese - 日本語", "German - Deutsch"]) {
				const prompt = getAgentsInitPrompt(setting)
				expect(isInitializeAnswer(prompt.initialize, prompt), setting).to.equal(true)
				expect(isInitializeAnswer(prompt.skip, prompt), setting).to.equal(false)
			}
			// 사용자가 다른 말을 입력하면 초기화하지 않는다
			expect(isInitializeAnswer("그냥 버그부터 고쳐 줘", getAgentsInitPrompt("Korean - 한국어"))).to.equal(false)
		})
	})

	describe("묻는 횟수", () => {
		let workspaceDir: string

		beforeEach(async () => {
			workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), "careti-agents-init-"))
			await fs.writeFile(path.join(workspaceDir, "package.json"), "{}") // 프로젝트 폴더로 인식되게 한다

			if (HostProvider.isInitialized()) {
				HostProvider.reset()
			}
			HostProvider.initialize(
				() => ({}) as any,
				() => ({}) as any,
				{
					workspaceClient: { getWorkspacePaths: async () => ({ paths: [workspaceDir] }) },
					envClient: {},
					windowClient: {},
					diffClient: {},
				} as any,
				() => {},
				async () => "",
				async () => "",
				"",
				"",
			)
		})

		afterEach(async () => {
			await fs.rm(workspaceDir, { recursive: true, force: true })
		})

		/** 새 태스크를 시작한 것처럼 Task를 만들고, 질문이 오면 answer로 답한다 */
		function createTask(
			workspaceState: ReturnType<typeof createWorkspaceState>,
			language: string,
			answer: (prompt: any) => string,
		) {
			const asked: any[] = []
			const task = Object.create(Task.prototype) as any
			task.taskState = new TaskState()
			task.cwd = workspaceDir
			task.taskId = "agents-init-test"
			task.controller = { context: { workspaceState } }
			task.stateManager = {
				getGlobalStateKey: (key: string) => (key === "caretModeSystem" ? "careti" : undefined),
				getGlobalSettingsKey: (key: string) => (key === "preferredLanguage" ? language : false),
			}
			task.say = async () => undefined
			task.ask = async (_type: string, text: string) => {
				const prompt = JSON.parse(text)
				asked.push(prompt)
				return { response: "messageResponse", text: answer(prompt) }
			}
			const start = async () => {
				const userContent: any[] = [{ type: "text", text: "<task>버그를 고쳐 줘</task>" }]
				await task.maybeInitializeAgentsContext(userContent)
				return userContent
			}
			return { start, asked }
		}

		const skip = (prompt: any) => prompt.options[1]
		const initialize = (prompt: any) => prompt.options[0]

		it("영어 설정에서는 영어로 묻는다", async () => {
			const { start, asked } = createTask(createWorkspaceState(), "English", skip)
			await start()
			expect(asked).to.have.length(1)
			expect(asked[0].question).to.not.match(KOREAN)
			expect(asked[0].options.join(" ")).to.not.match(KOREAN)
			expect(asked[0].type).to.equal("agents_init")
		})

		it("건너뛰기를 고른 뒤 같은 워크스페이스의 새 태스크에서는 다시 묻지 않는다", async () => {
			const workspaceState = createWorkspaceState()
			const first = createTask(workspaceState, "Korean - 한국어", skip)
			const userContent = await first.start()
			expect(first.asked).to.have.length(1)
			expect(userContent[0].text, "건너뛰면 원래 작업을 그대로 진행한다").to.include("버그를 고쳐 줘")

			const second = createTask(workspaceState, "Korean - 한국어", skip)
			await second.start()
			expect(second.asked, "두 번째 태스크").to.have.length(0)
		})

		it("다른 워크스페이스에서는 묻는다", async () => {
			const first = createTask(createWorkspaceState(), "English", skip)
			await first.start()
			const other = createTask(createWorkspaceState(), "English", skip)
			await other.start()
			expect(other.asked).to.have.length(1)
		})

		it("초기화를 고르면 표준 구조를 만들고 작업을 초기화 절차로 바꾼다", async () => {
			const { start, asked } = createTask(createWorkspaceState(), "English", initialize)
			const userContent = await start()
			expect(asked).to.have.length(1)
			expect(userContent).to.have.length(1)
			expect(userContent[0].text).to.include("AGENTS initialization")
		})

		it("표준 구조가 이미 있으면 묻지 않는다", async () => {
			const first = createTask(createWorkspaceState(), "English", initialize)
			await first.start() // 표준 구조가 만들어진다

			const next = createTask(createWorkspaceState(), "English", skip)
			await next.start()
			expect(next.asked).to.have.length(0)
		})
	})
})
