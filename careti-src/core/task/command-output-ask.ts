// 실행 중인 명령의 출력과 함께 띄우는 "실행 중 진행" 질문(command_output)을 관리한다.
//
// 배경: Cline 원본은 출력 조각마다 새 질문을 띄우고 앞선 질문은 무시되게 둔다.
//       Careti는 질문을 한 번에 하나만 처리한다(F00의 ask 직렬화). 그래서 원본 방식 그대로면
//       두 번째 조각부터는 줄을 서서 화면에 나오지 않고, 명령이 끝나도 첫 질문이 응답을 기다리며
//       잠금을 쥐고 있어 그 뒤의 모든 질문이 시작되지 못한다(사용자 메시지가 씹히는 증상).
// 규칙: 질문은 한 번에 하나만 둔다. 대기 중에 나온 출력은 그 질문에 덧붙인다.
//       명령이 끝나면 질문을 반드시 풀고, 화면에는 일반 출력으로 남긴다.

import { findLastIndex } from "@shared/array"
import type { ClineMessage } from "@shared/ExtensionMessage"
import type { ClineAskResponse } from "@shared/WebviewMessage"
import pWaitFor from "p-wait-for"

export interface CommandOutputAskResult {
	response: ClineAskResponse
	text?: string
	images?: string[]
	files?: string[]
}

/** Task에서 이 모듈이 쓰는 부분 */
export interface CommandOutputAskHost {
	/** command_output 질문을 띄우고 응답을 기다린다 */
	ask(text: string): Promise<CommandOutputAskResult>
	/** command_output 출력을 질문 없이 화면에 올린다 */
	say(text: string): Promise<unknown>
	/** 지금 대기 중인 질문에 "실행 중 진행"으로 응답한다 */
	respondProceed(): Promise<void>
	/** 가장 최근에 시작한 질문의 ts */
	getLastAskTs(): number | undefined
	getMessages(): ClineMessage[]
	updateMessage(index: number, updates: Partial<ClineMessage>): Promise<void>
	postStateToWebview(): Promise<void>
}

const POLL_INTERVAL_MS = 20
/** 질문을 푸는 데 이 시간을 넘기면 포기하고 오류로 알린다 */
const RELEASE_TIMEOUT_MS = 5_000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class CommandOutputAsk {
	private waiting = false
	private startedAt = 0
	private appendQueue: Promise<void> = Promise.resolve()

	constructor(private readonly host: CommandOutputAskHost) {}

	/** 질문을 띄웠고 아직 응답이 오지 않았다 */
	get isWaiting(): boolean {
		return this.waiting
	}

	/** 출력 조각과 함께 질문을 띄우고 응답을 기다린다. 대기 중에 다시 부르면 안 된다(append를 쓴다). */
	async ask(chunk: string): Promise<CommandOutputAskResult> {
		if (this.waiting) {
			throw new Error("command_output ask is already waiting")
		}
		this.waiting = true
		this.startedAt = Date.now()
		try {
			return await this.host.ask(chunk)
		} finally {
			this.waiting = false
		}
	}

	/** 대기 중인 질문에 출력을 덧붙인다. 그 사이 질문이 끝났으면 일반 출력으로 올린다. */
	append(chunk: string): Promise<void> {
		// 여러 조각이 겹쳐도 순서대로 하나씩 붙인다
		this.appendQueue = this.appendQueue.then(() => this.appendNow(chunk)).catch(() => undefined)
		return this.appendQueue
	}

	/**
	 * 명령이 끝났을 때 부른다. 대기 중인 질문을 "실행 중 진행" 응답으로 풀고 일반 출력으로 바꾼다.
	 * 질문이 메시지로 등록되기 전에 명령이 끝난 경우에도 등록을 기다렸다가 푼다.
	 */
	async release(): Promise<void> {
		const deadline = Date.now() + RELEASE_TIMEOUT_MS
		let releasedAskTs: number | undefined

		while (this.waiting && Date.now() < deadline) {
			const index = this.findWaitingMessageIndex()
			if (index !== -1) {
				releasedAskTs = this.host.getMessages()[index].ts
				await this.host.respondProceed()
			}
			await sleep(POLL_INTERVAL_MS)
		}

		if (this.waiting) {
			throw new Error(`command_output ask was not released within ${RELEASE_TIMEOUT_MS}ms`)
		}
		if (releasedAskTs === undefined) {
			return // 사용자가 먼저 응답했거나 질문이 다른 이유로 끝났다
		}

		const index = findLastIndex(
			this.host.getMessages(),
			(message) => message.type === "ask" && message.ask === "command_output" && message.ts === releasedAskTs,
		)
		if (index !== -1) {
			await this.host.updateMessage(index, { type: "say", say: "command_output", ask: undefined })
			await this.host.postStateToWebview()
		}
	}

	private async appendNow(chunk: string): Promise<void> {
		// 질문이 메시지로 등록될 때까지 잠깐 기다린다 (등록 전에 다음 출력이 먼저 올 수 있다)
		await pWaitFor(() => !this.waiting || this.findWaitingMessageIndex() !== -1, { interval: POLL_INTERVAL_MS })

		const index = this.waiting ? this.findWaitingMessageIndex() : -1
		if (index === -1) {
			await this.host.say(chunk)
			return
		}

		const shown = this.host.getMessages()[index].text
		await this.host.updateMessage(index, { text: shown ? `${shown}\n${chunk}` : chunk })
		await this.host.postStateToWebview()
	}

	/** 이 인스턴스가 띄워 지금 응답을 기다리는 질문 메시지의 위치. 없으면 -1 */
	private findWaitingMessageIndex(): number {
		const lastAskTs = this.host.getLastAskTs()
		if (lastAskTs === undefined || lastAskTs < this.startedAt) {
			return -1
		}
		return findLastIndex(
			this.host.getMessages(),
			(message) =>
				message.type === "ask" && message.ask === "command_output" && message.ts === lastAskTs && !message.askResolved,
		)
	}
}
