// 회귀 테스트: 날짜가 UI 언어를 따른다 (이슈 #11).
// 배경: 최근 작업 목록과 기록 화면의 날짜가 "en-US"로 고정돼 있어, 한국어 UI에서도 "DECEMBER 30, 3:45 PM"으로 나왔다.

import fs from "node:fs"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { formatTaskDate, formatTimestampLocalized, getDateLocale } from "../date-format"
import { setGlobalUILanguage } from "../i18n"

// 현지 시각 2026-12-30 15:45 (시간대와 무관하게 같은 표시가 나오도록 현지 시각으로 만든다)
const TIMESTAMP = new Date(2026, 11, 30, 15, 45).getTime()

/** 수정 전 코드가 만들던 영어 표시 */
const legacyEnglish = (timestamp: number) =>
	new Date(timestamp)
		.toLocaleString("en-US", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true })
		.replace(", ", " ")
		.replace(" at", ",")
		.toUpperCase()

describe("날짜 표시", () => {
	afterEach(() => {
		setGlobalUILanguage("en")
	})

	it("영어 UI의 표시는 예전과 같다", () => {
		expect(formatTaskDate(TIMESTAMP, "en")).toBe(legacyEnglish(TIMESTAMP))
		expect(formatTaskDate(TIMESTAMP, "en")).toBe("DECEMBER 30, 3:45 PM")
	})

	it("한국어 UI에서는 한국어 날짜로 나온다", () => {
		const text = formatTaskDate(TIMESTAMP, "ko")
		expect(text).toContain("12월 30일")
		expect(text).toContain("오후 3:45")
		expect(text).not.toContain("DECEMBER")
	})

	it("다른 지원 언어도 각 언어의 날짜로 나온다", () => {
		expect(formatTaskDate(TIMESTAMP, "ja")).toContain("12月30日")
		expect(formatTaskDate(TIMESTAMP, "zh")).toContain("12月30日")
		expect(formatTaskDate(TIMESTAMP, "de")).toContain("DEZEMBER")
		expect(formatTaskDate(TIMESTAMP, "fr")).toContain("DÉCEMBRE")
		expect(formatTaskDate(TIMESTAMP, "ru")).toContain("ДЕКАБРЯ")
	})

	it("언어를 넘기지 않으면 현재 UI 언어를 쓴다", () => {
		setGlobalUILanguage("ko")
		expect(formatTaskDate(TIMESTAMP)).toContain("12월 30일")
		setGlobalUILanguage("en")
		expect(formatTaskDate(TIMESTAMP)).toBe("DECEMBER 30, 3:45 PM")
	})

	it("지원 언어마다 날짜 로캘이 있다", () => {
		expect(getDateLocale("en")).toBe("en-US")
		expect(getDateLocale("ko")).toBe("ko-KR")
		expect(getDateLocale("ja")).toBe("ja-JP")
		expect(getDateLocale("zh")).toBe("zh-CN")
		expect(getDateLocale("fr")).toBe("fr-FR")
		expect(getDateLocale("de")).toBe("de-DE")
		expect(getDateLocale("ru")).toBe("ru-RU")
	})

	it("숫자 형식의 시각 표시도 UI 언어를 따른다", () => {
		const iso = new Date(TIMESTAMP).toISOString()
		expect(formatTimestampLocalized(iso, "en")).toBe("12/30/26, 3:45 PM")
		const korean = formatTimestampLocalized(iso, "ko")
		expect(korean).toContain("오후 3:45")
		expect(korean).not.toContain("PM")
	})

	it("날짜를 표시하는 화면이 en-US를 직접 쓰지 않는다", () => {
		const src = path.resolve(__dirname, "..", "..", "..")
		for (const file of ["components/history/HistoryPreview.tsx", "components/history/HistoryView.tsx", "utils/format.ts"]) {
			const text = fs.readFileSync(path.join(src, file), "utf8")
			expect(text, file).not.toMatch(/["']en-US["']/)
		}
	})
})
