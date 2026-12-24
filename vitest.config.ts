// careti-src의 vitest 기반 테스트를 실행하는 설정이다. `npm run test:careti`가 사용한다.
//
// careti-src 테스트는 두 러너로 나뉜다.
// - mocha (`npm run test:unit`, .mocharc.json의 spec): chai/sinon으로 작성한 테스트
// - vitest (이 설정): `import { ... } from "vitest"`로 작성한 테스트
// 새 vitest 테스트를 다른 위치에 두면 아래 include에 경로를 추가해야 실행된다.
// 웹뷰 테스트는 webview-ui/vitest.config.ts가 따로 담당한다.

import path from "node:path"
import { defineConfig } from "vitest/config"

const fromRoot = (relativePath: string) => path.resolve(__dirname, relativePath)

export default defineConfig({
	resolve: {
		// tsconfig.json의 paths와 같은 별칭. 더 구체적인 별칭을 앞에 둔다.
		alias: [
			// 확장 호스트 밖에서는 vscode 모듈이 없으므로 mocha 테스트와 같은 mock을 쓴다.
			{ find: /^vscode$/, replacement: fromRoot("src/test/vscode-mock.ts") },
			{ find: /^@api\//, replacement: `${fromRoot("src/core/api")}/` },
			{ find: /^@core\//, replacement: `${fromRoot("src/core")}/` },
			{ find: /^@generated\//, replacement: `${fromRoot("src/generated")}/` },
			{ find: /^@hosts\//, replacement: `${fromRoot("src/hosts")}/` },
			{ find: /^@integrations\//, replacement: `${fromRoot("src/integrations")}/` },
			{ find: /^@packages\//, replacement: `${fromRoot("src/packages")}/` },
			{ find: /^@services\//, replacement: `${fromRoot("src/services")}/` },
			{ find: /^@shared\//, replacement: `${fromRoot("src/shared")}/` },
			{ find: /^@utils\//, replacement: `${fromRoot("src/utils")}/` },
			{ find: /^@careti\//, replacement: `${fromRoot("careti-src")}/` },
			{ find: /^@caret\//, replacement: `${fromRoot("careti-src")}/` },
			{ find: /^@\//, replacement: `${fromRoot("src")}/` },
		],
	},
	test: {
		environment: "node",
		setupFiles: ["careti-src/__tests__/setup/vitest.setup.ts"],
		include: ["careti-src/__tests__/**/*.test.ts", "careti-src/core/controller/*.test.ts", "careti-src/shared/*.test.ts"],
		exclude: [
			"**/node_modules/**",
			// mocha 방식(require + 전역 describe/it)으로 작성돼 있어 .mocharc.json에서 실행한다.
			"careti-src/__tests__/prompt-system/mode-system.test.ts",
		],
	},
})
