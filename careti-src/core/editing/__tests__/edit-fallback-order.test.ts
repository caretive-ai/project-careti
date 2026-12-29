// 회귀 테스트: 편집 폴백이 엉뚱한 곳을 고치지 않는다.
// 배경: SEARCH 블록이 파일과 정확히 일치하지 않으면 여러 단계의 느슨한 매칭으로 넘어간다.
//   1) 공백 정규화 단계가 한 줄 검색을 다른 줄의 단어 내부에서 찾아, 그 줄의 중간을 잘라 바꿨다.
//   2) 첫 줄과 끝 줄만 보는 유사 매칭이, 파일 앞쪽에 정확히 일치하는 블록이 있는데도 먼저 돌았다.
//   3) SmartEditEngine의 단계 순서도 유사 매칭(BlockAnchor)이 공백·들여쓰기 정규화보다 앞이었다.

import { REPLACERS, SmartEditEngine, WhitespaceNormalizedReplacer } from "@careti/core/editing"
import { constructNewFileContent } from "@core/assistant-message/diff"
import { expect } from "chai"
import { describe, it } from "mocha"

const block = (search: string, replace: string) => `------- SEARCH\n${search}\n=======\n${replace}\n+++++++ REPLACE\n`

describe("편집 폴백 매칭", () => {
	for (const version of ["v1", "v2"] as const) {
		describe(`SEARCH/REPLACE (${version})`, () => {
			it("공백만 다른 한 줄 검색이 다른 줄의 단어 내부를 고치지 않는다", async () => {
				const original = "let prefix = 1000\nfix = 10\n"
				// "fix  = 10"은 공백이 하나 더 있어 정확 일치가 안 된다. 정규화하면 첫 줄 "prefix = 1000"의 일부와도 같다
				const result = await constructNewFileContent(block("fix  = 10", "fix = 20"), original, true, version)
				expect(result).to.equal("let prefix = 1000\nfix = 20\n")
			})

			it("줄의 일부만 일치하면 매칭하지 않고 오류를 낸다", async () => {
				const original = "function f() {\n  return x + 1\n}\n"
				let error: Error | undefined
				let result: string | undefined
				try {
					result = await constructNewFileContent(block("return  x", "return y"), original, true, version)
				} catch (caught) {
					error = caught as Error
				}
				expect(result, "줄 중간을 잘라 바꾸면 안 된다").to.equal(undefined)
				expect(error?.message).to.include("does not match anything in the file")
			})

			it("공백만 다른 여러 줄 검색은 그대로 매칭한다", async () => {
				const original = "if (a) {\n  call(x,   y)\n}\n"
				const result = await constructNewFileContent(
					block("if (a) {\n  call(x, y)\n}", "if (a) {\n  call(x, w)\n}"),
					original,
					true,
					version,
				)
				expect(result).to.equal("if (a) {\n  call(x, w)\n}\n")
			})
		})
	}

	describe("SEARCH/REPLACE (v1) 순서가 뒤바뀐 블록", () => {
		it("파일 앞쪽에 정확히 일치하는 블록이 있으면, 뒤쪽의 비슷한 블록이 아니라 그 블록을 고친다", async () => {
			const original = [
				"function a() {",
				"\treturn 1",
				"}",
				"",
				"function b() {",
				"\treturn 2",
				"}",
				"",
				"class K {",
				"\tfunction a() {",
				"\t\treturn 99",
				"\t}",
				"}",
				"",
			].join("\n")
			// 두 번째 블록은 첫 번째 블록보다 앞쪽을 고친다. 뒤쪽의 K.a는 첫 줄과 끝 줄만 같다
			const diff =
				block("function b() {\n\treturn 2\n}", "function b() {\n\treturn 20\n}") +
				block("function a() {\n\treturn 1\n}", "function a() {\n\treturn 10\n}")
			const result = await constructNewFileContent(diff, original, true, "v1")
			expect(result).to.include("\t\treturn 99", "K.a는 그대로여야 한다")
			expect(result).to.include("function a() {\n\treturn 10\n}")
			expect(result).to.include("function b() {\n\treturn 20\n}")
			expect(result).to.not.include("return 1\n")
		})
	})

	describe("WhitespaceNormalizedReplacer", () => {
		it("단어 내부에서는 매칭하지 않는다", () => {
			expect([...WhitespaceNormalizedReplacer("const max  = 10", "x = 1")]).to.deep.equal([])
		})

		it("단어 경계에서는 줄의 일부도 매칭한다", () => {
			expect([...WhitespaceNormalizedReplacer("if (x  = 1) {", "x = 1")]).to.deep.equal(["x  = 1"])
		})

		it("줄 전체가 공백만 다르면 그 줄을 돌려준다", () => {
			expect([...WhitespaceNormalizedReplacer("a\nconst   x   =   1;\nb", "const x = 1;")]).to.deep.equal([
				"const   x   =   1;",
			])
		})
	})

	describe("SmartEditEngine 단계 순서", () => {
		it("정규화하면 같아지는 단계가 유사도 단계보다 앞에 있다", () => {
			const names = REPLACERS.map((entry) => entry.name)
			const fuzzy = ["BlockAnchorReplacer", "ContextAwareReplacer"]
			const normalized = [
				"SimpleReplacer",
				"LineTrimmedReplacer",
				"WhitespaceNormalizedReplacer",
				"IndentationFlexibleReplacer",
				"EscapeNormalizedReplacer",
				"TrimmedBoundaryReplacer",
			]
			const firstFuzzy = Math.min(...fuzzy.map((name) => names.indexOf(name)))
			for (const name of normalized) {
				expect(names.indexOf(name), name).to.be.lessThan(firstFuzzy)
			}
		})

		it("공백만 다른 블록이 있으면, 첫 줄과 끝 줄만 같은 다른 블록을 고르지 않는다", () => {
			const content = "if (a) {\n  call(x, z)\n}\nif (a) {\n  call(x,   y)\n}\n"
			const result = new SmartEditEngine().smartReplace(content, "if (a) {\n  call(x, y)\n}", "if (a) {\n  call(x, w)\n}")
			expect(result.success).to.equal(true)
			expect(result.content).to.equal("if (a) {\n  call(x, z)\n}\nif (a) {\n  call(x, w)\n}\n")
		})
	})
})
