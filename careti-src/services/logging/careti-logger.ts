// Careti 코드의 로그 창구. careti-src에서는 console.* 대신 이것을 쓴다.
//
// 로그는 확장의 출력 채널("Careti Dev Logger")로 간다. console로 남기면 개발자 도구에만 남고,
// 사용자가 문제를 보고할 때 볼 수 있는 출력 채널에는 나오지 않는다.
//
// - debug·info는 확장의 Logger를 그대로 쓴다.
// - warn·error는 Logger와 같은 형식으로 같은 채널에 쓰되, 오류 보고 서비스로는 보내지 않는다.
//   Logger.warn·Logger.error는 메시지를 오류 보고 서비스로도 보낸다. 지금까지 console이던 자리를 그대로
//   연결하면 전에 없던 데이터가 밖으로 나가게 되므로, 보낼지는 따로 정한다.
// - 호스트(HostProvider)가 준비되기 전(모듈을 불러오는 시점, 단위 테스트)에는 예외를 던지지 않고 콘솔로 남긴다.
//   로그 때문에 원래 동작이 실패하면 안 된다. Logger를 실행 시점에 불러오는 것은 순환 참조를 피하려는 것이다.
//
// 토큰, 비밀번호, 인증 URL의 쿼리처럼 비밀이 될 수 있는 값은 넘기지 않는다.

type Level = "debug" | "info" | "warn" | "error"

/** 로그에 덧붙이는 값을 한 줄 문자열로 만든다 */
export function describeLogDetail(detail: unknown): string {
	if (detail instanceof Error) {
		return `${detail.name}: ${detail.message}`
	}
	if (typeof detail === "string") {
		return detail
	}
	try {
		return JSON.stringify(detail) ?? String(detail)
	} catch {
		return String(detail)
	}
}

function write(level: Level, message: string, detail: unknown, hasDetail: boolean): void {
	const text = hasDetail ? `${message} ${describeLogDetail(detail)}` : message
	try {
		if (level === "debug" || level === "info") {
			// eslint-disable-next-line @typescript-eslint/no-require-imports
			const { Logger } = require("@/services/logging/Logger") as typeof import("@/services/logging/Logger")
			Logger[level](text)
			return
		}
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const { HostProvider } = require("@/hosts/host-provider") as typeof import("@/hosts/host-provider")
		const stack = level === "error" && detail instanceof Error && detail.stack ? `\n${detail.stack}` : ""
		HostProvider.get().logToChannel(`[${new Date().toISOString()}] ${level.toUpperCase()} ${text}${stack}`)
	} catch {
		console[level](text)
	}
}

export const CaretiLogger = {
	debug: (message: string, ...detail: [unknown?]) => write("debug", message, detail[0], detail.length > 0),
	info: (message: string, ...detail: [unknown?]) => write("info", message, detail[0], detail.length > 0),
	warn: (message: string, ...detail: [unknown?]) => write("warn", message, detail[0], detail.length > 0),
	error: (message: string, ...detail: [unknown?]) => write("error", message, detail[0], detail.length > 0),
}
