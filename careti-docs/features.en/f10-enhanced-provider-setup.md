# F10 - Enhanced Provider Setup

**Status**: ✅ Phase 2 | **Scope**: Backend (controller/gRPC), Webview (settings/UI) | **Priority**: 🔴 High

## 📋 Overview
Automates AI provider setup: fetches model lists (LiteLLM, BizRouter), validates connectivity up front, and presents user-friendly dropdowns instead of manual model typing. The Careti CLI consumes the same provider metadata via generated definitions, and the Careti-branded CLI enables an expanded provider list.

## 🆚 Improvements vs Cline
| Area | Cline | Careti |
| --- | --- | --- |
| Model setup | Manual IDs | **Auto fetch** with one click |
| Validation | Fail at use time | **Real-time checks** during setup |
| Filtering | None | **Health-based filtering** for LiteLLM |
| Extensibility | Limited | gRPC-based plugin pattern (e.g., BizRouter) |

## 🏗 Code Scope
- **Backend**: `careti-src/core/controller/fetchLiteLlmModels.ts` (health + available intersection), `FetchBizRouterModels.ts`; RPCs in `proto/careti/system.proto`.
- **Webview**: `LiteLlmProvider.tsx`, `BizRouterProvider.tsx` with fetch buttons and dropdowns; `NaverCloudProvider.tsx` for API key + model picker.
- **Tests**: `fetchLiteLlmModels.test.ts` (unit) and `.integration.test.ts` (env-based).
- **i18n**: `providers.litellm.*` keys across en/ko/ja/zh in settings.json.
- **CLI provider metadata**: `scripts/cli-providers.mjs` → `cli/pkg/generated/providers.go`, consumed by `cli/pkg/cli/auth/models_list_static.go` and `cli/pkg/cli/auth/models_careti.go`.

## 🎯 Current Capabilities
| Provider | Auto models | Validation | Advanced setup | Status |
| --- | --- | --- | --- | --- |
| LiteLLM | ✅ | ✅ | ✅ Health-based | Done |
| BizRouter | ✅ | ✅ | ❌ Simplified | Done |
| ZAI (GLM-4.7) | ✅ | ✅ | ✅ Thinking + Coding | Done |
| Upstage (Solar) | ❌ Static list | ✅ | ❌ Simplified | Done |
| NAVER CLOUD (HyperCLOVA X) | ❌ Static list | ✅ | ✅ Thinking (HCX-007) | Done |
| Claude Code CLI | ✅ (CLI integration) | ✅ | ✅ Streaming optimized | Done |

## 🔧 Architecture & Flow
- gRPC services exposed via `CaretSystemService` (`FetchLiteLlmModels`, `FetchBizRouterModels`).
- LiteLLM flow: validate base URL → `/health` for healthy endpoints → `/v1/models` → intersection + normalization (`ollama_chat/` prefix removed, `:` → `-`).
- UI: fetch button shows loading/error states, populates dropdown, and stores the chosen model/provider in settings.

## 🤖 Claude Request Rules by Model Generation (Anthropic Provider)

Each Claude generation accepts different Messages API parameters and rejects the wrong ones with a 400. The rules live in `careti-src/core/api/providers/claude-request-rules.ts`; `src/core/api/providers/anthropic.ts` only puts the result into the request. Models are identified by generation number, not by a list (`src/shared/claude-generation.ts`).

| Generation | thinking | temperature | Forced tool use |
| --- | --- | --- | --- |
| 5.x (Opus, Sonnet, Haiku, Fable) | Always `adaptive`; cannot be turned off | Not sent | Never |
| 4.7, 4.8 | `adaptive` only when enabled | Not sent | Only when thinking is off |
| 4.6 | `adaptive` only when enabled | 0 only when thinking is off | Only when thinking is off |
| 4.5 and older, 3.7 | `enabled` + `budget_tokens` only when enabled | 0 only when thinking is off | Only when thinking is off |

- **Effort**: from 4.6 on, the thinking budget slider position is split in three and sent as `low`, `medium` or `high` (`output_config.effort`). On 5.x a slider value of 0 sends no effort, so the model default applies. Before 2026-12-30 the rule was "low up to 8,192", but the slider tops out at 6,000, so it was always `low`.
- **Thinking text**: from 4.7 on the default is an empty string, so `display: "summarized"` is set explicitly.
- **Refusals**: when `stop_reason` is `refusal`, a notice is shown instead of an empty response. Server-side `fallbacks` are not used.
- **Settings view**: the thinking slider is shown by generation, not by a fixed list. The old list had no model newer than 4.5, so the slider did not appear for them.
- **Model list**: `claude-sonnet-5-6` (default), `claude-opus-5-6` and `claude-fable-5-2` were added. `claude-haiku-5-5` is priced differently for prompts over 100K tokens, but the list only has the base tier, so the cost shown for long prompts is lower than the real cost.
- Claude requests through other paths (Bedrock, Vertex, ...) do not use these rules.

## 🌐 Internationalization
Provider labels/descriptions live under `providers.{id}.*` within `settings` namespace; 4 languages supported (e.g., `providers.naver-cloud.*`).

## 🧪 Testing
- Unit: normalization, filtering, error handling.
- Integration: live server hits (requires env vars) for health + models.
- Manual: validate dropdown population, failure messages, and saved settings.
- CLI: confirm provider list + static models align with `cli/pkg/generated/providers.go` after running `npm run cli-providers`.

## 🚀 UX Improvements
- One-click discovery instead of manual model strings.
- Instant feedback when API keys/URLs are invalid.
- Shows only models that pass health checks (LiteLLM) to reduce runtime errors.

## 🔮 Extensibility
- Add new providers by implementing a fetch controller, defining RPC in `system.proto`, and wiring a settings component under `providers/`.

## 🔧 Claude Code CLI Provider (Streaming Optimized)

Claude Code CLI invokes Anthropic's official CLI as an external process, enabling subscription-based usage without API keys.

### Architecture
```
Careti Extension → execa (process spawn) → Claude Code CLI → Anthropic API
                         ↓
                   stdin: JSON messages
                   stdout: stream-json response
```

### Streaming Optimization (v1.3)
Replaced `readline`-based line buffering with direct stream processing to reduce latency:

```typescript
// BEFORE: readline line buffering (adds latency)
const rl = readline.createInterface({ input: cProcess.stdout })

// AFTER: direct async iterator (reduced latency)
for await (const rawChunk of cProcess.stdout) {
    buffer += rawChunk.toString()
    const lines = buffer.split("\n")
    buffer = lines.pop() || ""
    for (const line of lines) { yield parseChunk(line) }
}
```

### Buffer Optimization
- **Before**: 20MB buffer (excessive memory allocation)
- **After**: 5MB buffer (~10x max output size margin)

### Image Handling
Claude Code CLI does not support image transmission via programmatic stdin JSON. Images are converted to text placeholders:
```typescript
// message-filter.ts
`[Image (${sourceType}): ${mediaType} not supported by Claude Code]`
```

### Features
- **No API Key Required**: Works with Claude Code subscription only
- **Streaming Optimized**: Removed readline overhead for faster first response
- **Memory Efficient**: 75% buffer reduction (20MB → 5MB)
- **Tool Filtering**: Cline-only tools automatically disabled

### Limitations
- Process spawn overhead (50-200ms) - inherent CLI architecture limitation
- No image transmission (CLI stdin JSON limitation)
- Linux clipboard paste bugs (requires xclip/wl-clipboard)

## 🔗 Related
- **F12 - Careti CLI**: CLI BYO/LiteLLM 옵션을 동일한 기본값/검증 흐름으로 사용.
- **F05 - Careti Account**: Careti 계정/토큰을 사용하는 provider 설정 시 UI·CLI 모두 동일 데이터 소스를 공유.
