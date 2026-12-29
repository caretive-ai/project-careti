// 회귀 테스트: 7개 언어의 번역 키가 서로 같고, 번역이 없으면 영어로 폴백한다.
// 배경: 독일어·프랑스어·러시아어는 69개, 일본어·중국어는 31개 키가 없었고, 영어에도 8개가 없었다.
//       키가 없으면 한국어로 폴백해, 독일어 UI에 한국어 문구가 섞여 나왔다.
// 요구: 어느 언어에나 같은 키가 있다. 그래도 빠진 키가 생기면 영어, 그다음 한국어 순으로 보인다.

import * as fs from "node:fs"
import * as path from "node:path"
import { describe, expect, it, vi } from "vitest"

// 독일어 chat 번역에서 키 하나가 빠진 상황을 만든다 (폴백 확인용)
vi.mock("../../locale/de/chat.json", async (importOriginal) => {
	const original = (await importOriginal()) as { default: Record<string, unknown> }
	const { explainChanges: _removed, ...rest } = original.default
	return { default: rest }
})

import enChat from "../../locale/en/chat.json"
import koChat from "../../locale/ko/chat.json"
import { t } from "../i18n"

const LOCALE_ROOT = path.resolve(__dirname, "../../locale")
const LANGUAGES = ["ko", "en", "ja", "zh", "fr", "de", "ru"]

function flatten(value: unknown, prefix = ""): string[] {
	if (value === null || typeof value !== "object") {
		return [prefix]
	}
	return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
		flatten(child, prefix ? `${prefix}.${key}` : key),
	)
}

function readKeys(language: string): Map<string, Set<string>> {
	const keysByFile = new Map<string, Set<string>>()
	const dir = path.join(LOCALE_ROOT, language)
	for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(".json"))) {
		const content = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"))
		keysByFile.set(file, new Set(flatten(content)))
	}
	return keysByFile
}

describe("번역 키", () => {
	const keysByLanguage = new Map(LANGUAGES.map((language) => [language, readKeys(language)]))
	const files = [...new Set([...keysByLanguage.values()].flatMap((byFile) => [...byFile.keys()]))].sort()

	for (const language of LANGUAGES) {
		it(`${language}: 다른 언어에 있는 키가 모두 있다`, () => {
			const missing: string[] = []
			for (const file of files) {
				const own = keysByLanguage.get(language)?.get(file) ?? new Set<string>()
				const union = new Set(LANGUAGES.flatMap((other) => [...(keysByLanguage.get(other)?.get(file) ?? [])]))
				for (const key of union) {
					if (!own.has(key)) {
						missing.push(`${file}: ${key}`)
					}
				}
			}
			expect(missing).toEqual([])
		})
	}
})

describe("번역이 없을 때의 폴백", () => {
	it("영어로 보인다 (한국어가 아니다)", () => {
		expect(t("explainChanges", "chat", "de")).toBe(enChat.explainChanges)
		expect(t("explainChanges", "chat", "de")).not.toBe(koChat.explainChanges)
	})

	it("번역이 있는 키는 그 언어로 보인다", () => {
		expect(t("explainChanges", "chat", "ko")).toBe(koChat.explainChanges)
	})

	it("어느 언어에도 없는 키는 키 이름을 그대로 보인다", () => {
		expect(t("no.such.key", "chat", "de")).toBe("no.such.key")
	})
})
