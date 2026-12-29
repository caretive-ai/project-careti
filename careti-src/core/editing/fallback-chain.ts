// SEARCH/REPLACE 편집에서 SEARCH 블록이 파일과 정확히 일치하지 않을 때 쓰는 폴백 단계와 그 순서.
//
// 순서의 원칙: 덜 느슨한 단계가 먼저다. 정규화하면 같아지는 단계(공백·들여쓰기·이스케이프·앞뒤 공백)가
// 첫 줄과 끝 줄만 보는 유사도 단계(block anchor, context aware)보다 앞에 온다. 유사도 단계는 내용이 다른
// 블록도 잡을 수 있어서, 더 정확한 근거가 없을 때만 쓴다.
//
// SEARCH 블록은 줄 단위다. 그래서 폴백이 찾은 위치는 줄의 처음부터 끝까지를 덮어야 한다. 줄의 일부만
// 일치하는 위치를 받아들이면 그 줄의 중간이 잘려 나가 파일이 깨진다.

import {
	ContextAwareReplacer,
	EscapeNormalizedReplacer,
	IndentationFlexibleReplacer,
	type Replacer,
	TrimmedBoundaryReplacer,
	WhitespaceNormalizedReplacer,
} from "./SmartEditEngine"

/** [시작 위치, 끝 위치] */
export type MatchRange = [number, number]

/** startIndex 이후에서 searchContent에 해당하는 구간을 찾는다. 없으면 false */
export type FallbackMatcher = (originalContent: string, searchContent: string, startIndex: number) => MatchRange | false

export interface FallbackMatch {
	range: MatchRange
	/** 어느 단계에서 찾았는가 */
	stage: string
	/** 이미 처리한 위치(startIndex)보다 앞에서 찾았는가 */
	outOfOrder: boolean
}

export interface FallbackOptions {
	/** Cline의 줄 단위 매칭 (줄마다 앞뒤 공백 무시) */
	lineTrimmed: FallbackMatcher
	/** Cline의 block anchor 매칭 (첫 줄과 끝 줄이 같은 블록) */
	blockAnchor: FallbackMatcher
	/** 이미 처리한 위치보다 앞쪽의 정확 일치를 허용하는가 (순서가 뒤바뀐 블록) */
	allowOutOfOrder: boolean
}

/**
 * 치환기가 내놓은 후보 문자열이 파일에서 줄 단위로 놓인 위치를 찾는다.
 *
 * 스트림에서 온 SEARCH 블록은 끝에 줄바꿈이 붙어 있다. 치환기는 줄바꿈 없는 문자열을 기대하므로 떼고 찾은 뒤,
 * 찾은 구간에 그 줄바꿈을 다시 포함시킨다(정확 일치와 같은 결과가 되도록).
 */
export function findLineAlignedMatch(
	replacer: Replacer,
	originalContent: string,
	searchContent: string,
	startIndex: number,
): MatchRange | false {
	const hasTrailingNewline = searchContent.endsWith("\n")
	const search = hasTrailingNewline ? searchContent.slice(0, -1) : searchContent

	for (const candidate of replacer(originalContent, search)) {
		if (candidate.length === 0) {
			continue
		}
		// 같은 문자열이 줄 중간에 먼저 나올 수 있다. 줄 단위로 놓인 위치가 나올 때까지 다음 위치를 본다
		for (
			let index = originalContent.indexOf(candidate, startIndex);
			index !== -1;
			index = originalContent.indexOf(candidate, index + 1)
		) {
			const end = index + candidate.length
			const lineStart = originalContent.lastIndexOf("\n", index - 1) + 1
			const nextNewline = originalContent.indexOf("\n", end)
			const lineEnd = nextNewline === -1 ? originalContent.length : nextNewline

			const before = originalContent.slice(Math.max(lineStart, startIndex), index)
			const after = originalContent.slice(end, lineEnd)
			if (before.trim() !== "" || after.trim() !== "") {
				continue
			}
			if (hasTrailingNewline) {
				// 줄 끝의 공백과 줄바꿈까지 포함한다. 남기면 공백만 있는 줄이 생긴다
				return [index, nextNewline === -1 ? lineEnd : lineEnd + 1]
			}
			return [index, end]
		}
	}
	return false
}

const replacerStage =
	(replacer: Replacer): FallbackMatcher =>
	(originalContent, searchContent, startIndex) =>
		findLineAlignedMatch(replacer, originalContent, searchContent, startIndex)

/**
 * 정확 일치가 실패한 SEARCH 블록의 위치를 폴백 단계로 찾는다. 못 찾으면 undefined.
 */
export function findFallbackMatch(
	originalContent: string,
	searchContent: string,
	startIndex: number,
	options: FallbackOptions,
): FallbackMatch | undefined {
	const stages: { name: string; match: FallbackMatcher }[] = [
		// 정규화하면 같아지는 단계
		{ name: "lineTrimmed", match: options.lineTrimmed },
		{ name: "whitespaceNormalized", match: replacerStage(WhitespaceNormalizedReplacer) },
		{ name: "indentationFlexible", match: replacerStage(IndentationFlexibleReplacer) },
		{ name: "escapeNormalized", match: replacerStage(EscapeNormalizedReplacer) },
		{ name: "trimmedBoundary", match: replacerStage(TrimmedBoundaryReplacer) },
		// 유사도 단계
		{ name: "blockAnchor", match: options.blockAnchor },
		{ name: "contextAware", match: replacerStage(ContextAwareReplacer) },
	]

	const run = (from: number, to: number): FallbackMatch | undefined => {
		for (const stage of stages.slice(from, to)) {
			const range = stage.match(originalContent, searchContent, startIndex)
			if (range) {
				return { range, stage: stage.name, outOfOrder: false }
			}
		}
		return undefined
	}

	// 1) 줄 단위 매칭 (Cline 원래 순서의 첫 단계)
	const lineTrimmed = run(0, 1)
	if (lineTrimmed) {
		return lineTrimmed
	}

	// 2) 순서가 뒤바뀐 블록: 파일 앞쪽에 정확히 일치하는 곳이 있으면 느슨한 매칭보다 그쪽이 맞다
	if (options.allowOutOfOrder) {
		const index = originalContent.indexOf(searchContent)
		if (index !== -1) {
			return {
				range: [index, index + searchContent.length],
				stage: "exactAnywhere",
				outOfOrder: index < startIndex,
			}
		}
	}

	// 3) 나머지 단계
	return run(1, stages.length)
}
