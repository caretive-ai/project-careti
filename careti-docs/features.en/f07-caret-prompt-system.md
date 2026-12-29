# F07 - Careti Prompt System

**Status**: ✅ Phase 4 complete | **Scope**: Core prompt + settings | **Priority**: 🔴 High

## 📋 Overview
JSON-driven system prompts plus a hybrid architecture that delivers **Chatbot/Agent** modes. Replaces hardcoded prompts with structured JSON while keeping Cline’s tooling intact.

## 🆚 Improvements vs Cline
| Area | Cline | Careti |
| --- | --- | --- |
| Prompt management | Hardcoded `system.ts` strings | JSON configs in `careti-src/core/prompts/json/` |
| Modes | Plan/Act (technical) | **Chatbot/Agent** (UX-focused) |
| Tool control | Limited | **Granular**: Chatbot blocks write/execute tools |
| Terminology | Fixed Plan/Act | Runtime replacement to Chatbot/Agent terminology |

## 🏗 Code Scope
- **Core switch**: `src/core/prompts/system-prompt/index.ts` branches to `CaretiPromptWrapper` when `modeSystem === "careti"`; otherwise returns Cline registry prompt.
- **Careti modules**: `careti-src/core/prompts/CaretiPromptWrapper.ts`, `careti-src/core/modes/CaretiModeManager.ts`, `careti-src/core/prompts/system/adapters/CaretiJsonAdapter.ts` (JSON parsing + terminology replacement).
- **Chatbot tool policy**: `careti-src/core/modes/chatbot-tool-policy.ts`, shared by the prompt and by the tool executor (`src/core/task/ToolExecutor.ts`).
- **Template values**: `careti-src/core/prompts/system/template-vars.ts` builds the real environment values for `{{...}}` placeholders.
- **JSON resources**: `careti-src/core/prompts/json/AGENT_BEHAVIOR_DIRECTIVES.json`, `CHATBOT_BEHAVIOR_DIRECTIVES.json`, `CARET_SYSTEM_INFO.json`.
- **Init guard**: `src/common.ts` must call `JsonTemplateLoader.initialize(<extension>/careti-src/core/prompts/sections)` right after `StateManager.initialize` (avoids “JsonTemplateLoader has not been initialized”).

## 🤖 Chatbot vs Agent
- **Chatbot mode** (read-only): allows `read_file`, `list_files`, `search_files`, `ask_followup_question`, `web_fetch`; blocks `write_to_file`, `execute_command`.
- **Agent mode**: all tools enabled.
- Tool enforcement has two layers that share one list (`chatbot-tool-policy.ts`):
  1. **Prompt**: in Chatbot mode only `read_file`, `list_files`, `search_files`, `list_code_definition_names`, `ask_followup_question`, `web_fetch`, `attempt_completion` are described to the model.
  2. **Execution**: `ToolExecutor` checks the same policy right before running a tool. A disallowed tool is not run, and the model and the user get an error asking to switch to AGENT mode. Partial (streaming) requests are rejected too.
- Execution also allows tools that are not advertised but are requested by the system or by a user slash command and do not change the workspace: `summarize_task`, `condense`, `new_task`, `report_bug`, `plan_mode_respond`, `act_mode_respond`, `focus_chain`. Blocking them would break automatic summarization and `/newtask`, `/smol`, `/reportbug` in Chatbot mode.
- The restriction applies only to the Chatbot mode of the Careti mode system. Agent mode and the Cline mode system are unaffected.
- Before 2026-12-30 only the prompt layer existed, so a command requested by the model in Chatbot mode was still executed.

## 🌍 Environment Values and Placeholders
- `{{working_dir}}` is the workspace path (`context.cwd`), not the extension host's working directory. `{{shell}}` comes from `getShell()`, `{{home_dir}}` from `os.homedir()`.
- `{{os}}` is a readable OS name: `os.version()` on Windows, `os-name` elsewhere (`os-name` blocks about 0.7 seconds per call on Windows).
- `{{workspace_roots}}` lists root names and paths when there is more than one root. `{{mcp_servers_list}}` lists connected MCP servers with their tools and resources in the same format as Cline's MCP component.
- A section with `"conditional"` is included only while that condition holds: `mcp_servers_available`, `multi_root_workspace`.
- Placeholders inside the tool descriptions taken from Cline (`{{CWD}}`, `{{MULTI_ROOT_HINT}}`, browser size, ...) are resolved with the same values as Cline.
- The skill list is added in Agent mode with the same component as the Cline prompt (`commands.ts`). Chatbot mode cannot use MCP tools or skills, so it gets no list, only a notice when MCP servers are connected.
- Before 2026-12-30 the working directory was `process.cwd()`, the shell was the `SHELL` variable (or `/bin/bash`), the MCP list was fixed to "No MCP servers currently connected", and `{{CWD}}` in tool descriptions reached the model unresolved.

## 🔧 Hybrid Architecture
- **JSON**: behavior directives/system info (easy to edit, localized terminology).
- **Cline code**: tool prompts from `PromptBuilder.getToolsPrompts` reused; filtered per mode.
- **Terminology replacement** (`CaretiJsonAdapter`): replaces PLAN/ACT with CHATBOT/AGENT inside tool descriptions so users only see Careti wording.

## 🛡️ Cline Independence
- When `StateManager.setMode("cline")`, Cline registry is used directly; CaretiPromptWrapper is not touched. 
- Careti prompt code resides in `careti-src/` with no upstream dependency.

## 🚀 Usage
- Mode switch handled via settings/ExtensionState; current mode metadata stored with each task.
- Chatbot mode for safe analysis/conversation; Agent mode for full execution.

## 💡 Benefits
- Structured, editable prompts without touching Cline core. 
- Safer default (Chatbot) with explicit escalation to Agent. 
- Terminology matches UX while preserving backend logic.
