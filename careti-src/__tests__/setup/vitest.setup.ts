// careti-src vitest 테스트의 공통 초기화. vitest.config.ts의 setupFiles로 등록돼 테스트 파일마다 실행된다.
//
// Logger를 비롯한 여러 모듈이 HostProvider를 통해 출력하므로, 초기화하지 않으면
// "HostProvider not setup" 오류로 테스트가 시작도 하지 못한다.
// 호스트 브리지 클라이언트는 빈 객체로 둔다. 실제 VS Code 호스트 구현을 불러오면
// vscode API 전체가 필요해지기 때문이다. 호스트 호출이 필요한 테스트는 각자 mock을 넣는다.

import { beforeEach, vi } from "vitest"
import { type DiffViewProviderCreator, HostProvider, type WebviewProviderCreator } from "@/hosts/host-provider"
import type { HostBridgeClientProvider } from "@/hosts/host-provider-types"
import { ErrorService } from "@/services/error/ErrorService"

beforeEach(() => {
	HostProvider.reset()
	HostProvider.initialize(
		(() => {}) as WebviewProviderCreator,
		(() => {}) as DiffViewProviderCreator,
		{} as HostBridgeClientProvider,
		() => {},
		async () => "http://example.com:1234/",
		async (name) => `/mock/path/to/binary/${name}`,
		"/mock/path/to/extension",
		"/mock/path/to/globalstorage",
	)

	// Logger.error가 ErrorService로 예외를 보고한다. 테스트에서는 아무 일도 하지 않는 대역을 쓴다.
	vi.spyOn(ErrorService, "get").mockReturnValue({
		logException: () => {},
		logMessage: () => {},
		isEnabled: () => false,
	} as unknown as ErrorService)
})
