// 회귀 테스트: 태스크 시작 시 CLI 도구 탐지가 확장 호스트를 멈추지 않는다.
// 배경: Cline 원본 detectAvailableCliTools()는 도구 41개를 where/which로 하나씩 execSync 실행한다.
//       Windows에서는 이 구간만 약 6~7초가 걸려 첫 요청이 그만큼 늦었다.
// 요구: 프로세스를 실행하지 않고 PATH 폴더를 직접 읽어 같은 결과를 낸다.

import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import { expect } from "chai"
import { afterEach, beforeEach, describe, it } from "mocha"
import { type CliToolSearchEnvironment, detectCliToolsInPath } from "../cli-tool-detection"

const HOST_IS_WINDOWS = process.platform === "win32"

describe("CLI 도구 탐지 (detectCliToolsInPath)", () => {
	let root: string

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "careti-cli-tools-"))
	})

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true })
	})

	async function makeDir(name: string): Promise<string> {
		const dir = path.join(root, name)
		await fs.mkdir(dir, { recursive: true })
		return dir
	}

	async function makeFile(dir: string, name: string, mode = 0o755): Promise<void> {
		await fs.writeFile(path.join(dir, name), "", { mode })
	}

	function windowsEnv(pathDirs: string[], cwd = path.join(root, "no-such-cwd")): CliToolSearchEnvironment {
		return { platform: "win32", pathDirs, pathExt: ".COM;.EXE;.BAT;.CMD", cwd }
	}

	function unixEnv(pathDirs: string[]): CliToolSearchEnvironment {
		return { platform: "linux", pathDirs, pathExt: undefined, cwd: path.join(root, "no-such-cwd") }
	}

	describe("실제 환경", () => {
		it("PATH에 있는 실제 실행 파일을 찾고 없는 도구는 뺀다", async () => {
			const nodeDir = path.dirname(process.execPath)
			const nodeName = path.basename(process.execPath).replace(/\.exe$/i, "")

			const found = await detectCliToolsInPath([nodeName, "careti-no-such-tool-xyz"], {
				platform: process.platform,
				pathDirs: [nodeDir],
				pathExt: process.env.PATHEXT,
				cwd: root,
			})

			expect(found).to.deep.equal([nodeName])
		})

		it("환경을 넘기지 않으면 현재 프로세스의 PATH를 쓴다", async () => {
			const found = await detectCliToolsInPath(["careti-no-such-tool-xyz"])
			expect(found).to.deep.equal([])
		})

		it("도구 41개를 1초 안에 확인한다", async () => {
			const tools = Array.from({ length: 41 }, (_, index) => `careti-probe-tool-${index}`)
			const startedAt = Date.now()
			await detectCliToolsInPath(tools)
			expect(Date.now() - startedAt).to.be.lessThan(1000)
		})

		it("프로세스를 실행하지 않는다 (child_process 미사용)", async () => {
			const source = await fs.readFile(path.join(__dirname, "..", "cli-tool-detection.ts"), "utf8")
			expect(source).to.not.match(/child_process|execSync|spawn/)
		})
	})

	describe("공통 규칙", () => {
		it("입력 순서를 유지하고 여러 폴더에 있어도 한 번만 돌려준다", async () => {
			const first = await makeDir("first")
			const second = await makeDir("second")
			await makeFile(first, "node")
			await makeFile(second, "node")
			await makeFile(second, "git")

			const found = await detectCliToolsInPath(["git", "docker", "node"], unixEnv([second, first]))

			expect(found).to.deep.equal(["git", "node"])
		})

		it("없는 폴더, 빈 항목, 따옴표로 감싼 항목이 PATH에 있어도 동작한다", async () => {
			const bin = await makeDir("bin")
			await makeFile(bin, "git")

			const found = await detectCliToolsInPath(["git"], unixEnv(["", path.join(root, "missing"), `"${bin}"`, "  "]))

			expect(found).to.deep.equal(["git"])
		})
	})

	describe("Windows 규칙 (where와 같은 결과)", () => {
		it("대소문자를 구분하지 않고 PATHEXT 확장자와 확장자 없는 파일을 찾는다", async () => {
			const bin = await makeDir("bin")
			await makeFile(bin, "GIT.EXE")
			await makeFile(bin, "npm")
			await makeFile(bin, "yarn.cmd")
			await makeFile(bin, "jq.txt")
			await makeFile(bin, "python.exe.bak")
			await fs.mkdir(path.join(bin, "go"))

			const found = await detectCliToolsInPath(["git", "npm", "yarn", "jq", "python", "go"], windowsEnv([bin]))

			expect(found).to.deep.equal(["git", "npm", "yarn"])
		})

		it("PATHEXT가 없으면 기본 확장자를 쓴다", async () => {
			const bin = await makeDir("bin")
			await makeFile(bin, "curl.exe")

			const found = await detectCliToolsInPath(["curl"], { ...windowsEnv([bin]), pathExt: undefined })

			expect(found).to.deep.equal(["curl"])
		})

		it("현재 폴더도 찾는다", async () => {
			const cwd = await makeDir("cwd")
			await makeFile(cwd, "make.bat")

			const found = await detectCliToolsInPath(["make"], windowsEnv([], cwd))

			expect(found).to.deep.equal(["make"])
		})
	})

	describe("Unix 규칙 (which와 같은 결과)", () => {
		it("이름이 정확히 같은 파일만 찾고 확장자 붙은 파일과 폴더는 뺀다", async () => {
			const bin = await makeDir("bin")
			await makeFile(bin, "git")
			await makeFile(bin, "yarn.cmd")
			await makeFile(bin, "Docker")
			await fs.mkdir(path.join(bin, "go"))

			const found = await detectCliToolsInPath(["git", "yarn", "docker", "go"], unixEnv([bin]))

			expect(found).to.deep.equal(["git"])
		})

		it("현재 폴더는 찾지 않는다", async () => {
			const cwd = await makeDir("cwd")
			await makeFile(cwd, "make")

			const found = await detectCliToolsInPath(["make"], { ...unixEnv([]), cwd })

			expect(found).to.deep.equal([])
		})

		it("실행 권한이 없는 파일은 뺀다", async function () {
			if (HOST_IS_WINDOWS) {
				// Windows 파일 시스템에는 실행 권한 비트가 없어 검증할 수 없다.
				this.skip()
			}
			const bin = await makeDir("bin")
			await makeFile(bin, "jq", 0o644)
			await makeFile(bin, "git", 0o755)

			const found = await detectCliToolsInPath(["jq", "git"], unixEnv([bin]))

			expect(found).to.deep.equal(["git"])
		})
	})
})
