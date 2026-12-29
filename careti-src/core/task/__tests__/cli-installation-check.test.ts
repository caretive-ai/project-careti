// 회귀 테스트: CLI 설치 여부 확인이 프로세스를 반복해서 실행하지 않는다 (이슈 #28, 높은 CPU 사용).
// 배경: 웰컴 화면의 배너와 설정 화면이 1.5초마다 설치 여부를 묻고, 그때마다 `careti version`과
//       `cline version`을 셸로 실행했다. CLI를 설치하지 않은 사용자(대부분)는 화면이 떠 있는 동안
//       초당 한 번꼴로 프로세스가 실행됐다.
// 요구: CLI가 없으면 프로세스를 실행하지 않고 안다. 있으면 한 번만 확인하고 결과를 기억한다.

import { CliInstallationChecker, type CliInstallationProbe } from "@careti/core/task/cli-installation-check"
import { expect } from "chai"
import { describe, it } from "mocha"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** 설치 상태를 흉내 내고, 무엇을 몇 번 확인했는지 센다 */
function createProbe(options: { onPath?: string[]; working?: string[]; confirmDelayMs?: number } = {}) {
	const state = {
		onPath: new Set(options.onPath ?? []),
		working: new Set(options.working ?? options.onPath ?? []),
		now: 1_000_000,
		lookups: 0,
		confirms: [] as string[],
	}
	const probe: CliInstallationProbe = {
		findBinaries: async (names) => {
			state.lookups++
			return names.filter((name) => state.onPath.has(name))
		},
		confirm: async (name) => {
			state.confirms.push(name)
			if (options.confirmDelayMs) {
				await sleep(options.confirmDelayMs)
			}
			return state.working.has(name)
		},
		now: () => state.now,
	}
	return { probe, state }
}

describe("CLI 설치 여부 확인", () => {
	it("CLI가 없으면 프로세스를 실행하지 않고 미설치로 답한다", async () => {
		const { probe, state } = createProbe()
		const checker = new CliInstallationChecker(probe)

		expect(await checker.isInstalled("careti")).to.equal(false)
		expect(state.confirms, "실행 확인(프로세스 실행)").to.deep.equal([])
	})

	it("1.5초마다 1분 동안 물어도 프로세스는 한 번도 실행하지 않고, 폴더 탐색도 드물게 한다", async () => {
		const { probe, state } = createProbe()
		const checker = new CliInstallationChecker(probe)

		for (let i = 0; i < 40; i++) {
			await checker.isInstalled("careti")
			state.now += 1_500
		}

		expect(state.confirms).to.deep.equal([])
		expect(state.lookups).to.be.at.most(15) // 40번 중 일부만 실제로 탐색한다
	})

	it("CLI가 있으면 한 번만 실행해 확인하고 결과를 기억한다", async () => {
		const { probe, state } = createProbe({ onPath: ["careti"] })
		const checker = new CliInstallationChecker(probe)

		for (let i = 0; i < 40; i++) {
			expect(await checker.isInstalled("careti")).to.equal(true)
			state.now += 1_500
		}

		expect(state.confirms).to.deep.equal(["careti"])
	})

	it("동시에 여러 번 물어도 확인은 한 번이다", async () => {
		const { probe, state } = createProbe({ onPath: ["careti"], confirmDelayMs: 30 })
		const checker = new CliInstallationChecker(probe)

		const results = await Promise.all(Array.from({ length: 6 }, () => checker.isInstalled("careti")))

		expect(results).to.deep.equal([true, true, true, true, true, true])
		expect(state.confirms).to.deep.equal(["careti"])
		expect(state.lookups).to.equal(1)
	})

	it("Careti 모드는 careti를 먼저 보고, 없으면 cline을 본다", async () => {
		const both = createProbe({ onPath: ["careti", "cline"] })
		expect(await new CliInstallationChecker(both.probe).isInstalled("careti")).to.equal(true)
		expect(both.state.confirms).to.deep.equal(["careti"])

		const clineOnly = createProbe({ onPath: ["cline"] })
		expect(await new CliInstallationChecker(clineOnly.probe).isInstalled("careti")).to.equal(true)
		expect(clineOnly.state.confirms).to.deep.equal(["cline"])
	})

	it("Cline 모드는 cline을 먼저 본다", async () => {
		const both = createProbe({ onPath: ["careti", "cline"] })
		expect(await new CliInstallationChecker(both.probe).isInstalled("cline")).to.equal(true)
		expect(both.state.confirms).to.deep.equal(["cline"])
	})

	it("모드마다 결과를 따로 기억한다", async () => {
		const { probe } = createProbe({ onPath: ["careti"] })
		const checker = new CliInstallationChecker(probe)
		expect(await checker.isInstalled("careti")).to.equal(true)
		expect(await checker.isInstalled("cline")).to.equal(true) // cline이 없어도 careti로 대신한다
	})

	it("설치하면 잠시 뒤의 확인에서 설치됨으로 바뀐다", async () => {
		const { probe, state } = createProbe()
		const checker = new CliInstallationChecker(probe)
		expect(await checker.isInstalled("careti")).to.equal(false)

		state.onPath.add("careti")
		state.working.add("careti")
		state.now += 10_000
		expect(await checker.isInstalled("careti")).to.equal(true)
	})

	it("기억한 결과를 버리면 바로 다시 확인한다", async () => {
		const { probe, state } = createProbe()
		const checker = new CliInstallationChecker(probe)
		expect(await checker.isInstalled("careti")).to.equal(false)

		state.onPath.add("careti")
		state.working.add("careti")
		checker.forget()
		expect(await checker.isInstalled("careti")).to.equal(true)
	})

	it("파일은 있지만 실행이 안 되면 미설치로 답하고, 한동안은 다시 실행하지 않는다", async () => {
		const { probe, state } = createProbe({ onPath: ["careti"], working: [] })
		const checker = new CliInstallationChecker(probe)

		for (let i = 0; i < 10; i++) {
			expect(await checker.isInstalled("careti")).to.equal(false)
			state.now += 1_500
		}
		expect(state.confirms.length).to.be.at.most(2)
	})

	it("탐색이 실패하면 예전 방식(실행해서 확인)으로 넘어간다", async () => {
		const { probe, state } = createProbe({ working: ["careti"] })
		probe.findBinaries = async () => {
			throw new Error("PATH unreadable")
		}
		const checker = new CliInstallationChecker(probe)
		expect(await checker.isInstalled("careti")).to.equal(true)
		expect(state.confirms).to.deep.equal(["careti"])
	})
})
