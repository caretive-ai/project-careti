/**
 * Editing Module - Smart file editing with fuzzy matching
 *
 * CARETI MODIFICATION: New module for enhanced edit operations
 */

export {
	SmartEditEngine,
	smartEditEngine,
	trimDiff,
	type Replacer,
	type ReplaceResult,
	// Individual replacers
	SimpleReplacer,
	LineTrimmedReplacer,
	BlockAnchorReplacer,
	WhitespaceNormalizedReplacer,
	IndentationFlexibleReplacer,
	EscapeNormalizedReplacer,
	TrimmedBoundaryReplacer,
	ContextAwareReplacer,
	MultiOccurrenceReplacer,
	REPLACERS,
} from "./SmartEditEngine"

export { withLock, isLocked, getLockedCount, acquireLock, releaseLock } from "./FileLock"

export {
	type FallbackMatch,
	type FallbackMatcher,
	type FallbackOptions,
	findFallbackMatch,
	findLineAlignedMatch,
	type MatchRange,
} from "./fallback-chain"
export { levenshtein, similarity } from "./utils/levenshtein"
