// 회귀 테스트: Careti 모드 시스템에서는 Cline 서버·Cline 확장을 전제로 한 동작을 하지 않는다.
// 배경: 확장을 켤 때마다 모드와 무관하게 Cline 서버에서 공지 배너를 조회했다.
//       오류 수집은 스택에 "cline"이나 Cline 확장 경로(saoudrizwan)가 있을 때만 보내서,
//       Careti 확장에서 난 예외는 대부분 버려졌다. 웹뷰의 접속 허용 목록에는 Careti 도메인이 없었다.

import * as fs from "node:fs"
import * as path from "node:path"
import { getWebviewConnectSources, getWebviewTitle } from "@careti/core/webview/webview-html"
import { isOwnExtensionStacktrace } from "@careti/services/logging/own-extension"
import { BannerService } from "@services/banner/BannerService"
import axios from "axios"
import { expect } from "chai"
import { afterEach, describe, it } from "mocha"
import sinon from "sinon"
import { HostProvider } from "@/hosts/host-provider"
import { name, publisher } from "../../../../package.json"

function initHostProvider() {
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
}

describe("Careti 모드와 Cline 서비스 호출", () => {
	afterEach(() => {
		sinon.restore()
		BannerService.reset()
	})

	describe("공지 배너", () => {
		function startBannerService(modeSystem: string | undefined) {
			initHostProvider()
			BannerService.reset()
			const request = sinon.stub(axios, "get").resolves({ data: { data: { banners: [] } } })
			const controller = {
				stateManager: { getGlobalStateKey: (key: string) => (key === "caretModeSystem" ? modeSystem : undefined) },
			}
			return { service: BannerService.initialize(controller as any), request }
		}

		it("Careti 모드 시스템에서는 Cline 서버에 배너를 조회하지 않는다", async () => {
			const { service, request } = startBannerService("careti")
			expect(await service.fetchActiveBanners()).to.deep.equal([])
			expect(await service.fetchActiveBanners(true)).to.deep.equal([])
			expect(request.callCount).to.equal(0)
		})

		it("Cline 모드 시스템에서는 조회한다", async () => {
			const { service, request } = startBannerService("cline")
			await service.fetchActiveBanners()
			expect(request.callCount).to.equal(1)
			expect(String(request.firstCall.args[0])).to.include("/banners/v1/messages")
		})
	})

	describe("오류 수집 대상", () => {
		// PostHogClientProvider는 테스트에서 대역으로 바뀌므로(ESM 의존성), 그 필터가 부르는 판정 함수를 직접 확인한다
		const stacktrace = (frames: string[], value = "TypeError: boom") => ({
			value,
			frames: frames.map((filename) => ({ filename })),
		})

		it("Careti 확장에서 난 예외는 수집 대상이다", () => {
			const frames = [`/home/user/.vscode/extensions/${publisher}.${name}-0.4.9/dist/extension.js`]
			expect(isOwnExtensionStacktrace(stacktrace(frames))).to.equal(true)
		})

		it("Windows 경로의 Careti 확장 예외도 수집 대상이다", () => {
			const frames = [`C:\\Users\\me\\.vscode\\extensions\\${publisher}.${name}-0.4.9\\dist\\extension.js`]
			expect(isOwnExtensionStacktrace(stacktrace(frames))).to.equal(true)
		})

		it("다른 확장에서 난 예외는 수집 대상이 아니다", () => {
			const frames = ["/home/user/.vscode/extensions/ms-python.python-2026.1.0/out/client/extension.js"]
			expect(isOwnExtensionStacktrace(stacktrace(frames))).to.equal(false)
			// Cline 확장 경로는 원본 필터가 따로 본다. 이 함수의 대상은 아니다
			expect(
				isOwnExtensionStacktrace(
					stacktrace(["/home/user/.vscode/extensions/saoudrizwan.claude-dev-3.38.2/dist/extension.js"]),
				),
			).to.equal(false)
		})

		it("스택 정보가 없어도 예외를 던지지 않는다", () => {
			expect(isOwnExtensionStacktrace(undefined)).to.equal(false)
			expect(isOwnExtensionStacktrace({})).to.equal(false)
			expect(isOwnExtensionStacktrace({ frames: [{}] })).to.equal(false)
		})

		it("원본 필터가 이 판정을 쓴다", () => {
			const source = fs.readFileSync(
				path.resolve(__dirname, "../../../../src/services/telemetry/providers/posthog/PostHogClientProvider.ts"),
				"utf8",
			)
			expect(source).to.include("isOwnExtensionStacktrace(")
		})
	})

	describe("웹뷰 HTML", () => {
		it("접속 허용 목록에 Careti 도메인이 들어간다", () => {
			const sources = getWebviewConnectSources()
			expect(sources).to.include("https://*.careti.ai")
			// 기존 항목은 유지한다 (PostHog, 듀얼 계정용 Cline)
			expect(sources).to.include("https://*.posthog.com")
			expect(sources).to.include("https://*.cline.bot")
		})

		it("제목은 현재 브랜드 이름이다", () => {
			expect(getWebviewTitle()).to.be.a("string").and.not.equal("")
			expect(getWebviewTitle()).to.not.equal("Cline")
		})
	})
})
