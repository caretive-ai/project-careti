import { defineConfig } from "@vscode/test-cli"
import path from "path"

export default defineConfig({
	// CARETI MODIFICATION: vitest 기반 테스트 파일들(ESM 전용 vitest import)은 extension-host
	// mocha가 CJS require로 로드하다 크래시하므로 통합 러너에서 제외 (별도 러너 spec에도 미포함 상태)
	files: "{out/**/*.test.js,src/**/*.test.js,!src/test/e2e/**/*.test.js,!out/src/test/e2e/**/*.test.js,!out/src/integrations/cli-subagents/**,!out/careti-src/core/controller/**,!out/careti-src/shared/**,!out/careti-src/__tests__/**}",
	mocha: {
		ui: "bdd",
		timeout: 20000, // Maximum time (in ms) that a test can run before failing
		/** Set up alias path resolution during tests
		 * @See {@link file://./test-setup.js}
		 */
		require: ["./test-setup.js"],
	},
	workspaceFolder: "test-workspace",
	// CARETI MODIFICATION: "stable"은 실행 때마다 최신 VS Code를 받아 와서, 코드 변경 없이도 테스트가 깨진다
	// (1.150.0에서 확장 호스트가 종료 코드 134로 죽음). 마지막으로 통과하던 시기의 버전으로 고정한다.
	version: "1.130.0",
	extensionDevelopmentPath: path.resolve("./"),
	launchArgs: ["--disable-extensions"],
})
