// Claude 모델 세대에 맞는 Messages API 요청 규칙.
//
// 세대마다 받는 파라미터가 다르다. 맞지 않는 파라미터를 보내면 API가 400으로 거부한다.
//   - thinking: 4.5 이전은 예산 방식({type:"enabled", budget_tokens}), 4.6 이후는 adaptive({type:"adaptive"}) +
//     output_config.effort. 4.7 이후는 예산 방식을 거부한다. 5.x는 thinking이 기본으로 켜져 있고 대부분 끌 수 없다.
//   - temperature: 4.7 이후 세대는 받지 않는다.
//   - 도구 사용 강제(tool_choice any): thinking과 함께 쓸 수 없다. 5.x는 thinking이 켜져 있으므로 강제하지 않는다.
//   - 생각 내용: 4.7 이후는 기본이 "omitted"(빈 문자열)다. 화면에 보이려면 display "summarized"를 명시한다.
// 모델 ID는 세대 번호로 판별한다. 새 모델이 나와도 같은 세대 규칙을 따르면 목록을 고칠 필요가 없다.

import { ANTHROPIC_MAX_THINKING_BUDGET, ANTHROPIC_MIN_THINKING_BUDGET } from "@shared/api"
import { claudeSupportsThinkingControl, isClaudeGenerationAtLeast, parseClaudeGeneration } from "@shared/claude-generation"

export { parseClaudeGeneration }

export type ClaudeEffort = "low" | "medium" | "high"

export interface ClaudeRequestRules {
	/** 요청의 thinking 값. undefined면 보내지 않는다 */
	thinking: { type: "adaptive"; display: "summarized" } | { type: "enabled"; budget_tokens: number } | undefined
	/** 요청의 output_config 값. undefined면 보내지 않는다 (모델 기본 effort) */
	outputConfig: { effort: ClaudeEffort } | undefined
	/** 요청의 temperature 값. undefined면 보내지 않는다 */
	temperature: 0 | undefined
	/** 도구가 있을 때 tool_choice any로 도구 사용을 강제해도 되는가 */
	canForceToolChoice: boolean
}

/** thinking 예산 슬라이더의 위치를 effort로 바꾼다. 슬라이더 범위를 셋으로 나눈다 */
function effortFromBudget(budgetTokens: number): ClaudeEffort {
	const position =
		(budgetTokens - ANTHROPIC_MIN_THINKING_BUDGET) / (ANTHROPIC_MAX_THINKING_BUDGET - ANTHROPIC_MIN_THINKING_BUDGET)
	if (position < 1 / 3) {
		return "low"
	}
	return position < 2 / 3 ? "medium" : "high"
}

/**
 * @param thinkingBudgetTokens 사용자가 정한 thinking 예산. 0이면 thinking을 끈 것이다
 */
export function resolveClaudeRequestRules(modelId: string, thinkingBudgetTokens: number): ClaudeRequestRules {
	const generation = parseClaudeGeneration(modelId)
	const wantsThinking = thinkingBudgetTokens > 0

	// 5.x 이후: thinking이 기본으로 켜져 있다. 예산을 0으로 둬도 끄지 않고 effort만 모델 기본값에 맡긴다
	if (generation && generation.major >= 5) {
		return {
			thinking: { type: "adaptive", display: "summarized" },
			outputConfig: wantsThinking ? { effort: effortFromBudget(thinkingBudgetTokens) } : undefined,
			temperature: undefined,
			canForceToolChoice: false,
		}
	}

	// 4.6~4.8: adaptive 방식. 보내지 않으면 thinking 없이 동작한다
	if (generation && isClaudeGenerationAtLeast(generation, 4, 6)) {
		return {
			thinking: wantsThinking ? { type: "adaptive", display: "summarized" } : undefined,
			outputConfig: wantsThinking ? { effort: effortFromBudget(thinkingBudgetTokens) } : undefined,
			// 4.7부터는 temperature를 받지 않는다
			temperature: isClaudeGenerationAtLeast(generation, 4, 7) || wantsThinking ? undefined : 0,
			canForceToolChoice: !wantsThinking,
		}
	}

	// 4.5 이전: 예산 방식. 3.7과 4.x만 thinking을 지원한다
	const reasoningOn = claudeSupportsThinkingControl(modelId) && wantsThinking
	return {
		thinking: reasoningOn ? { type: "enabled", budget_tokens: thinkingBudgetTokens } : undefined,
		outputConfig: undefined,
		temperature: reasoningOn ? undefined : 0,
		canForceToolChoice: !reasoningOn,
	}
}
