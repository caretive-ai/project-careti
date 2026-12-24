// 회귀 테스트: 토큰·시크릿·API 키·인증 코드·전체 설정 같은 비밀값을 로그 호출의 인자로 넘기지 않는다.
// 근거: CLAUDE.md "토큰/비밀정보는 로그/문서에 남기지 않습니다", .agents/context/logging-rules.md
//
// 소스(src, careti-src, webview-ui/src)의 console.* / Logger.* 호출을 찾아 인자에 쓰인 식별자를 검사한다.
// 문자열 리터럴 안의 단어는 무시하고, 프로퍼티 접근은 마지막 세그먼트(실제로 출력되는 값)만 본다.

import * as fs from "node:fs"
import * as path from "node:path"
import { expect } from "chai"
import { describe, it } from "mocha"

const REPO_ROOT = process.cwd()
const SOURCE_ROOTS = ["src", "careti-src", "webview-ui/src"]

// 테스트·생성 코드·개발 전용 코드는 검사하지 않는다.
const SKIPPED_DIRECTORIES = new Set(["node_modules", "__tests__", "__mocks__", "generated", "test", "dev", "backup"])
const SKIPPED_PATH_PREFIXES = ["src/shared/proto/"]
const SKIPPED_FILE_PATTERN = /(\.test\.tsx?|\.spec\.tsx?|\.stories\.tsx?|\.d\.ts|Mock\.ts)$/

const LOG_CALL_PATTERN = /\b(?:console|Logger)\s*\.\s*(?:log|info|warn|error|debug|trace)\s*\(/g
const IDENTIFIER_CHAIN_PATTERN = /[A-Za-z_$][\w$]*(?:\s*\??\.\s*[A-Za-z_$][\w$]*)*/g

/** 로그에 그대로 넘기면 안 되는 값의 이름 규칙 (식별자 체인의 마지막 세그먼트에 적용) */
const SENSITIVE_NAME_PATTERNS: RegExp[] = [
	// 인증 토큰: idToken, accessToken, refreshToken, authToken, customToken, caretAccountAuthToken ...
	/(?:auth|access|refresh|id|bearer|custom|session)_?token$/i,
	/^token$/i,
	// 시크릿·비밀번호·API 키
	/(?:secret|password|apikey)$/i,
	/^secretValue$/,
	// 인증 정보 객체와 그 직렬화 문자열: caretAuthInfo, storedAuthData, newAuthInfoString ...
	/auth(?:info|data)(?:string)?$/i,
	// 토큰 교환 응답, 인증 코드, 전체 API 설정, 전체 요청 본문(대화 내용 포함)
	/^(?:responseJSON|tokenData|authorizationCode|apiConfiguration|requestParams)$/,
]

interface Violation {
	file: string
	line: number
	name: string
	call: string
}

function listSourceFiles(directory: string, relative: string, files: string[]): void {
	for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
		const entryRelative = `${relative}/${entry.name}`
		if (entry.isDirectory()) {
			if (SKIPPED_DIRECTORIES.has(entry.name)) {
				continue
			}
			listSourceFiles(path.join(directory, entry.name), entryRelative, files)
			continue
		}
		if (!/\.tsx?$/.test(entry.name) || SKIPPED_FILE_PATTERN.test(entry.name)) {
			continue
		}
		if (SKIPPED_PATH_PREFIXES.some((prefix) => entryRelative.startsWith(prefix))) {
			continue
		}
		files.push(entryRelative)
	}
}

/**
 * `start`부터 닫는 문자(`closer`)까지 읽어 "코드만" 남긴 문자열을 돌려준다.
 * 문자열 리터럴과 주석의 내용은 지우고, 템플릿 리터럴의 `${...}` 안 코드는 남긴다.
 */
function readCodeUntil(text: string, start: number, closer: ")" | "}"): { code: string; end: number } {
	let code = ""
	let depth = 0
	let index = start
	while (index < text.length) {
		const char = text[index]
		const next = text[index + 1]
		if (char === "/" && next === "/") {
			while (index < text.length && text[index] !== "\n") {
				index++
			}
			continue
		}
		if (char === "/" && next === "*") {
			const commentEnd = text.indexOf("*/", index + 2)
			index = commentEnd === -1 ? text.length : commentEnd + 2
			continue
		}
		if (char === "'" || char === '"') {
			index++
			while (index < text.length && text[index] !== char) {
				index += text[index] === "\\" ? 2 : 1
			}
			index++
			code += '""'
			continue
		}
		if (char === "`") {
			index++
			while (index < text.length && text[index] !== "`") {
				if (text[index] === "\\") {
					index += 2
					continue
				}
				if (text[index] === "$" && text[index + 1] === "{") {
					const inner = readCodeUntil(text, index + 2, "}")
					code += ` ${inner.code} `
					index = inner.end + 1
					continue
				}
				index++
			}
			index++
			continue
		}
		if (char === "(" || char === "{" || char === "[") {
			depth++
		} else if (char === ")" || char === "}" || char === "]") {
			if (depth === 0 && char === closer) {
				return { code, end: index }
			}
			depth--
		}
		code += char
		index++
	}
	return { code, end: index }
}

function findViolations(file: string, source?: string): Violation[] {
	const text = source ?? fs.readFileSync(path.join(REPO_ROOT, file), "utf8")
	const violations: Violation[] = []
	LOG_CALL_PATTERN.lastIndex = 0
	for (let match = LOG_CALL_PATTERN.exec(text); match !== null; match = LOG_CALL_PATTERN.exec(text)) {
		const lineStart = text.lastIndexOf("\n", match.index) + 1
		const beforeCall = text.slice(lineStart, match.index)
		if (/^\s*(\/\/|\*)/.test(beforeCall)) {
			continue // 주석 처리된 로그
		}
		const args = readCodeUntil(text, match.index + match[0].length, ")")
		for (const chain of args.code.matchAll(IDENTIFIER_CHAIN_PATTERN)) {
			const lastSegment = chain[0].split(".").pop()?.replace(/[\s?]/g, "") ?? ""
			const before = args.code.slice(0, chain.index).trimEnd()
			const after = args.code.slice(chain.index + chain[0].length).trimStart()
			// 값이 아니라 존재 여부만 출력하는 경우(`!!this.apiKey`)와 객체 리터럴의 키(`{ hasApiKey: ... }`)는 제외
			const isBooleanCoercion = before.endsWith("!")
			const isObjectKey = after.startsWith(":") && /[{,]$/.test(before)
			if (isBooleanCoercion || isObjectKey) {
				continue
			}
			if (SENSITIVE_NAME_PATTERNS.some((pattern) => pattern.test(lastSegment))) {
				violations.push({
					file,
					line: text.slice(0, match.index).split("\n").length,
					name: lastSegment,
					call: text.slice(match.index, Math.min(args.end + 1, match.index + 120)).replace(/\s+/g, " "),
				})
			}
		}
	}
	return violations
}

describe("비밀값 로그 금지", () => {
	it("문자열 리터럴 안의 단어는 위반으로 보지 않는다", () => {
		const { code } = readCodeUntil('"Missing idToken parameter", error)', 0, ")")
		expect(code).to.not.include("idToken")
	})

	it("템플릿 리터럴의 ${} 안 식별자는 검사 대상에 남긴다", () => {
		const { code } = readCodeUntil("`token is ${accessToken}`)", 0, ")")
		expect(code).to.include("accessToken")
	})

	it("존재 여부만 출력하는 호출과 객체 키는 위반으로 보지 않는다", () => {
		const source = 'console.log("init", { hasApiKey: !!this.apiKey, baseUrl: this.baseUrl })\n'
		expect(findViolations("sample.ts", source)).to.have.lengthOf(0)
	})

	it("토큰 값을 그대로 넘기는 호출은 위반으로 잡는다", () => {
		const source = ['console.log("token", storedAuthData.refreshToken)', "Logger.debug(`t=${authToken}`)", ""].join("\n")
		expect(findViolations("sample.ts", source).map((v) => v.name)).to.deep.equal(["refreshToken", "authToken"])
	})

	it("소스의 console.* / Logger.* 호출은 토큰·시크릿·전체 설정을 인자로 넘기지 않는다", () => {
		const files: string[] = []
		for (const root of SOURCE_ROOTS) {
			listSourceFiles(path.join(REPO_ROOT, root), root, files)
		}
		expect(files.length, "검사할 소스 파일을 찾지 못했다").to.be.greaterThan(500)

		const violations = files.flatMap((file) => findViolations(file))
		const report = violations.map((v) => `${v.file}:${v.line}  [${v.name}]  ${v.call}`).join("\n")
		expect(violations, `비밀값을 로그에 넘기는 호출:\n${report}\n`).to.have.lengthOf(0)
	})
})
