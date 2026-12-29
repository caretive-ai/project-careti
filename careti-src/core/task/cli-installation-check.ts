// CLI(careti, cline) 설치 여부를 프로세스를 반복 실행하지 않고 확인한다.
//
// 배경: 웰컴 화면의 배너와 설정 화면이 1.5초마다 설치 여부를 묻고, 그때마다 원본 구현은
//       `careti version`과 `cline version`을 셸로 실행했다. CLI가 없는 사용자는 화면이 떠 있는 동안
//       초당 한 번꼴로 프로세스가 실행됐다(이슈 #28).
// 규칙: 먼저 실행 파일이 있는지를 파일 시스템에서 본다(프로세스 실행 없음). 없으면 미설치다.
//       있으면 한 번 실행해 확인하고 결과를 기억한다. 동시에 들어온 확인은 하나로 묶는다.

import { detectCliToolsInPath } from "@careti/core/task/cli-tool-detection"
import { getCliCandidatePaths, isCaretCliInstalled, isClineCliInstalled } from "@utils/cli-detector"
import * as fs from "node:fs/promises"

export type CliName = "careti" | "cline"
export type CliModeSystem = "careti" | "cline"

export interface CliInstallationProbe {
	/** names 중 실행 파일이 있는 것. 프로세스를 실행하지 않는다 */
	findBinaries(names: CliName[]): Promise<CliName[]>
	/** 실제로 실행해 CLI가 맞는지 확인한다 (프로세스 실행) */
	confirm(name: CliName): Promise<boolean>
	now(): number
}

/** 미설치로 판정한 뒤 이 시간 동안은 다시 찾아보지 않는다. 설치 직후 화면에 반영되는 데 걸리는 최대 시간이기도 하다 */
const NOT_FOUND_TTL_MS = 5_000
/** 파일은 있는데 실행 확인에 실패한 경우, 이 시간 동안은 다시 실행하지 않는다 */
const BROKEN_TTL_MS = 30_000
/** 설치됨으로 확인한 결과를 기억하는 시간 */
const INSTALLED_TTL_MS = 10 * 60_000

async function fileExists(filePath: string): Promise<boolean> {
	try {
		return (await fs.stat(filePath)).isFile()
	} catch {
		return false
	}
}

const defaultProbe: CliInstallationProbe = {
	findBinaries: async (names) => {
		const onPath = new Set(await detectCliToolsInPath(names))
		const found: CliName[] = []
		for (const name of names) {
			if (onPath.has(name)) {
				found.push(name)
				continue
			}
			// PATH에 없어도 원본 구현이 살펴보던 설치 위치(nvm, ~/.local/bin 등)에 있을 수 있다
			const candidates = await Promise.all(getCliCandidatePaths(name).map(fileExists))
			if (candidates.some(Boolean)) {
				found.push(name)
			}
		}
		return found
	},
	confirm: (name) => (name === "careti" ? isCaretCliInstalled() : isClineCliInstalled()),
	now: () => Date.now(),
}

interface Remembered {
	installed: boolean
	until: number
}

export class CliInstallationChecker {
	private readonly remembered = new Map<CliModeSystem, Remembered>()
	private readonly inFlight = new Map<CliModeSystem, Promise<boolean>>()

	constructor(private readonly probe: CliInstallationProbe = defaultProbe) {}

	/**
	 * 모드에 맞는 CLI가 설치돼 있는가. Careti 모드는 careti를, Cline 모드는 cline을 먼저 보고,
	 * 없으면 다른 쪽을 본다(원본 동작과 같다).
	 */
	isInstalled(modeSystem: CliModeSystem): Promise<boolean> {
		const known = this.remembered.get(modeSystem)
		if (known && this.probe.now() < known.until) {
			return Promise.resolve(known.installed)
		}

		const running = this.inFlight.get(modeSystem)
		if (running) {
			return running
		}

		const check = this.check(modeSystem).finally(() => this.inFlight.delete(modeSystem))
		this.inFlight.set(modeSystem, check)
		return check
	}

	/** 기억한 결과를 버린다. 설치를 시작했을 때처럼 상태가 바뀔 것을 알 때 쓴다 */
	forget(): void {
		this.remembered.clear()
	}

	private async check(modeSystem: CliModeSystem): Promise<boolean> {
		const order: CliName[] = modeSystem === "careti" ? ["careti", "cline"] : ["cline", "careti"]

		let present: CliName[]
		try {
			present = await this.probe.findBinaries(order)
		} catch {
			present = order // 찾아볼 수 없으면 예전처럼 실행해서 확인한다
		}

		if (present.length === 0) {
			return this.remember(modeSystem, false, NOT_FOUND_TTL_MS)
		}

		for (const name of order) {
			if (present.includes(name) && (await this.probe.confirm(name).catch(() => false))) {
				return this.remember(modeSystem, true, INSTALLED_TTL_MS)
			}
		}
		return this.remember(modeSystem, false, BROKEN_TTL_MS)
	}

	private remember(modeSystem: CliModeSystem, installed: boolean, ttlMs: number): boolean {
		this.remembered.set(modeSystem, { installed, until: this.probe.now() + ttlMs })
		return installed
	}
}

/** 확장 전체가 함께 쓰는 확인기 */
export const cliInstallationChecker = new CliInstallationChecker()
