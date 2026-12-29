// AGENTS 표준 구조가 없는 워크스페이스에서 띄우는 초기화 질문.
//
// 문구는 agents-init-prompt.messages.json에 UI가 지원하는 7개 언어로 둔다.
// 한 번 답한 워크스페이스에서는 다시 묻지 않는다(답은 워크스페이스 단위 저장소에 남긴다).

import { getLanguageKey, type LanguageDisplay, LLM_TO_UI_LANGUAGE_MAP, type UILanguageKey } from "@shared/Languages"
import messages from "./agents-init-prompt.messages.json"

export interface AgentsInitPrompt {
	question: string
	/** 초기화를 진행하는 선택지 */
	initialize: string
	/** 건너뛰는 선택지 */
	skip: string
}

const MESSAGES: Record<UILanguageKey, AgentsInitPrompt> = messages

/**
 * 사용자의 언어 설정(preferredLanguage, 예: "Korean - 한국어")에 맞는 질문 문구.
 * UI가 지원하지 않는 언어이거나 설정이 없으면 영어다.
 */
export function getAgentsInitPrompt(preferredLanguage: string | undefined): AgentsInitPrompt {
	const uiLanguage = LLM_TO_UI_LANGUAGE_MAP[getLanguageKey(preferredLanguage as LanguageDisplay | undefined)] ?? "en"
	return MESSAGES[uiLanguage] ?? MESSAGES.en
}

/** 사용자의 답이 "초기화" 선택지인가. 선택지를 누르면 그 문구가 그대로 답으로 온다 */
export function isInitializeAnswer(answer: string | undefined, prompt: AgentsInitPrompt): boolean {
	return (answer ?? "").trim() === prompt.initialize
}

/** vscode의 workspaceState 중 이 모듈이 쓰는 부분 */
export interface WorkspaceStateLike {
	get(key: string): unknown
	update(key: string, value: unknown): PromiseLike<void>
}

const ANSWERED_KEY = "careti.agentsInitPromptAnswered"

/** 이 워크스페이스에서 초기화 질문에 이미 답했는가. 저장소를 쓸 수 없으면 "아직"으로 본다 */
export function wasAgentsInitPromptAnswered(workspaceState: WorkspaceStateLike | undefined): boolean {
	try {
		return workspaceState?.get(ANSWERED_KEY) === true
	} catch {
		return false
	}
}

/** 초기화 질문에 답했음을 남긴다. 실패해도 작업을 막지 않는다 */
export async function markAgentsInitPromptAnswered(workspaceState: WorkspaceStateLike | undefined): Promise<void> {
	try {
		await workspaceState?.update(ANSWERED_KEY, true)
	} catch {
		// 저장하지 못하면 다음 태스크에서 한 번 더 물을 뿐이다
	}
}
