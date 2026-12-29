// Careti 코드의 로그 창구(CaretiLogger) 테스트.
// 규칙: careti-src의 제품 코드는 console.*를 직접 쓰지 않는다. 로그는 확장의 출력 채널로 간다.

import fs from "node:fs"
import path from "node:path"
import { HostProvider } from "@/hosts/host-provider"
import { CaretiLogger, describeLogDetail } from "@careti/services/logging/careti-logger"
import { expect } from "chai"
import { afterEach, describe, it } from "mocha"
import sinon from "sinon"

describe("CaretiLogger", () => {
	afterEach(() => {
		sinon.restore()
		HostProvider.reset()
	})

	const withChannel = () => {
		const lines: string[] = []
		HostProvider.reset()
		HostProvider.initialize(
			(() => ({})) as any,
			(() => ({})) as any,
			{} as any,
			(message: string) => lines.push(message),
			async () => "http://localhost/",
			async (name: string) => name,
			"/mock/extension",
			"/mock/storage",
		)
		return lines
	}

	it("출력 채널에 수준과 함께 남긴다", () => {
		const lines = withChannel()
		CaretiLogger.debug("[Mode] initialized")
		CaretiLogger.info("ready")
		expect(lines).to.have.length(2)
		expect(lines[0]).to.include("DEBUG [Mode] initialized")
		expect(lines[1]).to.include("INFO ready")
	})

	it("덧붙인 값은 한 줄 문자열로 만든다", () => {
		expect(describeLogDetail(new Error("boom"))).to.equal("Error: boom")
		expect(describeLogDetail({ mode: "agent", count: 2 })).to.equal('{"mode":"agent","count":2}')
		expect(describeLogDetail("text")).to.equal("text")
		expect(describeLogDetail(undefined)).to.equal("undefined")

		const circular: Record<string, unknown> = {}
		circular.self = circular
		expect(describeLogDetail(circular)).to.be.a("string")
	})

	it("warn과 error는 출력 채널에만 남긴다 (오류 보고 서비스나 콘솔을 거치지 않는다)", () => {
		const lines = withChannel()
		const consoleWarn = sinon.stub(console, "warn")
		const consoleError = sinon.stub(console, "error")
		// 오류 보고 서비스(ErrorService)는 이 테스트에서 준비돼 있지 않다. 거쳤다면 예외가 나 콘솔로 떨어진다
		CaretiLogger.warn("slow response", { ms: 1200 })
		CaretiLogger.error("request failed", new Error("boom"))
		expect(lines).to.have.length(2)
		expect(lines[0]).to.include('WARN slow response {"ms":1200}')
		expect(lines[1]).to.include("ERROR request failed Error: boom")
		expect(lines[1], "오류의 스택도 남긴다").to.include("careti-logger.test")
		expect(consoleWarn.called).to.equal(false)
		expect(consoleError.called).to.equal(false)
	})

	it("호스트가 준비되기 전에는 예외 없이 콘솔로 남긴다", () => {
		HostProvider.reset()
		const consoleDebug = sinon.stub(console, "debug")
		expect(() => CaretiLogger.debug("module loaded")).to.not.throw()
		expect(consoleDebug.calledOnce).to.equal(true)
		expect(consoleDebug.firstCall.args[0]).to.include("module loaded")
	})

	it("careti-src의 제품 코드는 console.*를 직접 쓰지 않는다", () => {
		const root = path.resolve(__dirname, "..", "..", "..")
		// 창구 자신과, 호스트 없이 도는 코드만 예외다
		const allowed = new Set(["services/logging/careti-logger.ts", "utils/image-optimization.ts"])
		const offenders: string[] = []

		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name)
				if (entry.isDirectory()) {
					if (!["__tests__", "test", "node_modules", "backup"].includes(entry.name)) {
						walk(full)
					}
					continue
				}
				if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) {
					continue
				}
				const relative = path.relative(root, full).replace(/\\/g, "/")
				if (allowed.has(relative)) {
					continue
				}
				fs.readFileSync(full, "utf8")
					.split("\n")
					.forEach((line, index) => {
						const code = line.trim()
						if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) {
							return
						}
						if (/\bconsole\.(log|info|debug|warn|error)\(/.test(code)) {
							offenders.push(`${relative}:${index + 1}`)
						}
					})
			}
		}
		walk(root)

		expect(offenders, `console.* 대신 CaretiLogger를 쓴다:\n${offenders.join("\n")}`).to.deep.equal([])
	})
})
