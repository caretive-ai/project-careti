// CARETI MODIFICATION: 회귀 테스트 - Careti 프로바이더에서 인증 오류가 났을 때의 안내.
// 배경: Careti 프로바이더는 로그인 여부와 무관하게 "아래 재시도를 누르라"는 안내만 보였다.
//       로그아웃 상태(토큰이 거부돼 세션이 폐기된 경우 포함)에서는 재시도해도 같은 오류가 난다.
// 요구: 로그아웃 상태면 Careti 로그인 버튼을 보이고, 로그인 상태면 재시도 안내를 보인다.

import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ErrorRow from "../ErrorRow"

const caretiAuth: { caretUser: { uid: string } | null } = { caretUser: null }

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		apiConfiguration: { actModeApiProvider: "careti", planModeApiProvider: "careti" },
		mode: "act",
	}),
}))
vi.mock("@/context/ClineAuthContext", () => ({
	useClineAuth: () => ({ clineUser: null }),
	handleSignIn: vi.fn(),
}))
vi.mock("@/context/CaretiAuthContext", () => ({
	useCaretiAuth: () => caretiAuth,
}))
vi.mock("@/components/settings/CaretiAuthHandler", () => ({ handleLogin: vi.fn() }))
vi.mock("@/components/chat/CreditLimitError", () => ({ default: () => null }))
vi.mock("@/careti/utils/i18n", () => ({ t: (key: string) => key }))

const LOGIN_BUTTON = "providers.careti.login"
const RETRY_HINT = "errorRow.clickRetryBelow"

// API가 401로 거부한 요청의 오류 (ClineError.serialize()와 같은 모양)
const unauthorized = JSON.stringify({ message: "Unauthorized", status: 401, providerId: "careti" })

const renderAuthError = () =>
	render(
		<ErrorRow
			apiRequestFailedMessage={unauthorized}
			errorType="error"
			message={{ ts: 1, type: "say", say: "error" } as any}
		/>,
	)

describe("ErrorRow: Careti 인증 오류", () => {
	beforeEach(() => {
		caretiAuth.caretUser = null
	})

	it("로그아웃 상태면 Careti 로그인 버튼을 보인다", () => {
		renderAuthError()
		expect(screen.queryByText(LOGIN_BUTTON)).not.toBeNull()
		expect(screen.queryByText(RETRY_HINT)).toBeNull()
	})

	it("로그인 상태면 재시도 안내를 보인다", () => {
		caretiAuth.caretUser = { uid: "user-1" }
		renderAuthError()
		expect(screen.queryByText(RETRY_HINT)).not.toBeNull()
		expect(screen.queryByText(LOGIN_BUTTON)).toBeNull()
	})
})
