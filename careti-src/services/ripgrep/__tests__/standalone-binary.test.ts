// 회귀 테스트: CLI(standalone 코어)가 설치 후 스크립트 없이도 ripgrep을 찾는다.
// 배경: 코어는 실행 폴더의 `rg`만 찾았다. 그 파일은 postinstall이 `ripgrep-binaries/<플랫폼>/`에서 복사해 만든다.
//       npm 11은 설치 후 스크립트를 기본으로 막으므로(allow-scripts), `npm i -g` 직후에는 파일 검색이 동작하지 않았다.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { resolveStandaloneBinary, ripgrepPlatformDir } from "@careti/services/ripgrep/standalone-binary"
import { expect } from "chai"
import { describe, it } from "mocha"

const base = path.join("pkg", "dist-standalone")
const existsIn =
	(...files: string[]) =>
	(file: string) =>
		files.includes(file)

describe("standalone 코어의 바이너리 위치", () => {
	it("실행 폴더에 있으면 그 경로를 그대로 쓴다 (기존 동작)", () => {
		const exists = existsIn(path.join(base, "rg.exe"))
		expect(resolveStandaloneBinary(base, "rg", { platform: "win32", arch: "x64", exists })).to.equal(path.join(base, "rg"))
	})

	it("실행 폴더에 없으면 패키지에 든 플랫폼별 ripgrep을 쓴다", () => {
		const packaged = path.join(base, "ripgrep-binaries", "win-x64", "rg.exe")
		expect(resolveStandaloneBinary(base, "rg", { platform: "win32", arch: "x64", exists: existsIn(packaged) })).to.equal(
			packaged,
		)

		const linux = path.join(base, "ripgrep-binaries", "linux-arm64", "rg")
		expect(resolveStandaloneBinary(base, "rg", { platform: "linux", arch: "arm64", exists: existsIn(linux) })).to.equal(linux)
	})

	it("코어가 패키지 최상위에서 실행되면 dist-standalone 아래에서 찾는다", () => {
		const root = "pkg"
		const packaged = path.join(root, "dist-standalone", "ripgrep-binaries", "darwin-arm64", "rg")
		expect(resolveStandaloneBinary(root, "rg", { platform: "darwin", arch: "arm64", exists: existsIn(packaged) })).to.equal(
			packaged,
		)
	})

	it("어디에도 없으면 기존 경로를 돌려준다 (오류 메시지가 그 경로를 가리킨다)", () => {
		expect(resolveStandaloneBinary(base, "rg", { platform: "win32", arch: "x64", exists: () => false })).to.equal(
			path.join(base, "rg"),
		)
	})

	it("ripgrep이 아닌 바이너리는 실행 폴더만 본다", () => {
		expect(resolveStandaloneBinary(base, "other", { platform: "linux", arch: "x64", exists: () => true })).to.equal(
			path.join(base, "other"),
		)
	})

	it("실제 파일 시스템에서도 패키지에 든 ripgrep을 찾는다", () => {
		const platformDir = ripgrepPlatformDir(process.platform, process.arch)
		if (!platformDir) {
			return
		}
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "careti-rg-"))
		try {
			const fileName = process.platform === "win32" ? "rg.exe" : "rg"
			const packaged = path.join(dir, "ripgrep-binaries", platformDir, fileName)
			fs.mkdirSync(path.dirname(packaged), { recursive: true })
			fs.writeFileSync(packaged, "")
			expect(resolveStandaloneBinary(dir, "rg")).to.equal(packaged)

			// postinstall이 실행 폴더로 복사해 둔 경우에는 그쪽이 우선이다
			fs.writeFileSync(path.join(dir, fileName), "")
			expect(resolveStandaloneBinary(dir, "rg")).to.equal(path.join(dir, "rg"))
		} finally {
			fs.rmSync(dir, { recursive: true, force: true })
		}
	})

	it("플랫폼 폴더 이름은 배포 스크립트와 같다", () => {
		expect(ripgrepPlatformDir("win32", "x64")).to.equal("win-x64")
		expect(ripgrepPlatformDir("win32", "arm64")).to.equal("win-x64")
		expect(ripgrepPlatformDir("darwin", "arm64")).to.equal("darwin-arm64")
		expect(ripgrepPlatformDir("darwin", "x64")).to.equal("darwin-x64")
		expect(ripgrepPlatformDir("linux", "x64")).to.equal("linux-x64")
		expect(ripgrepPlatformDir("linux", "arm64")).to.equal("linux-arm64")
		expect(ripgrepPlatformDir("freebsd", "x64")).to.equal(undefined)
	})
})
