// 로그인 콜백의 provider 값을 해석한다.
//
// 서버는 Careti 계정 로그인의 provider 값으로 "careti"를 보내지만, 예전 이름 "caret"을 보낼 수도 있다.
// 로그인 처리와 그 뒤의 API 프로바이더 선택이 같은 기준을 쓰도록 판정을 한곳에 둔다.

const CARETI_CALLBACK_PROVIDERS = new Set(["careti", "caret"])

export function isCaretiCallbackProvider(provider: string | null | undefined): boolean {
	return typeof provider === "string" && CARETI_CALLBACK_PROVIDERS.has(provider)
}
