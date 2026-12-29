# F00 - Cline Bugfix & Patch

**Status**: ✅ In progress  
**Scope**: Backend, Terminal, System Integration  
**Priority**: 🔴 High

---

## 📋 Overview

A collection of fixes for issues found in upstream Cline or surfaced in the Careti environment. Careti keeps full compatibility with Cline while applying the minimal patches required for stability and branding consistency.

## 🛠️ Patch List

### 1. Terminal Stability & Branding (Linux Shell Integration)
Fixes the case where `executeCommandTool` hangs or shows the terminal with the `Cline` name/icon when Shell Integration is enabled on Linux.

- **Issues**: Shell Integration streams sometimes never close (commands hang); terminal branding falls back to Cline.
- **Fixes**:
  - **Stream timeout**: when there is no output for 5 seconds (`STREAM_IDLE_TIMEOUT`), check whether the command has ended.
    - If a process started by the command is still running under the shell, **keep waiting** (quiet long-running type checks, installs, builds).
    - If not, assume only the end signal is missing and force-complete (the original purpose of this patch). Also force-complete when processes cannot be inspected.
    - Background processes that were already running in the terminal before the command are not counted.
    - Linux uses `/proc`, macOS uses `ps`. **Windows does not inspect processes and trusts the end signal** (many PowerShell commands run inside the shell, so child processes cannot tell them apart, and the end signal works).
    - Before 2026-12-25, 5 seconds without output always meant completion, so running commands were reported as `Command executed` and their later output was dropped.
  - **Branding**: enforce Careti name/icon through `TerminalRegistry` and `executeCommandInTerminal`.

### 2. Tool Approval / Ask Concurrency (Fix: `Current ask promise was ignored`)
Fixes a recurring race that can surface as:
`Error executing <tool>: Current ask promise was ignored` (e.g., `read_file`, `write_to_file`, `ask_followup_question`, `execute_command`).

- **Symptoms**:
  - Tool approval prompts (and other asks) intermittently fail even though the UI is responsive.
  - Failures can cascade into unrelated tool failures (e.g., diff editor being reverted/closed).
- **Root causes (Cline-compat layer)**:
  - `Task.ask()` previously used a generic message timestamp (`lastMessageTs`) to decide whether an ask is still valid; any `say()` during an active ask could invalidate the ask.
  - Even after separating the timestamp, *true concurrent asks* (two asks started before the first completes) can still happen via tool chaining or cancellation/resume flows.
- **Fixes (Careti-first)**:
  - **Decouple ask validity from `say()`**: introduce `lastAskTs` and use it for ask validity checks.
  - **Serialize asks (queue/mutex)**: ensure only one non-partial ask can be in-flight at a time (partial streaming UI updates are excluded).
  - **Abort-safe waiting**: ensure waiting asks can exit promptly on abort to avoid deadlocks.
  - **Secondary hardening**: reduce non-parallel tool chaining races by marking `didAlreadyUseTool` earlier in the complete-tool path.

### 3. Extension Coexistence with Cline (Command ID Collision)
Fixes a VS Code activation failure when both Careti and Cline are installed:
`Activating extension 'saoudrizwan.claude-dev' failed: command 'cline.plusButtonClicked' already exists.`

- **Root cause**: Careti was registering the same global command IDs as Cline (e.g., `cline.plusButtonClicked`), and VS Code requires command IDs to be unique across extensions.
- **Fix**: namespace Careti commands under the extension id prefix, e.g. `caretive.careti.plusButtonClicked`.
- **Notes**:
  - This is a breaking change for any user-defined keybindings or automation referencing the old `cline.*` command IDs in Careti.
  - Built-in keybindings/menus were updated accordingly.

### 4. Waiting for Commands and the "Proceed While Running" Ask (command_output)
Commands run by `execute_command` and `attempt_completion` **wait until the command finishes** before returning a result, as in upstream Cline.

- **Symptoms (before the fix)**:
  - A message typed after a command finished was not processed ("message swallowed").
  - The auto-continue workaround (`autoContinueOnOutput`: continue right after the first output or after 1 second) made the model receive "still running" instead of the final output.
- **Cause**:
  - Upstream Cline raises a new `command_output` ask for every output chunk and lets the previous ask be ignored.
  - Under the ask serialization of patch 2, the previous ask is not ignored. Later chunks queue on the mutex, and when the command finishes the first ask keeps holding the mutex while waiting for a response, so **no later ask can start**.
- **Fix**:
  - Keep **at most one** `command_output` ask. Output that arrives while it waits is appended to that ask's text.
  - When the command completes, errors, or returns on timeout, the waiting ask is **always released** with a "proceed" response and then turned into a plain output message. If the command ends while the ask is still being registered, the release waits for the registration.
  - Both tool handlers no longer pass `autoContinueOnOutput` (same call as upstream Cline).
- **Unchanged behavior**:
  - Clicking "Proceed While Running" returns immediately with a "still running" result. An auto-approved command running for more than 30 seconds triggers a notification.
  - The 3-second fallback without shell integration remains. Silent periods follow patch 1. As a result, **a command that never ends (a dev server, for example) no longer moves on automatically when it is silent**; the user must click "Proceed While Running". Remaining limitation: on Linux and macOS, a command that runs only shell builtins silently for more than 5 seconds is still treated as completed.

### 5. CLI Install Check Spawned Processes Repeatedly (Issue #28, High CPU)
The CLI banner on the welcome view and the settings view asked for the CLI install status every 1.5 seconds, and each time `careti version` and `cline version` were run through a shell. For users without the CLI, a process was spawned about once per second while those views were open.

- **Fix** (`careti-src/core/task/cli-installation-check.ts`):
  - First look for the executable on the file system (PATH and the install locations the original code checked). **If it is not there, answer "not installed" without spawning a process.**
  - If it is there, run it once to confirm and remember the result for 10 minutes. A "not installed" result is remembered for 5 seconds, so a fresh install shows up within 5 seconds.
  - Concurrent checks share one lookup.
  - The webview does not ask while it is not visible.
- **Files**: `src/core/controller/state/checkCliInstallation.ts` (calls the checker), `src/utils/cli-detector.ts` (exports the install locations), `CliInstallBanner.tsx`, `FeatureSettingsSection.tsx`.
- The reporter's CPU profile was not available, so it is not confirmed that this removes the cause of that report.

### 6. Future Bugfix Slot
- Reserved for future Cline upstream or compatibility fixes.

---

## 🏗 Code Scope

| Area | File | Change Summary |
| --- | --- | --- |
| **Terminal** | `src/integrations/terminal/TerminalProcess.ts` | Introduced `STREAM_IDLE_TIMEOUT`; calls the end decision in `careti-src` when output stops. |
| **Terminal** | `src/integrations/terminal/TerminalRegistry.ts` | Introduced `getTerminalBranding()`, caches display name/icon in `initialize(context)`. |
| **Terminal** | `src/hosts/vscode/hostbridge/workspace/executeCommandInTerminal.ts` | Uses `getTerminalBranding()` for ad-hoc terminal creation. |
| **Main** | `src/extension.ts` | Calls `TerminalRegistry.initialize(context)` during activation. |
| **Utils** | `careti-src/utils/brand-utils.ts` | Searches multiple candidate paths so `package.json` is found in dist/CLI builds. |
| **Task** | `src/core/task/TaskState.ts` | Adds `lastAskTs` for ask validity tracking (decoupled from `say()`). |
| **Task** | `src/core/task/index.ts` | Serializes asks with a mutex; abort-safe ask waiting; uses `lastAskTs` for validity. |
| **Task** | `src/core/task/ToolExecutor.ts` | Harden non-parallel execution by pre-marking `didAlreadyUseTool` before complete-tool execution. |
| **Tests** | `src/core/task/__tests__/TaskAskConcurrency.test.ts` | Regression tests for ask/say concurrency and sequential ask behavior. |
| **Task** | `careti-src/core/task/command-output-ask.ts` | Keeps a single `command_output` ask; appends output and releases the ask when the command ends. |
| **Task** | `src/core/task/index.ts` (`executeCommandTool`) | Calls the implementation above (ask/append/release); also releases on timeout. |
| **Task** | `src/core/task/tools/handlers/ExecuteCommandToolHandler.ts`, `AttemptCompletionHandler.ts` | Stop passing `autoContinueOnOutput` (restored to the upstream call). |
| **Tests** | `careti-src/core/task/__tests__/command-execution-wait.test.ts` | Regression tests for waiting, ask release, output append, timeout, proceed and cancel. |
| **Tests** | `src/test/e2e/command.test.ts` | Checks in a real VS Code terminal that the final result reaches the model for a 3-second command and for a command that is silent for 8 seconds. |
| **Terminal** | `careti-src/integrations/terminal/quiet-command.ts` | Decides whether a silent command has ended (child process lookup, stream reading). |
| **Tests** | `careti-src/integrations/terminal/__tests__/quiet-command.test.ts` | Regression tests for the end decision. |
| **VS Code** | `package.json` | Renames `contributes.commands` + menus + keybindings from `cline.*` → `caretive.careti.*`. |
| **VS Code** | `src/registry.ts` | Uses `${publisher}.${name}` as command prefix to avoid Cline collisions. |
| **Dev** | `src/dev/commands/tasks.ts` | Renames dev command IDs to `caretive.careti.dev.*`. |
| **Tests** | `src/test/extension.test.ts` | Executes the plus-button command via `${publisher}.${name}.plusButtonClicked`. |
| **UI** | `src/core/controller/ui/openWalkthrough.ts` | Opens `CaretWalkthrough` using the current extension id. |

---

## ✅ Validation Checklist

1. **Linux (with Shell Integration)**  
   - From VS Code dev host, ask Careti to run `node -v`, `npm -v`.  
   - Ensure `TerminalProcess` emits `continue` within ~5 seconds after the command ends and the task unblocks.
   - Run a command that is silent for more than 5 seconds (e.g. `sleep 10 && echo done`) and confirm the output printed at the end (`done`) is in the result.
2. **Linux (without Shell Integration / Cursor, etc.)**  
   - Confirm fallback branch (`terminal.sendText`) runs and auto-continues after ~3 seconds.
3. **Branding**  
   - CLI install banner and VS Code terminal title show `"Careti"` with `robot_panel_light/dark.png` icons; capture screenshots.
4. **Regression**  
   - After `npm run package:release`, install the VSIX and confirm `HostProvider.workspace.executeCommandInTerminal` logs `success: true`.
5. **Ask Concurrency**  
   - Trigger tool approval prompts repeatedly (e.g., `read_file` requiring approval) and confirm no `Current ask promise was ignored` errors.
6. **Waiting for Commands**  
   - Run a command that takes more than 3 seconds and confirm the tool result contains `Command executed` and the final output.
   - Send a message right after the command finishes and confirm it is processed (no leftover ask blocking it).
7. **Coexistence**  
   - Install both extensions (Careti + Cline) and confirm neither fails activation due to duplicate command IDs.

---

## 📎 Notes

- These three files (TerminalRegistry / TerminalProcess / executeCommandInTerminal) are now part of the **Backend Critical Files** list in the merge standard guide.
- Linked to Phase 4.T of the merge execution master plan so future merge rounds re-check them automatically.
- For upstream Cline, the “ask concurrency” patch should be considered carefully: the most robust design is an askId-based matching or an explicit ask queue to prevent concurrent asks.
