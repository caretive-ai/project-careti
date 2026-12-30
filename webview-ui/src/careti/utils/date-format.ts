// 날짜와 시각을 UI 언어에 맞춰 표시한다 (이슈 #11).
// 예전에는 화면마다 "en-US"로 고정돼 있어, 한국어 UI에서도 "DECEMBER 30, 3:45 PM"으로 나왔다.

import { getCurrentLanguage, type SupportedLanguage } from "./i18n"

const DATE_LOCALES: Record<SupportedLanguage, string> = {
	en: "en-US",
	ko: "ko-KR",
	ja: "ja-JP",
	zh: "zh-CN",
	fr: "fr-FR",
	de: "de-DE",
	ru: "ru-RU",
}

/** UI 언어에 해당하는 날짜 로캘 */
export function getDateLocale(language: SupportedLanguage = getCurrentLanguage()): string {
	return DATE_LOCALES[language] ?? DATE_LOCALES.en
}

/**
 * 작업 목록에 쓰는 날짜 표시. 예: "DECEMBER 30, 3:45 PM", "12월 30일 오후 3:45"
 * 영어의 표시는 예전 그대로다. 12시간제·24시간제는 각 언어의 관례를 따른다.
 */
export function formatTaskDate(timestamp: number, language: SupportedLanguage = getCurrentLanguage()): string {
	const date = new Date(timestamp)
	const locale = getDateLocale(language)
	if (language === "en") {
		return date
			.toLocaleString(locale, { month: "long", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true })
			.replace(", ", " ")
			.replace(" at", ",")
			.toUpperCase()
	}
	return date
		.toLocaleString(locale, { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })
		.toLocaleUpperCase(locale)
}

/** 숫자 형식의 날짜와 시각. 예: "12/30/26, 3:45 PM", "26. 12. 30. 오후 3:45" */
export function formatTimestampLocalized(timestamp: string, language: SupportedLanguage = getCurrentLanguage()): string {
	const options: Intl.DateTimeFormatOptions = {
		month: "2-digit",
		day: "2-digit",
		year: "2-digit",
		hour: "numeric",
		minute: "2-digit",
	}
	if (language === "en") {
		options.hour12 = true
	}
	return new Intl.DateTimeFormat(getDateLocale(language), options).format(new Date(timestamp))
}
