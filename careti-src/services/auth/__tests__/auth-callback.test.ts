// 회귀 테스트: 로그인 콜백 뒤 Careti 계정이 Careti 프로바이더로 연결되고, IDE로 돌아오는 주소가 이 확장을 가리킨다.
// 배경: 서버는 콜백의 provider 값으로 "careti" 대신 예전 이름 "caret"을 보낼 수 있다. 로그인 처리는 두 값을
//       모두 받았지만, 그 뒤 API 프로바이더를 고를 때는 "careti"만 인정해 "caret"이면 Cline 프로바이더가 선택됐다.
//       또 IDE로 돌아오는 주소가 Cline 확장 ID(saoudrizwan.claude-dev)로 고정돼 있었다.

import { isCaretiCallbackProvider } from "@careti/services/auth/callback-provider"
import { Controller } from "@core/controller"
import { expect } from "chai"
import { describe, it } from "mocha"
import { getIdeRedirectUri } from "@/hosts/vscode/hostbridge/env/getIdeRedirectUri"
import { name, publisher } from "../../../../package.json"

/** 실제 Controller.handleAuthCallback()을 돌리되 주변 의존성은 기록만 한다 */
function createController(options: { separateModels: boolean; mode: "plan" | "act" }) {
	const calls = { caretiLogins: [] as string[], clineLogins: [] as string[], apiConfigurations: [] as any[] }
	const controller = Object.create(Controller.prototype) as any
	controller.caretAuthService = {
		handleAuthCallback: async (_token: string, provider: string) => {
			calls.caretiLogins.push(provider)
		},
	}
	controller.authService = {
		handleAuthCallback: async (_token: string, provider: string) => {
			calls.clineLogins.push(provider)
		},
	}
	controller.stateManager = {
		getGlobalSettingsKey: (key: string) => (key === "planActSeparateModelsSetting" ? options.separateModels : options.mode),
		getApiConfiguration: () => ({ planModeApiProvider: "anthropic", actModeApiProvider: "anthropic" }),
		setApiConfiguration: (configuration: any) => {
			calls.apiConfigurations.push(configuration)
		},
		setGlobalState: () => {},
	}
	controller.task = undefined
	controller.postStateToWebview = async () => {}
	return { controller: controller as Controller, calls }
}

describe("Careti 로그인 콜백", () => {
	describe("콜백의 provider 값", () => {
		it("careti와 예전 이름 caret을 모두 Careti 계정으로 본다", () => {
			expect(isCaretiCallbackProvider("careti")).to.equal(true)
			expect(isCaretiCallbackProvider("caret")).to.equal(true)
		})

		it("그 밖의 값은 Careti 계정으로 보지 않는다", () => {
			for (const provider of ["cline", "google", "github", "", null, undefined]) {
				expect(isCaretiCallbackProvider(provider), String(provider)).to.equal(false)
			}
		})
	})

	describe("로그인 뒤 API 프로바이더", () => {
		for (const provider of ["careti", "caret"]) {
			it(`provider=${provider}: Careti 계정으로 로그인하고 현재 모드의 프로바이더를 careti로 둔다`, async () => {
				const { controller, calls } = createController({ separateModels: true, mode: "act" })
				await controller.handleAuthCallback("auth-code", provider)

				expect(calls.caretiLogins).to.deep.equal([provider])
				expect(calls.clineLogins).to.deep.equal([])
				expect(calls.apiConfigurations).to.have.length(1)
				expect(calls.apiConfigurations[0].actModeApiProvider).to.equal("careti")
				expect(calls.apiConfigurations[0].planModeApiProvider, "다른 모드는 건드리지 않는다").to.equal("anthropic")
			})
		}

		it("provider=google: Cline 계정으로 로그인하고 프로바이더를 cline으로 둔다", async () => {
			const { controller, calls } = createController({ separateModels: true, mode: "plan" })
			await controller.handleAuthCallback("auth-code", "google")

			expect(calls.clineLogins).to.deep.equal(["google"])
			expect(calls.caretiLogins).to.deep.equal([])
			expect(calls.apiConfigurations[0].planModeApiProvider).to.equal("cline")
		})
	})

	describe("IDE로 돌아오는 주소", () => {
		it("이 확장의 ID를 가리킨다", async () => {
			const { value } = await getIdeRedirectUri({} as any)
			expect(value).to.match(new RegExp(`^[a-z-]+://${publisher}\\.${name}$`))
			expect(value).to.not.include("saoudrizwan")
		})
	})
})
