// 출력이 한동안 끊긴 명령이 끝난 것인지, 조용히 돌고 있는 것인지 가린다.
//
// 배경: VS Code 셸 통합은 명령이 끝나면 출력 스트림을 닫는다. 그런데 일부 Linux 환경에서는 명령이 끝나도
//       스트림이 닫히지 않아 명령 실행이 끝없이 대기했다. F00은 이를 막으려고 출력이 5초 동안 없으면
//       끝난 것으로 처리했는데, 그 결과 조용히 오래 도는 명령(타입체크, 설치, 빌드)까지 끝난 것으로 보고됐다.
// 규칙: 출력이 끊기면 "명령이 띄운 프로세스가 셸 아래에 아직 있는가"를 본다.
//       - 있으면 계속 기다린다.
//       - 없으면 끝난 것으로 본다 (종료 신호만 오지 않은 경우. F00의 원래 목적).
//       - Windows는 프로세스를 조회하지 않고 종료 신호를 믿고 기다린다. PowerShell 명령은 셸 안에서
//         실행되는 것이 많아 자식 프로세스 유무로는 가릴 수 없고, 종료 신호가 정상 동작하기 때문이다.

import { execFile } from "node:child_process"
import * as fs from "node:fs/promises"
import * as path from "node:path"

export type ChildProcessLister = (parentPid: number) => Promise<number[] | undefined>

export interface ListChildProcessOptions {
	platform?: NodeJS.Platform
	/** Linux의 /proc 위치 (테스트용) */
	procRoot?: string
	/** `ps`로 "pid ppid 상태" 목록을 얻는 방법 (테스트용) */
	runPs?: () => Promise<string>
}

const PS_TIMEOUT_MS = 2_000
const ZOMBIE_STATE = "Z"

/**
 * 부모 프로세스 바로 아래의 자식 프로세스 PID 목록 (이미 끝난 좀비 프로세스 제외).
 * 이 환경에서 알 수 없으면 undefined를 돌려준다. 예외를 던지지 않는다.
 */
export async function listChildProcessIds(
	parentPid: number,
	options: ListChildProcessOptions = {},
): Promise<number[] | undefined> {
	const platform = options.platform ?? process.platform
	try {
		if (platform === "win32") {
			return undefined
		}
		if (platform === "linux") {
			return await listChildrenFromProc(parentPid, options.procRoot ?? "/proc")
		}
		return parsePsOutput(await (options.runPs ?? runPs)(), parentPid)
	} catch {
		return undefined
	}
}

async function listChildrenFromProc(parentPid: number, procRoot: string): Promise<number[]> {
	const entries = await fs.readdir(procRoot)
	const pids = entries.filter((entry) => /^\d+$/.test(entry))
	const children = await Promise.all(
		pids.map(async (pid) => {
			try {
				const stat = await fs.readFile(path.join(procRoot, pid, "stat"), "utf8")
				// 형식: "pid (이름) 상태 ppid ...". 이름에는 공백과 괄호가 들어갈 수 있으므로 마지막 ")" 뒤부터 읽는다
				const [state, ppid] = stat
					.slice(stat.lastIndexOf(")") + 1)
					.trim()
					.split(/\s+/)
				return Number(ppid) === parentPid && state !== ZOMBIE_STATE ? Number(pid) : undefined
			} catch {
				return undefined // 읽는 사이에 끝난 프로세스
			}
		}),
	)
	return children.filter((pid): pid is number => pid !== undefined)
}

function runPs(): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile("ps", ["-axo", "pid=,ppid=,state="], { timeout: PS_TIMEOUT_MS }, (error, stdout) =>
			error ? reject(error) : resolve(stdout),
		)
	})
}

function parsePsOutput(output: string, parentPid: number): number[] {
	const children: number[] = []
	for (const line of output.split("\n")) {
		const [pid, ppid, state] = line.trim().split(/\s+/)
		if (Number(ppid) === parentPid && !state?.startsWith(ZOMBIE_STATE)) {
			children.push(Number(pid))
		}
	}
	return children
}

export interface QuietCommandWatcher {
	/** 출력이 한동안 없을 때 부른다. 명령이 아직 돌고 있다고 보면 true */
	shouldKeepWaiting(): Promise<boolean>
}

export interface QuietCommandWatcherOptions {
	platform?: NodeJS.Platform
	listChildren?: ChildProcessLister
}

/**
 * 명령을 실행하기 직전에 만든다. 그 시점에 셸 아래에 이미 있던 프로세스(이전 명령이 남긴 백그라운드 작업)는
 * 이후 판정에서 세지 않는다. 예외를 던지지 않는다.
 */
export async function createQuietCommandWatcher(
	getShellPid: () => PromiseLike<number | undefined> | number | undefined,
	options: QuietCommandWatcherOptions = {},
): Promise<QuietCommandWatcher> {
	const platform = options.platform ?? process.platform
	if (platform === "win32") {
		return { shouldKeepWaiting: async () => true }
	}

	const listChildren = options.listChildren ?? ((parentPid: number) => listChildProcessIds(parentPid, { platform }))
	let shellPid: number | undefined
	let existingBefore = new Set<number>()
	try {
		shellPid = await getShellPid()
		if (shellPid !== undefined) {
			existingBefore = new Set((await listChildren(shellPid)) ?? [])
		}
	} catch {
		shellPid = undefined
	}

	return {
		shouldKeepWaiting: async () => {
			if (shellPid === undefined) {
				return false
			}
			try {
				const children = await listChildren(shellPid)
				return children?.some((pid) => !existingBefore.has(pid)) ?? false
			} catch {
				return false
			}
		},
	}
}

export interface ReadUntilCommandEndsOptions {
	/** 출력이 이만큼 없으면 명령이 끝났는지 확인한다 */
	idleTimeoutMs: number
	/** true면 계속 기다린다. false이거나 실패하면 끝난 것으로 본다 */
	shouldKeepWaiting: () => Promise<boolean>
	/** 스트림이 닫히지 않았는데 끝난 것으로 판정했을 때 알린다 */
	onEndedWithoutSignal?: (idleMs: number) => void
}

const IDLE = Symbol("idle")

/**
 * 명령의 출력 스트림을 끝까지 읽는다. 스트림이 닫히면 끝나고, 출력이 끊기면 shouldKeepWaiting으로
 * 계속 기다릴지 정한다. 기다리는 동안 받은 조각은 버리지 않는다.
 */
export async function* readUntilCommandEnds(
	stream: AsyncIterable<string>,
	options: ReadUntilCommandEndsOptions,
): AsyncGenerator<string> {
	const iterator = stream[Symbol.asyncIterator]()
	// 기다리던 next()는 출력이 끊긴 뒤에도 그대로 쓴다. 새로 부르면 앞선 호출이 받은 조각이 버려진다.
	let pendingNext = iterator.next()
	let lastOutputAt = Date.now()

	while (true) {
		let result = await nextOrIdle(pendingNext, options.idleTimeoutMs)

		if (result === IDLE) {
			if (await options.shouldKeepWaiting().catch(() => false)) {
				continue
			}
			// 판정하는 사이에 도착한 조각이 있으면 그것부터 처리한다
			result = await Promise.race([pendingNext, Promise.resolve(IDLE)] as const)
			if (result === IDLE) {
				pendingNext.catch(() => undefined) // 더는 기다리지 않는다
				try {
					options.onEndedWithoutSignal?.(Date.now() - lastOutputAt)
				} catch {
					// 알림 실패가 명령 처리를 막으면 안 된다
				}
				return
			}
		}

		if (result.done) {
			return
		}
		lastOutputAt = Date.now()
		if (result.value !== undefined) {
			yield result.value
		}
		pendingNext = iterator.next()
	}
}

async function nextOrIdle(
	pendingNext: Promise<IteratorResult<string>>,
	idleTimeoutMs: number,
): Promise<IteratorResult<string> | typeof IDLE> {
	let timer: NodeJS.Timeout | undefined
	const idle = new Promise<typeof IDLE>((resolve) => {
		timer = setTimeout(() => resolve(IDLE), idleTimeoutMs)
	})
	try {
		return await Promise.race([pendingNext, idle])
	} finally {
		clearTimeout(timer)
	}
}
