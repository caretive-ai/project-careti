// 스택의 파일 경로가 이 확장의 것인지 본다.
// 원본의 오류 수집 필터는 Cline 확장 경로(saoudrizwan)만 인정해, Careti 확장에서 난 예외를 버렸다.

import { ExtensionRegistryInfo } from "@/registry"

/** 설치 폴더 이름은 "<게시자>.<이름>-<버전>"이다 (예: caretive.caret-0.4.9) */
export function isOwnExtensionPath(filename: string | undefined): boolean {
	return typeof filename === "string" && filename.toLowerCase().includes(ExtensionRegistryInfo.id.toLowerCase())
}

interface StacktraceLike {
	value?: string
	frames?: Array<{ filename?: string } | undefined>
}

/** 예외의 스택에 이 확장의 파일이 있는가 */
export function isOwnExtensionStacktrace(stacktrace: StacktraceLike | undefined): boolean {
	return stacktrace?.frames?.some((frame) => isOwnExtensionPath(frame?.filename)) ?? false
}
