// 회귀 테스트: execute_command는 명령이 끝날 때까지 기다리고, 끝난 뒤에 다음 질문을 막지 않는다.
// 배경: 커밋 48995c510이 "메시지가 씹히는 문제"를 피하려고 execute_command에 autoContinueOnOutput을 넘겼다.
//       그 결과 첫 출력 직후 또는 1초 뒤에 "아직 실행 중"으로 돌아가 모델이 최종 출력을 받지 못했다.
//       원래 증상의 원인은 ask 직렬화(F00)와 command_output 질문의 조합이다.
//       명령이 끝나도 command_output 질문이 응답을 기다리며 ask 뮤텍스를 쥐고 있어 다음 질문이 시작되지 못했다.
// 요구: 명령이 끝나면 도구 결과에 "Command executed"와 최종 출력이 들어가고, 대기 중이던 질문은 풀린다.

import { EventEmitter } from "node:events"
import { Task } from "@core/task"
import { TaskState } from "@core/task/TaskState"
import { AttemptCompletionHandler } from "@core/task/tools/handlers/AttemptCompletionHandler"
import { ExecuteCommandToolHandler } from "@core/task/tools/handlers/ExecuteCommandToolHandler"
import { COMMAND_CANCEL_TOKEN } from "@shared/ExtensionMessage"
import { expect } from "chai"
import { after, before, describe, it } from "mocha"
import Mutex from "p-mutex"
import sinon from "sinon"
import { HostProvider } from "@/hosts/host-provider"
import { resetTelemetryService } from "@/services/telemetry"
import { TelemetryService } from "@/services/telemetry/TelemetryService"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** TerminalProcess 대역. 실제 구현처럼 "continue" 이벤트가 나오면 await가 풀린다. */
class FakeTerminalProcess extends EventEmitter implements PromiseLike<void> {
	private readonly settled: Promise<void>

	constructor() {
		super()
		this.settled = new Promise((resolve) => this.once("continue", () => resolve()))
	}

	// biome-ignore lint/suspicious/noThenProperty: TerminalProcess와 같은 thenable 모양이 필요하다
	then<A = void, B = never>(
		onFulfilled?: ((value: void) => A | PromiseLike<A>) | null,
		onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
	): Promise<A | B> {
		return this.settled.then(onFulfilled, onRejected)
	}

	catch<B = never>(onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null): Promise<void | B> {
		return this.settled.catch(onRejected)
	}

	/** 사용자가 "실행 중 진행"을 고른 경우. 실제 구현처럼 이후 출력은 더 전달하지 않는다. */
	continue() {
		this.removeAllListeners("line")
		this.emit("continue")
	}

	print(line: string) {
		this.emit("line", line)
	}

	finish() {
		this.emit("completed")
		this.emit("continue")
	}
}

class FakeMessageStateHandler {
	private messages: any[] = []
	/** 메시지 저장에 걸리는 시간 흉내 (실제 구현은 디스크에 저장한다) */
	constructor(private readonly addDelayMs = 0) {}
	getClineMessages() {
		return this.messages
	}
	async addToClineMessages(message: any) {
		if (this.addDelayMs > 0) {
			await sleep(this.addDelayMs)
		}
		this.messages.push(message)
	}
	async updateClineMessage(index: number, updates: any) {
		this.messages[index] = { ...this.messages[index], ...updates }
	}
}

function createTask(process: FakeTerminalProcess, options: { addDelayMs?: number } = {}) {
	const task = Object.create(Task.prototype) as any
	const messageStateHandler = new FakeMessageStateHandler(options.addDelayMs)
	task.taskState = new TaskState()
	task.messageStateHandler = messageStateHandler
	task.postStateToWebview = async () => {}
	task.askMutex = new Mutex()
	task.taskId = "command-wait-test"
	task.ulid = "command-wait-test-ulid"
	task.cwd = "/workspace"
	task.terminalExecutionMode = "vscodeTerminal"
	task.controller = {
		updateBackgroundCommandState() {},
		shouldShowBackgroundTerminalSuggestion: () => false,
	}
	task.terminalManager = {
		getOrCreateTerminal: async () => ({ terminal: { show() {} } }),
		runCommand: () => process,
		processOutput: (lines: string[]) => lines.join("\n"),
	}
	task.say = async (type: string, text?: string) => {
		await messageStateHandler.addToClineMessages({ ts: Date.now(), type: "say", say: type, text })
		return undefined
	}
	return task as Task
}

const messagesOf = (task: Task): any[] => (task as any).messageStateHandler.getClineMessages()

/** 웹뷰가 "응답을 기다리는 질문"으로 보는 메시지 (useChatState의 pendingAsk와 같은 조건) */
const pendingAsks = (task: Task) => messagesOf(task).filter((message) => message.type === "ask" && !message.askResolved)

const shownCommandOutput = (task: Task) =>
	messagesOf(task)
		.filter((message) => message.ask === "command_output" || message.say === "command_output")
		.map((message) => message.text ?? "")
		.join("\n")

/** 다음 질문이 시작되고 사용자의 답을 받을 수 있는지 확인한다. 막혀 있으면 "blocked"를 돌려준다. */
async function askFollowupAndAnswer(task: Task, answer: string) {
	const nextAsk = task.ask("followup" as any, "다음 질문")
	await sleep(250)
	await task.handleWebviewAskResponse("messageResponse" as any, answer)
	return await Promise.race([nextAsk.then((result) => result.text), sleep(1_000).then(() => "blocked")])
}

describe("명령 실행 대기 (executeCommandTool)", function () {
	this.timeout(10_000)

	before(() => {
		if (HostProvider.isInitialized()) {
			HostProvider.reset()
		}
		HostProvider.initialize(
			() => ({}) as any,
			() => ({}) as any,
			{
				workspaceClient: {} as any,
				envClient: {} as any,
				windowClient: {} as any,
				diffClient: {} as any,
			},
			() => {},
			async () => "",
			async () => "",
			"",
			"",
		)
		// 텔레메트리 호출은 아무 일도 하지 않게 한다
		const noopTelemetry = new Proxy({}, { get: () => () => undefined })
		resetTelemetryService()
		sinon.stub(TelemetryService, "create").resolves(noopTelemetry as any)
	})

	after(() => {
		sinon.restore()
		resetTelemetryService()
	})

	describe("execute_command 도구", () => {
		function createConfig(task: Task) {
			return {
				cwd: "/workspace",
				ulid: "command-wait-test-ulid",
				yoloModeToggled: false,
				vscodeTerminalExecutionMode: "vscodeTerminal",
				isMultiRootEnabled: false,
				workspaceManager: undefined,
				taskState: (task as any).taskState,
				api: { getModel: () => ({ id: "test-model" }) },
				autoApprover: { shouldAutoApproveTool: () => [true, true] },
				autoApprovalSettings: { enableNotifications: false },
				services: {
					stateManager: {
						getApiConfiguration: () => ({ actModeApiProvider: "anthropic", planModeApiProvider: "anthropic" }),
						getGlobalSettingsKey: (key: string) => (key === "mode" ? "act" : false),
					},
					clineIgnoreController: { validateCommand: () => undefined },
				},
				callbacks: {
					say: (type: any, text?: string) => task.say(type, text),
					removeLastPartialMessageIfExistsWithType: async () => {},
					executeCommandTool: (command: string, timeoutSeconds: number | undefined, options?: any) =>
						task.executeCommandTool(command, timeoutSeconds, options),
				},
			} as any
		}

		const block = {
			type: "tool_use",
			name: "execute_command",
			params: { command: "npm test", requires_approval: "false" },
			partial: false,
		} as any

		it("3초 넘게 걸리는 명령의 결과에 최종 출력과 Command executed가 들어간다", async () => {
			const process = new FakeTerminalProcess()
			const task = createTask(process)
			const handler = new ExecuteCommandToolHandler({} as any)

			const pending = handler.execute(createConfig(task), block)
			await sleep(200)
			process.print("테스트 실행 중...")
			await sleep(2_900)
			process.print("12 passing")
			await sleep(100)
			process.finish()

			const result = String(await pending)
			expect(result).to.include("Command executed")
			expect(result).to.include("12 passing")
			expect(result).to.not.include("still running")
		})

		it("출력이 없는 명령도 끝날 때까지 기다린다", async () => {
			const process = new FakeTerminalProcess()
			const task = createTask(process)
			const handler = new ExecuteCommandToolHandler({} as any)

			const pending = handler.execute(createConfig(task), block)
			await sleep(1_500)
			process.finish()

			const result = String(await pending)
			expect(result).to.include("Command executed")
			expect(result).to.not.include("still running")
		})
	})

	describe("attempt_completion 도구의 명령", () => {
		it("명령이 끝날 때까지 기다리고, 끝나면 질문을 남기지 않는다", async () => {
			const process = new FakeTerminalProcess()
			const task = createTask(process)
			const messageState = (task as any).messageStateHandler
			const config = {
				ulid: "command-wait-test-ulid",
				taskState: (task as any).taskState,
				autoApprovalSettings: { enableNotifications: false },
				focusChainSettings: { enabled: false },
				messageState,
				services: { stateManager: { getGlobalSettingsKey: () => false } },
				callbacks: {
					say: (type: any, text?: string) => task.say(type, text),
					ask: async () => ({ response: "yesButtonClicked" }),
					saveCheckpoint: async () => {},
					doesLatestTaskCompletionHaveNewChanges: async () => false,
					executeCommandTool: (command: string, timeoutSeconds: number | undefined, options?: any) =>
						task.executeCommandTool(command, timeoutSeconds, options),
				},
			} as any
			const block = {
				type: "tool_use",
				name: "attempt_completion",
				params: { result: "작업을 마쳤습니다", command: "npm run build" },
				partial: false,
			} as any
			await messageState.addToClineMessages({ ts: Date.now(), type: "say", say: "text", text: "..." })

			let settled = false
			const pending = new AttemptCompletionHandler().execute(config, block).finally(() => {
				settled = true
			})
			await sleep(200)
			process.print("빌드 중...")
			await sleep(1_500)
			expect(settled, "명령이 끝나기 전에 돌아오면 안 된다").to.equal(false)
			expect(pendingAsks(task).map((message) => message.ask)).to.deep.equal(["command_output"])
			process.print("빌드 완료")
			await sleep(100)
			process.finish()
			await sleep(300)

			expect(shownCommandOutput(task)).to.include("빌드 완료")
			expect(pendingAsks(task), "끝난 명령의 질문이 남아 있으면 안 된다").to.have.length(0)
			// 이후 흐름(completion_result 질문 등)은 이 테스트의 범위 밖이다
			pending.catch(() => undefined)
		})
	})

	describe("명령이 끝난 뒤", () => {
		it("대기 중이던 command_output 질문이 풀려 다음 질문이 막히지 않는다", async () => {
			const process = new FakeTerminalProcess()
			const task = createTask(process)

			const pending = task.executeCommandTool("npm test", undefined)
			await sleep(50)
			process.print("12 passing")
			await sleep(300) // 출력이 화면에 올라가고 "실행 중 진행" 질문이 대기한다
			expect(pendingAsks(task).map((message) => message.ask)).to.deep.equal(["command_output"])
			process.finish()

			const [userRejected, result] = await pending
			expect(userRejected).to.equal(false)
			expect(String(result)).to.include("Command executed")
			expect(String(result)).to.include("12 passing")

			await sleep(300)
			expect(pendingAsks(task), "끝난 명령의 질문이 남아 있으면 안 된다").to.have.length(0)
			expect(await askFollowupAndAnswer(task, "이어서 해 줘")).to.equal("이어서 해 줘")
		})

		it("질문을 띄우는 도중에 명령이 끝나도 질문이 풀린다", async () => {
			const process = new FakeTerminalProcess()
			// 질문 메시지를 저장하는 데 150ms가 걸리는 상황: 출력 후 100ms에 질문을 띄우기 시작하고, 저장 중에 명령이 끝난다
			const task = createTask(process, { addDelayMs: 150 })

			const pending = task.executeCommandTool("git status", undefined)
			await sleep(50)
			process.print("nothing to commit")
			await sleep(170)
			process.finish()

			const [userRejected, result] = await pending
			expect(userRejected).to.equal(false)
			expect(String(result)).to.include("Command executed")
			expect(String(result)).to.include("nothing to commit")

			await sleep(600)
			expect(shownCommandOutput(task)).to.include("nothing to commit")
			expect(pendingAsks(task), "끝난 명령의 질문이 남아 있으면 안 된다").to.have.length(0)
			expect(await askFollowupAndAnswer(task, "커밋해 줘")).to.equal("커밋해 줘")
		})

		it("질문이 대기하는 동안 나온 출력도 화면에 올리고, 질문은 하나만 둔다", async () => {
			const process = new FakeTerminalProcess()
			const task = createTask(process)

			const pending = task.executeCommandTool("npm test", undefined)
			await sleep(50)
			process.print("첫 번째 줄")
			await sleep(300)
			process.print("두 번째 줄")
			await sleep(300)
			process.print("세 번째 줄")
			await sleep(300)

			expect(pendingAsks(task).map((message) => message.ask)).to.deep.equal(["command_output"])
			expect(shownCommandOutput(task)).to.include("두 번째 줄")
			expect(shownCommandOutput(task)).to.include("세 번째 줄")

			process.finish()
			const [, result] = await pending
			expect(String(result)).to.include("Command executed")
			expect(String(result)).to.include("세 번째 줄")

			await sleep(300)
			expect(pendingAsks(task)).to.have.length(0)
			expect(await askFollowupAndAnswer(task, "다음 작업")).to.equal("다음 작업")
		})
	})

	describe("제한 시간이 있는 명령", () => {
		it("시간이 다 돼 돌아갈 때도 대기 중이던 질문을 풀어 다음 질문이 막히지 않는다", async () => {
			const process = new FakeTerminalProcess()
			const task = createTask(process)

			const pending = task.executeCommandTool("npm run dev", 1)
			await sleep(50)
			process.print("서버 시작")

			const [userRejected, result] = await pending
			expect(userRejected).to.equal(false)
			expect(String(result)).to.include("timed out after 1 seconds")
			expect(String(result)).to.include("서버 시작")

			await sleep(300)
			expect(pendingAsks(task)).to.have.length(0)
			expect(await askFollowupAndAnswer(task, "계속")).to.equal("계속")
		})
	})

	describe("실행 중 사용자 선택", () => {
		it("실행 중 진행을 고르면 아직 실행 중이라고 알리고 돌아온다", async () => {
			const process = new FakeTerminalProcess()
			const task = createTask(process)

			const pending = task.executeCommandTool("npm run dev", undefined)
			await sleep(50)
			process.print("서버 시작")
			await sleep(300)
			await task.handleWebviewAskResponse("yesButtonClicked" as any)

			const [userRejected, result] = await pending
			expect(userRejected).to.equal(false)
			expect(String(result)).to.include("still running")
			expect(String(result)).to.include("서버 시작")

			await sleep(300)
			expect(pendingAsks(task)).to.have.length(0)
			expect(await askFollowupAndAnswer(task, "계속")).to.equal("계속")
		})

		it("실행 중 취소를 고르면 취소로 돌아온다", async () => {
			const process = new FakeTerminalProcess()
			const task = createTask(process)

			const pending = task.executeCommandTool("npm run dev", undefined)
			await sleep(50)
			process.print("서버 시작")
			await sleep(300)
			await task.handleWebviewAskResponse("noButtonClicked" as any, COMMAND_CANCEL_TOKEN)

			const [userRejected, result] = await pending
			expect(userRejected).to.equal(true)
			expect(String(result)).to.include("Command cancelled")
		})
	})
})
