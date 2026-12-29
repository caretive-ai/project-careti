// 지금 쓰는 모드 시스템(careti / cline)을 정한다.
// 저장된 값(globalState의 caretModeSystem)이 있으면 그것을, 없으면 기본 모드 시스템을 쓴다.
// 같은 식이 여러 곳에 흩어져 있어, 새로 쓰는 곳은 이 함수를 쓴다.

import { CaretiGlobalManager } from "@careti/managers/CaretiGlobalManager"

export type ModeSystem = "careti" | "cline"

export function resolveModeSystem(stored: unknown, fallback: () => string = () => CaretiGlobalManager.currentMode): ModeSystem {
	const value = typeof stored === "string" && stored ? stored : fallback()
	return value === "careti" ? "careti" : "cline"
}

export function isCaretiModeSystem(stored: unknown): boolean {
	return resolveModeSystem(stored) === "careti"
}
