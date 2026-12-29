// Careti 챗봇 모드에서 실행할 수 있는 도구를 정한다 (F07의 도구 제한 시스템).
//
// 챗봇 모드는 읽기 전용이다. 프롬프트에서 도구 설명을 빼는 것만으로는 모델이 도구를 요청하는 것을
// 막지 못하므로, 도구 실행기가 실행 직전에 이 규칙으로 한 번 더 확인한다.
// 프롬프트(CaretiJsonAdapter)와 실행기(ToolExecutor)가 같은 목록을 쓴다.

import { CaretiGlobalManager } from "@careti/managers/CaretiGlobalManager"

/** 챗봇 모드에서 모델에게 안내하는 도구. 읽기와 대화만 한다 */
export const CHATBOT_ADVERTISED_TOOLS: readonly string[] = [
	"read_file",
	"list_files",
	"search_files",
	"list_code_definition_names",
	"ask_followup_question",
	"web_fetch",
	"attempt_completion",
]

/**
 * 모델에게 안내하지는 않지만 챗봇 모드에서도 실행을 허용하는 도구.
 * 시스템이 요청하거나(긴 대화의 자동 요약, 진행 상황 갱신) 사용자가 슬래시 명령으로 시킨 것이고,
 * 작업 공간을 바꾸지 않는다. 막으면 챗봇 모드에서 대화 요약과 /newtask, /smol, /reportbug가 동작하지 않는다.
 */
const CHATBOT_SYSTEM_TOOLS: readonly string[] = [
	"summarize_task",
	"condense",
	"new_task",
	"report_bug",
	"plan_mode_respond",
	"act_mode_respond",
	"focus_chain",
]

export function isToolAllowedInChatbotMode(toolName: string): boolean {
	return CHATBOT_ADVERTISED_TOOLS.includes(toolName) || CHATBOT_SYSTEM_TOOLS.includes(toolName)
}

/**
 * 지금 이 도구를 실행하면 안 되는 경우 그 이유(모델과 사용자에게 보여 줄 문구)를 돌려준다. 실행해도 되면 undefined.
 * Careti 모드 시스템의 챗봇 모드에서만 제한한다. Cline 모드 시스템은 Plan/Act 제한을 따로 가진다.
 *
 * @param storedModeSystem 저장된 모드 시스템 값(globalState의 caretModeSystem). 없으면 기본 모드 시스템을 쓴다
 */
export function getChatbotModeToolBlockMessage(
	toolName: string,
	storedModeSystem: string | undefined,
	caretMode: "chatbot" | "agent",
	defaultModeSystem: string = CaretiGlobalManager.currentMode,
): string | undefined {
	const modeSystem = storedModeSystem || defaultModeSystem
	if (modeSystem !== "careti" || caretMode !== "chatbot" || isToolAllowedInChatbotMode(toolName)) {
		return undefined
	}
	return `Tool '${toolName}' is not available in CHATBOT MODE. CHATBOT MODE is read-only: only ${CHATBOT_ADVERTISED_TOOLS.join(", ")} can be used. If this action is needed, ask the user to switch to AGENT MODE.`
}
