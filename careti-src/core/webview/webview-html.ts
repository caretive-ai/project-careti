// 웹뷰 HTML에 넣는 값 중 브랜드와 서버 주소에 따라 달라지는 것.
// 원본(src/core/webview/WebviewProvider.ts)은 제목이 "Cline"이고 접속 허용 목록에 Cline 도메인만 있었다.

import { getCurrentBrandDisplayName } from "@careti/utils/brand-utils"

/** 웹뷰에서 직접 접속할 수 있는 곳 (CSP의 connect-src) */
const CONNECT_SOURCES = [
	"https://*.posthog.com",
	"https://*.cline.bot", // 듀얼 계정(Cline 계정)용으로 유지한다
	"https://*.careti.ai",
]

export function getWebviewConnectSources(): string {
	return CONNECT_SOURCES.join(" ")
}

export function getWebviewTitle(): string {
	return getCurrentBrandDisplayName()
}
