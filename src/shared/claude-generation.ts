// CARETI MODIFICATION: 새 파일. Claude 모델 ID에서 계열과 세대를 읽는다.
// 확장(요청 규칙)과 웹뷰(설정 화면)가 함께 쓴다. 모델 ID 목록을 따로 관리하지 않으려는 것이다.

export interface ClaudeGeneration {
	family: string
	major: number
	minor: number
}

/**
 * 모델 ID에서 계열과 세대를 읽는다. Claude 모델이 아니면 undefined.
 * 예: claude-opus-5-6 → 5.6, claude-sonnet-4-5-20250929 → 4.5, claude-sonnet-4-20250514 → 4.0,
 *     claude-3-7-sonnet-20250219 → 3.7
 */
export function parseClaudeGeneration(modelId: string): ClaudeGeneration | undefined {
	// 4 이후: claude-<계열>-<major>[-<minor>]. minor는 1~2자리로 제한해 날짜 접미사(8자리)와 구분한다
	const modern = /claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(modelId)
	if (modern) {
		return { family: modern[1], major: Number(modern[2]), minor: modern[3] !== undefined ? Number(modern[3]) : 0 }
	}
	// 3.x: claude-<major>-<minor>-<계열>
	const legacy = /claude-(\d+)-(\d{1,2})-([a-z]+)/.exec(modelId)
	if (legacy) {
		return { family: legacy[3], major: Number(legacy[1]), minor: Number(legacy[2]) }
	}
	return undefined
}

/** 세대가 major.minor 이상인가 */
export function isClaudeGenerationAtLeast(generation: ClaudeGeneration, major: number, minor: number): boolean {
	return generation.major > major || (generation.major === major && generation.minor >= minor)
}

/**
 * 사용자가 thinking의 깊이를 조절할 수 있는 모델인가 (설정 화면에 슬라이더를 보일지).
 * 3.7과 4 이후 세대가 해당한다. 4.5 이전은 토큰 예산으로, 4.6 이후는 effort로 반영된다.
 */
export function claudeSupportsThinkingControl(modelId: string): boolean {
	const generation = parseClaudeGeneration(modelId)
	if (!generation) {
		return false
	}
	return generation.major >= 4 || (generation.major === 3 && generation.minor === 7)
}
