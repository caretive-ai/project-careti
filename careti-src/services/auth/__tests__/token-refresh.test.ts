// 회귀 테스트: 토큰 갱신이 일시적으로 실패해도 로그인 상태를 유지하고, 동시 요청은 갱신을 한 번만 한다.
// 배경: 갱신 요청이 실패하면 원인과 무관하게 로그아웃 상태가 됐다. 오프라인이거나 서버가 잠깐 5xx를 내도
//       다시 로그인해야 했고, 확장을 켤 때 네트워크가 없으면 그 세션 내내 로그아웃 상태였다.
//       또 토큰을 동시에 여러 번 조회하면 갱신 요청이 그만큼 나갔다. 서버가 리프레시 토큰을 한 번만
//       쓰게 한다면 첫 요청만 성공하고 나머지는 실패해 로그아웃된다.
// 요구: 네트워크 오류와 5xx에서는 세션을 유지한다. 서버가 토큰을 거부했을 때만 세션을 폐기한다.
//       동시에 여러 번 조회해도 갱신 요청은 한 번이다.

import { CaretiAuthService } from "@careti/services/auth/CaretiAuthService"
import { FeatureFlagsProviderFactory, resetFeatureFlagsService } from "@services/feature-flags"
import { FeatureFlagsService } from "@services/feature-flags/FeatureFlagsService"
// 제품 코드(CaretiAuthProvider)와 같은 경로 표기로 가져와야 한다. "@/shared/net"으로 가져오면 out/이 있을 때
// (CI는 테스트 전에 out/을 빌드한다) 컴파일본을 가리켜 제품 코드와 다른 모듈이 되고, 가짜 fetch가 닿지 않는다.
import { mockFetchForTesting } from "@shared/net"
import { expect } from "chai"
import { after, before, beforeEach, describe, it } from "mocha"
import sinon from "sinon"
import { HostProvider } from "@/hosts/host-provider"
import { resetTelemetryService } from "@/services/telemetry"
import { TelemetryService } from "@/services/telemetry/TelemetryService"

const SECRET_KEY = "careti:caretAccountId"
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const nowSeconds = () => Date.now() / 1000

type RefreshBehavior = "success" | "network-error" | number

/** 갱신 요청을 흉내 내는 fetch. 요청 횟수를 세고, 정해 준 대로 응답한다 */
function createRefreshServer(initial: RefreshBehavior, delayMs = 0) {
	const server = {
		behavior: initial,
		refreshRequests: 0,
		fetch: (async (input: string | URL | Request) => {
			const url = String(input)
			if (!url.includes("/v1/auth/refresh")) {
				throw new Error(`unexpected request: ${url}`)
			}
			server.refreshRequests++
			if (delayMs > 0) {
				await sleep(delayMs)
			}
			if (server.behavior === "network-error") {
				throw new TypeError("fetch failed")
			}
			if (server.behavior !== "success") {
				return new Response(JSON.stringify({ error: "refresh rejected" }), { status: server.behavior })
			}
			return new Response(
				JSON.stringify({
					success: true,
					data: {
						accessToken: `new-access-${server.refreshRequests}`,
						refreshToken: `new-refresh-${server.refreshRequests}`,
						tokenType: "Bearer",
						expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
						userInfo: {
							id: "user-1",
							email: "tester@example.com",
							name: "Tester",
							subject: null,
							photoUrl: null,
							accounts: null,
						},
					},
				}),
				{ status: 200 },
			)
		}) as typeof globalThis.fetch,
	}
	return server
}

function createController() {
	const secrets = new Map<string, string | undefined>()
	const controller = {
		stateManager: {
			getSecretKey: (key: string) => secrets.get(key),
			setSecret: (key: string, value: string | undefined) => {
				if (value === undefined) {
					secrets.delete(key)
				} else {
					secrets.set(key, value)
				}
			},
		},
		postStateToWebview: async () => {},
	}
	return { controller: controller as any, secrets }
}

/** 로그인된 상태를 저장소에 만들어 둔다. expiresInSeconds가 5분보다 짧으면 갱신 대상이다 */
function storeSession(secrets: Map<string, string | undefined>, expiresInSeconds: number) {
	secrets.set(
		SECRET_KEY,
		JSON.stringify({
			idToken: "old-access",
			refreshToken: "old-refresh",
			expiresAt: nowSeconds() + expiresInSeconds,
			userInfo: { id: "user-1", email: "tester@example.com", displayName: "Tester", createdAt: "", organizations: [] },
			provider: "careti",
		}),
	)
}

/** 확장을 새로 켠 것처럼 서비스를 만들고 저장된 세션을 복원한다 */
async function startService(controller: any) {
	;(CaretiAuthService as any).instance = null
	const service = CaretiAuthService.getInstance(controller)
	await service.restoreRefreshTokenAndRetrieveAuthInfo()
	return service
}

const isLoggedIn = (service: CaretiAuthService) => Boolean(service.getInfo().user)

describe("Careti 토큰 갱신", function () {
	this.timeout(10_000)

	before(() => {
		if (HostProvider.isInitialized()) {
			HostProvider.reset()
		}
		HostProvider.initialize(
			() => ({}) as any,
			() => ({}) as any,
			{ workspaceClient: {} as any, envClient: {} as any, windowClient: {} as any, diffClient: {} as any },
			() => {},
			async () => "",
			async () => "",
			"",
			"",
		)
		resetTelemetryService()
		sinon.stub(TelemetryService, "create").resolves(new Proxy({}, { get: () => () => undefined }) as any)
		resetFeatureFlagsService()
		sinon.stub(FeatureFlagsProviderFactory, "createProvider").returns({} as any)
		sinon.stub(FeatureFlagsService.prototype, "poll").resolves()
		sinon.stub(FeatureFlagsService.prototype, "reset").returns()
	})

	after(() => {
		sinon.restore()
		resetTelemetryService()
		resetFeatureFlagsService()
		;(CaretiAuthService as any).instance = null
	})

	let controller: any
	let secrets: Map<string, string | undefined>

	beforeEach(() => {
		;({ controller, secrets } = createController())
	})

	describe("일시적인 실패", () => {
		for (const failure of ["network-error", 500, 503, 429] as RefreshBehavior[]) {
			it(`갱신 요청이 ${failure}로 실패해도 로그인 상태를 유지한다`, async () => {
				storeSession(secrets, 60) // 1분 뒤 만료: 갱신 대상이지만 아직 유효하다
				const server = createRefreshServer(failure)

				await mockFetchForTesting(server.fetch, async () => {
					const service = await startService(controller)
					expect(isLoggedIn(service), "확장을 켰을 때").to.equal(true)

					const token = await service.getAuthToken()
					expect(token, "아직 유효한 기존 토큰을 계속 쓴다").to.equal("old-access")
					expect(isLoggedIn(service), "토큰 조회 뒤").to.equal(true)
				})

				expect(secrets.get(SECRET_KEY), "저장된 세션").to.be.a("string")
				expect(server.refreshRequests).to.be.greaterThan(0)
			})
		}

		it("네트워크가 돌아오면 다음 조회에서 새 토큰을 받는다", async () => {
			storeSession(secrets, 60)
			const server = createRefreshServer("network-error")

			await mockFetchForTesting(server.fetch, async () => {
				const service = await startService(controller)
				expect(await service.getAuthToken()).to.equal("old-access")

				server.behavior = "success"
				const token = await service.getAuthToken()
				expect(token).to.match(/^new-access-/)
				expect(isLoggedIn(service)).to.equal(true)
			})

			expect(JSON.parse(secrets.get(SECRET_KEY) as string).refreshToken).to.match(/^new-refresh-/)
		})
	})

	describe("서버가 토큰을 거부한 경우", () => {
		for (const status of [401, 403, 400]) {
			it(`갱신 요청이 ${status}이면 세션을 폐기한다`, async () => {
				storeSession(secrets, 60)
				const server = createRefreshServer(status)

				await mockFetchForTesting(server.fetch, async () => {
					const service = await startService(controller)
					expect(isLoggedIn(service)).to.equal(false)
					expect(await service.getAuthToken()).to.equal(null)
				})

				expect(secrets.get(SECRET_KEY), "거부된 토큰을 저장소에 남기지 않는다").to.equal(undefined)
			})
		}

		it("로그인한 뒤 사용 중에 거부되면 그때 로그아웃된다", async () => {
			storeSession(secrets, 60 * 60) // 아직 갱신 대상이 아니다
			const server = createRefreshServer(401)

			await mockFetchForTesting(server.fetch, async () => {
				const service = await startService(controller)
				expect(isLoggedIn(service)).to.equal(true)
				expect(server.refreshRequests, "만료가 멀면 갱신하지 않는다").to.equal(0)

				// 시간이 지나 갱신 대상이 됐다
				;(service as any)._caretAuthInfo.expiresAt = nowSeconds() + 60
				storeSession(secrets, 60)

				expect(await service.getAuthToken()).to.equal(null)
				expect(isLoggedIn(service)).to.equal(false)
			})

			expect(secrets.get(SECRET_KEY)).to.equal(undefined)
		})
	})

	describe("동시 조회", () => {
		it("토큰을 동시에 6번 조회해도 갱신 요청은 한 번이다", async () => {
			storeSession(secrets, 60 * 60)
			const server = createRefreshServer("success", 50)

			await mockFetchForTesting(server.fetch, async () => {
				const service = await startService(controller)
				;(service as any)._caretAuthInfo.expiresAt = nowSeconds() + 60
				storeSession(secrets, 60)

				const tokens = await Promise.all(Array.from({ length: 6 }, () => service.getAuthToken()))

				expect(server.refreshRequests).to.equal(1)
				expect(new Set(tokens)).to.deep.equal(new Set(["new-access-1"]))
				expect(isLoggedIn(service)).to.equal(true)
			})

			expect(JSON.parse(secrets.get(SECRET_KEY) as string).refreshToken).to.equal("new-refresh-1")
		})

		it("갱신이 끝난 뒤의 조회는 새 토큰을 그대로 쓰고 다시 갱신하지 않는다", async () => {
			storeSession(secrets, 60)
			const server = createRefreshServer("success")

			await mockFetchForTesting(server.fetch, async () => {
				const service = await startService(controller)
				expect(server.refreshRequests).to.equal(1)

				expect(await service.getAuthToken()).to.equal("new-access-1")
				expect(await service.getAuthToken()).to.equal("new-access-1")
				expect(server.refreshRequests).to.equal(1)
			})
		})
	})
})
