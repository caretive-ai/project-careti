import { Boolean } from "@shared/proto/cline/common"
import { cliInstallationChecker } from "@careti/core/task/cli-installation-check"
import { Controller } from ".."

/**
 * Check if the Cline CLI is installed
 * @param controller The controller instance
 * @returns Boolean indicating if CLI is installed
 */
export async function checkCliInstallation(_controller: Controller): Promise<Boolean> {
	try {
		const modeSystem = _controller.stateManager.getGlobalStateKey("caretModeSystem") || "cline"
		// CARETI MODIFICATION: Detect CLI per modeSystem with fallback (careti ↔ cline).
		// 화면이 1.5초마다 묻는다. 매번 `careti version`을 실행하지 않도록 careti-src의 확인기를 쓴다
		// (없으면 프로세스 실행 없이 판정, 있으면 한 번만 확인하고 기억한다. 이슈 #28)
		const isInstalled = await cliInstallationChecker.isInstalled(modeSystem === "careti" ? "careti" : "cline")

		return Boolean.create({ value: isInstalled })
	} catch (error) {
		console.error("Failed to check CLI installation:", error)
		return Boolean.create({ value: false })
	}
}
