// 코드 블록의 토큰 색이 배경과 구분되는지 확인한다 (이슈 #10).
// 웹뷰는 테마의 토큰 색을 받지 못하고 `--vscode-*` 색 변수만 받는다.
// 그래서 codeblock-parser.css가 고른 변수가 기본 테마 4종에서 읽을 수 있는 대비를 내는지 계산한다.

import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const CSS_PATH = path.resolve(__dirname, "../../../components/common/codeblock-parser.css")

/** VS Code가 등록한 기본 색(테마가 따로 정하지 않았을 때의 값)과 기본 테마의 에디터 색. */
const THEMES: Record<string, Record<string, string>> = {
	"Dark+": {
		"--vscode-editor-background": "#1e1e1e",
		"--vscode-editor-foreground": "#d4d4d4",
		"--vscode-textLink-foreground": "#3794ff",
		"--vscode-debugTokenExpression-name": "#c586c0",
		"--vscode-debugTokenExpression-type": "#4a90e2",
		"--vscode-debugTokenExpression-string": "#ce9178",
		"--vscode-debugTokenExpression-number": "#b5cea8",
		"--vscode-diffEditor-insertedTextBackground": "#9ccc2c33",
		"--vscode-diffEditor-removedTextBackground": "#ff000033",
		"--vscode-diffEditor-insertedLineBackground": "#9bb95533",
		"--vscode-diffEditor-removedLineBackground": "#ff000033",
	},
	"Light+": {
		"--vscode-editor-background": "#ffffff",
		"--vscode-editor-foreground": "#000000",
		"--vscode-textLink-foreground": "#006ab1",
		"--vscode-debugTokenExpression-name": "#9b46b0",
		"--vscode-debugTokenExpression-type": "#4a90e2",
		"--vscode-debugTokenExpression-string": "#a31515",
		"--vscode-debugTokenExpression-number": "#098658",
		"--vscode-diffEditor-insertedTextBackground": "#9ccc2c40",
		"--vscode-diffEditor-removedTextBackground": "#ff000033",
		"--vscode-diffEditor-insertedLineBackground": "#9bb95533",
		"--vscode-diffEditor-removedLineBackground": "#ff000033",
	},
	"High Contrast Dark": {
		"--vscode-editor-background": "#000000",
		"--vscode-editor-foreground": "#ffffff",
		"--vscode-textLink-foreground": "#21a6ff",
		"--vscode-debugTokenExpression-name": "#ffffff",
		"--vscode-debugTokenExpression-type": "#ffffff",
		"--vscode-debugTokenExpression-string": "#f48771",
		"--vscode-debugTokenExpression-number": "#89d185",
		"--vscode-diffEditor-insertedTextBackground": "#00000000",
		"--vscode-diffEditor-removedTextBackground": "#00000000",
		"--vscode-diffEditor-insertedLineBackground": "#00000000",
		"--vscode-diffEditor-removedLineBackground": "#00000000",
	},
	"High Contrast Light": {
		"--vscode-editor-background": "#ffffff",
		"--vscode-editor-foreground": "#292929",
		"--vscode-textLink-foreground": "#0f4a85",
		"--vscode-debugTokenExpression-name": "#292929",
		"--vscode-debugTokenExpression-type": "#292929",
		"--vscode-debugTokenExpression-string": "#a31515",
		"--vscode-debugTokenExpression-number": "#098658",
		"--vscode-diffEditor-insertedTextBackground": "#00000000",
		"--vscode-diffEditor-removedTextBackground": "#00000000",
		"--vscode-diffEditor-insertedLineBackground": "#00000000",
		"--vscode-diffEditor-removedLineBackground": "#00000000",
	},
}

/** WCAG가 큰 글자와 UI 요소에 요구하는 최소 대비. 구문 색은 본문보다 낮은 대비를 흔히 쓰므로 이 값을 하한으로 삼는다. */
const MIN_CONTRAST = 3

type Rgba = { r: number; g: number; b: number; a: number }

interface TokenRule {
	selector: string
	color?: string
	backgroundColor?: string
	opacity: number
}

function parseHex(hex: string): Rgba {
	const value = hex.replace("#", "")
	const channel = (index: number) => Number.parseInt(value.slice(index, index + 2), 16)
	return { r: channel(0), g: channel(2), b: channel(4), a: value.length === 8 ? channel(6) / 255 : 1 }
}

function blend(top: Rgba, bottom: Rgba): Rgba {
	const mix = (t: number, b: number) => t * top.a + b * (1 - top.a)
	return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 }
}

function luminance({ r, g, b }: Rgba): number {
	const linear = (value: number) => {
		const s = value / 255
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
	}
	return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

function contrast(a: Rgba, b: Rgba): number {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
	return (light + 0.05) / (dark + 0.05)
}

function parseTokenRules(css: string): TokenRule[] {
	const rules: TokenRule[] = []
	const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "")
	for (const match of withoutComments.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
		const declarations = new Map<string, string>()
		for (const declaration of match[2].split(";")) {
			const [property, ...rest] = declaration.split(":")
			if (rest.length > 0) {
				declarations.set(property.trim(), rest.join(":").trim())
			}
		}
		for (const selector of match[1].split(",")) {
			rules.push({
				selector: selector.trim(),
				color: declarations.get("color"),
				backgroundColor: declarations.get("background-color"),
				opacity: Number(declarations.get("opacity") ?? 1),
			})
		}
	}
	return rules
}

function variableName(value: string): string {
	const match = value.match(/^var\((--[\w-]+)\)$/)
	if (!match) {
		throw new Error(`테마 변수가 아닌 색이 쓰였다: ${value}`)
	}
	return match[1]
}

const rules = parseTokenRules(readFileSync(CSS_PATH, "utf8"))
const colored = rules.filter((rule) => rule.color)

describe("코드 블록 토큰 색 (#10)", () => {
	it("색을 정한 규칙을 찾는다", () => {
		expect(colored.length).toBeGreaterThan(20)
	})

	it("모든 색은 이 테스트가 값을 아는 테마 변수다", () => {
		const known = new Set(Object.keys(THEMES["Dark+"]))
		const unknown = rules
			.flatMap((rule) => [rule.color, rule.backgroundColor])
			.filter((value): value is string => !!value && value !== "transparent")
			.map(variableName)
			.filter((name) => !known.has(name))
		expect(unknown).toEqual([])
	})

	for (const [themeName, palette] of Object.entries(THEMES)) {
		it(`${themeName}: 모든 토큰 색이 배경과 ${MIN_CONTRAST}:1 이상 대비된다`, () => {
			const editorBackground = parseHex(palette["--vscode-editor-background"])
			const tooFaint: string[] = []

			for (const rule of colored) {
				const background =
					rule.backgroundColor && rule.backgroundColor !== "transparent"
						? blend(parseHex(palette[variableName(rule.backgroundColor)]), editorBackground)
						: editorBackground
				const text = parseHex(palette[variableName(rule.color as string)])
				const visible = blend({ ...text, a: text.a * rule.opacity }, background)
				const ratio = contrast(visible, background)
				if (ratio < MIN_CONTRAST) {
					tooFaint.push(`${rule.selector} (${ratio.toFixed(2)}:1)`)
				}
			}

			expect(tooFaint).toEqual([])
		})
	}
})
