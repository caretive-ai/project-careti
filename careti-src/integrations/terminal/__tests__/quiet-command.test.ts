// 회귀 테스트: 출력이 한동안 없다는 이유만으로 실행 중인 명령을 끝난 것으로 판정하지 않는다.
// 배경: F00은 Linux에서 셸 통합 스트림이 닫히지 않아 명령이 끝나지 않는 문제를 막으려고,
//       출력이 5초 동안 없으면 명령이 끝난 것으로 처리했다. 그래서 조용히 오래 도는 명령(타입체크, 설치, 빌드)이
//       실행 중인데도 "Command executed"로 보고되고 이후 출력이 버려졌다.
// 요구: 출력이 끊겼을 때 명령 프로세스가 아직 돌고 있으면 계속 기다린다.
//       프로세스가 이미 끝났는데 종료 신호만 오지 않은 경우에는 지금처럼 끝난 것으로 본다.

import { spawn } from "node:child_process"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import { expect } from "chai"
import { afterEach, beforeEach, describe, it } from "mocha"
import { createQuietCommandWatcher, listChildProcessIds, readUntilCommandEnds } from "../quiet-command"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** 테스트가 원하는 시점에 조각을 내보내거나 끝낼 수 있는 출력 스트림 */
class ControlledStream implements AsyncIterable<string> {
	private queue: IteratorResult<string>[] = []
	private waiting: ((result: IteratorResult<string>) => void) | undefined
	/** next()가 불린 횟수. 같은 조각을 두 번 기다리면 조각이 유실된다 */
	nextCalls = 0

	push(chunk: string) {
		this.deliver({ done: false, value: chunk })
	}

	end() {
		this.deliver({ done: true, value: undefined })
	}

	private deliver(result: IteratorResult<string>) {
		if (this.waiting) {
			const resolve = this.waiting
			this.waiting = undefined
			resolve(result)
		} else {
			this.queue.push(result)
		}
	}

	[Symbol.asyncIterator](): AsyncIterator<string> {
		return {
			next: () => {
				this.nextCalls++
				const queued = this.queue.shift()
				if (queued) {
					return Promise.resolve(queued)
				}
				return new Promise((resolve) => {
					this.waiting = resolve
				})
			},
		}
	}
}

async function collect(chunks: AsyncIterable<string>, into: string[]) {
	for await (const chunk of chunks) {
		into.push(chunk)
	}
}

describe("출력이 끊긴 명령의 종료 판정", () => {
	describe("readUntilCommandEnds", () => {
		const IDLE_MS = 100

		it("스트림이 닫히면 끝난다", async () => {
			const stream = new ControlledStream()
			const received: string[] = []
			const reading = collect(
				readUntilCommandEnds(stream, { idleTimeoutMs: IDLE_MS, shouldKeepWaiting: async () => true }),
				received,
			)
			stream.push("a")
			stream.push("b")
			stream.end()
			await reading
			expect(received).to.deep.equal(["a", "b"])
		})

		it("출력이 끊겨도 명령이 돌고 있으면 계속 기다려 뒤늦은 출력을 받는다", async () => {
			const stream = new ControlledStream()
			const received: string[] = []
			let idleChecks = 0
			const reading = collect(
				readUntilCommandEnds(stream, {
					idleTimeoutMs: IDLE_MS,
					shouldKeepWaiting: async () => {
						idleChecks++
						return true
					},
				}),
				received,
			)
			stream.push("시작")
			await sleep(IDLE_MS * 3.5) // 출력 없는 구간이 판정 시간의 몇 배
			stream.push("12 passing")
			stream.end()
			await reading

			expect(received).to.deep.equal(["시작", "12 passing"])
			expect(idleChecks).to.be.greaterThan(1)
			// 기다리는 동안 next()를 새로 부르면 앞서 기다리던 조각이 버려진다
			expect(stream.nextCalls).to.equal(3)
		})

		it("출력이 끊겼고 명령도 끝났으면 스트림이 닫히지 않아도 끝난다", async () => {
			const stream = new ControlledStream()
			const received: string[] = []
			const startedAt = Date.now()
			const reading = collect(
				readUntilCommandEnds(stream, { idleTimeoutMs: IDLE_MS, shouldKeepWaiting: async () => false }),
				received,
			)
			stream.push("done")
			await reading // 스트림은 끝내 닫히지 않는다 (F00이 막으려던 상황)

			expect(received).to.deep.equal(["done"])
			expect(Date.now() - startedAt).to.be.at.least(IDLE_MS - 10)
		})

		it("판정에 실패하면 끝난 것으로 본다 (멈춤 방지)", async () => {
			const stream = new ControlledStream()
			const received: string[] = []
			const reading = collect(
				readUntilCommandEnds(stream, {
					idleTimeoutMs: IDLE_MS,
					shouldKeepWaiting: async () => {
						throw new Error("probe failed")
					},
				}),
				received,
			)
			stream.push("done")
			await reading
			expect(received).to.deep.equal(["done"])
		})

		it("판정하는 사이에 도착한 출력은 버리지 않는다", async () => {
			const stream = new ControlledStream()
			const received: string[] = []
			const reading = collect(
				readUntilCommandEnds(stream, {
					idleTimeoutMs: IDLE_MS,
					shouldKeepWaiting: async () => {
						stream.push("판정 중 도착")
						stream.end()
						await sleep(20)
						return false
					},
				}),
				received,
			)
			await reading
			expect(received).to.deep.equal(["판정 중 도착"])
		})
	})

	describe("createQuietCommandWatcher", () => {
		it("Windows에서는 종료 신호를 믿고 계속 기다린다 (프로세스를 조회하지 않는다)", async () => {
			let lookups = 0
			const watcher = await createQuietCommandWatcher(() => 100, {
				platform: "win32",
				listChildren: async () => {
					lookups++
					return []
				},
			})
			expect(await watcher.shouldKeepWaiting()).to.equal(true)
			expect(lookups).to.equal(0)
		})

		it("명령이 띄운 프로세스가 살아 있으면 계속 기다린다", async () => {
			let children: number[] = []
			const watcher = await createQuietCommandWatcher(() => 100, { platform: "linux", listChildren: async () => children })
			children = [4242] // 명령 실행 후 셸 아래에 프로세스가 생겼다
			expect(await watcher.shouldKeepWaiting()).to.equal(true)
		})

		it("명령이 띄운 프로세스가 없으면 끝난 것으로 본다", async () => {
			const watcher = await createQuietCommandWatcher(() => 100, { platform: "linux", listChildren: async () => [] })
			expect(await watcher.shouldKeepWaiting()).to.equal(false)
		})

		it("명령 전부터 터미널에 떠 있던 백그라운드 프로세스는 세지 않는다", async () => {
			let children = [777] // 이전 명령이 남긴 백그라운드 작업
			const watcher = await createQuietCommandWatcher(() => 100, { platform: "darwin", listChildren: async () => children })
			expect(await watcher.shouldKeepWaiting()).to.equal(false)
			children = [777, 4242]
			expect(await watcher.shouldKeepWaiting()).to.equal(true)
		})

		it("프로세스를 조회할 수 없으면 끝난 것으로 본다 (기존 F00 동작)", async () => {
			const noPid = await createQuietCommandWatcher(() => undefined, { platform: "linux", listChildren: async () => [1] })
			expect(await noPid.shouldKeepWaiting()).to.equal(false)

			const unknown = await createQuietCommandWatcher(() => 100, { platform: "linux", listChildren: async () => undefined })
			expect(await unknown.shouldKeepWaiting()).to.equal(false)

			const throwing = await createQuietCommandWatcher(
				() => {
					throw new Error("no pid")
				},
				{ platform: "linux", listChildren: async () => [1] },
			)
			expect(await throwing.shouldKeepWaiting()).to.equal(false)
		})
	})

	describe("listChildProcessIds", () => {
		let procRoot: string

		beforeEach(async () => {
			procRoot = await fs.mkdtemp(path.join(os.tmpdir(), "careti-proc-"))
		})

		afterEach(async () => {
			await fs.rm(procRoot, { recursive: true, force: true })
		})

		async function writeStat(pid: number, comm: string, state: string, ppid: number) {
			await fs.mkdir(path.join(procRoot, String(pid)), { recursive: true })
			await fs.writeFile(
				path.join(procRoot, String(pid), "stat"),
				`${pid} (${comm}) ${state} ${ppid} ${pid} ${pid} 0 -1 4194304\n`,
			)
		}

		it("Linux: /proc에서 부모가 같은 프로세스를 찾는다 (좀비 제외, 이름에 공백·괄호 허용)", async () => {
			await writeStat(100, "bash", "S", 1)
			await writeStat(200, "node", "S", 100)
			await writeStat(201, "tmux: server (1)", "R", 100)
			await writeStat(202, "sleep", "Z", 100) // 끝났지만 아직 거둬지지 않은 프로세스
			await writeStat(300, "node", "S", 200) // 손자
			await fs.mkdir(path.join(procRoot, "self"))
			await fs.writeFile(path.join(procRoot, "uptime"), "1 1\n")

			const children = await listChildProcessIds(100, { platform: "linux", procRoot })
			expect(children?.sort()).to.deep.equal([200, 201])
		})

		it("Linux: /proc을 읽을 수 없으면 알 수 없음으로 답한다", async () => {
			const children = await listChildProcessIds(100, { platform: "linux", procRoot: path.join(procRoot, "missing") })
			expect(children).to.equal(undefined)
		})

		it("macOS: ps 출력에서 부모가 같은 프로세스를 찾는다 (좀비 제외)", async () => {
			const psOutput = ["    1     0 Ss", "  100     1 S", "  200   100 S+", "  201   100 Z", "  300   200 R"].join("\n")
			const children = await listChildProcessIds(100, { platform: "darwin", runPs: async () => psOutput })
			expect(children).to.deep.equal([200])
		})

		it("macOS: ps를 실행할 수 없으면 알 수 없음으로 답한다", async () => {
			const children = await listChildProcessIds(100, {
				platform: "darwin",
				runPs: async () => {
					throw new Error("ps not found")
				},
			})
			expect(children).to.equal(undefined)
		})

		it("Windows: 조회하지 않는다", async () => {
			expect(await listChildProcessIds(100, { platform: "win32" })).to.equal(undefined)
		})

		it("실제 환경: 이 테스트 프로세스가 띄운 자식 프로세스를 찾는다", async function () {
			if (process.platform === "win32") {
				this.skip() // Windows에서는 조회하지 않는다
			}
			const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { stdio: "ignore" })
			try {
				await sleep(200)
				const children = await listChildProcessIds(process.pid)
				expect(children).to.include(child.pid)
			} finally {
				child.kill()
			}
		})
	})
})
