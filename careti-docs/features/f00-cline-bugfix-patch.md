# F00 - Cline Bugfix & Patch

**상태**: ✅ 진행 중  
**영향 범위**: Backend, Terminal, System Integration  
**우선순위**: 🔴 High

---

## 📋 개요

Cline 원본 코드에서 발견된 버그나 Careti 환경에서 발생하는 문제를 해결하기 위한 패치 모음입니다.  
Careti은 Cline의 기능을 100% 호환하면서도, 안정성과 브랜딩 일관성을 위해 필요한 최소한의 수정을 가합니다.

## 🛠️ 패치 목록

### 1. Terminal 안정화 & 브랜딩 복구 (Linux Shell Integration)
Linux + Shell Integration 조합에서 `executeCommandTool` 명령이 종료되지 않거나(hang), 터미널이 `Cline` 이름/아이콘으로 표시되는 문제를 수정했습니다.

- **문제점**: Linux 환경에서 Shell Integration 스트림이 닫히지 않아 명령 수행이 멈추는 현상, CLI 터미널이 Cline 브랜딩으로 노출됨.
- **해결책**:
  - **터미널 스트림 타임아웃**: 출력이 5초 동안 없으면(`STREAM_IDLE_TIMEOUT`) 명령이 끝났는지 확인한다.
    - 명령이 띄운 프로세스가 셸 아래에 아직 있으면 **계속 기다린다**(조용히 오래 도는 타입체크·설치·빌드).
    - 없으면 종료 신호만 오지 않은 것으로 보고 강제 완료 처리한다(이 패치의 원래 목적). 프로세스를 조회할 수 없을 때도 강제 완료한다.
    - 명령 실행 전부터 터미널에 떠 있던 백그라운드 프로세스는 세지 않는다.
    - Linux는 `/proc`, macOS는 `ps`로 조회한다. **Windows는 조회하지 않고 종료 신호를 믿고 기다린다**(PowerShell 명령은 셸 안에서 실행되는 것이 많아 자식 프로세스로 가릴 수 없고, 종료 신호가 정상 동작한다).
    - 2026-12-25 이전에는 출력이 5초 없으면 무조건 완료로 처리해, 실행 중인 명령이 `Command executed`로 보고되고 이후 출력이 버려졌다.
  - **브랜딩 일관성**: `TerminalRegistry`/`executeCommandInTerminal`에서 Careti 이름/아이콘 사용 강제.

### 2. 도구 승인/Ask 동시성 (Fix: `Current ask promise was ignored`)
아래 형태로 표면화되는 레이스/경합을 완화합니다:
`Error executing <tool>: Current ask promise was ignored` (예: `read_file`, `write_to_file`, `ask_followup_question`, `execute_command`).

- **증상**:
  - 도구 승인(approval) 프롬프트 및 기타 ask가 간헐적으로 실패(사용자 입장에서는 UI가 정상인데도 오류로 종료).
  - 도구 실패가 연쇄되며 다른 도구/디프 편집 흐름까지 깨질 수 있음.
- **원인(Cline-compat 레이어)**:
  - 기존 `Task.ask()`가 “현재 ask 유효성” 판정에 범용 메시지 타임스탬프(`lastMessageTs`)를 사용 → ask 대기 중 `say()`가 끼면 ask가 무효화될 수 있음.
  - 타임스탬프를 분리해도, *실제 concurrent ask*(첫 ask 응답 대기 중 두 번째 ask 시작)가 발생하면 여전히 한쪽이 ignored로 종료될 수 있음(툴 체인/취소-재개 흐름 등).
- **해결(Careti 우선 적용)**:
  - **ask 유효성 분리**: `lastAskTs`를 도입하고 ask 유효성 판정에 사용(= `say()`로 ask가 무효화되지 않도록).
  - **ask 직렬화(큐/뮤텍스)**: `partial=true`(스트리밍 UI 업데이트) 예외를 제외하고, non-partial ask는 1개만 in-flight가 되도록 직렬화.
  - **abort 안전성**: abort 시 ask 대기가 즉시 종료되어 락이 해제되도록 보완(교착 방지).
  - **보조 완화**: 비병렬 모드에서 complete tool 연쇄 실행 경합을 줄이기 위해 complete-tool 경로에서 `didAlreadyUseTool`을 더 이르게 설정.

### 3. Cline과 동시 설치(공존) 시 활성화 실패 (Command ID 충돌)
Careti와 Cline을 동시에 설치했을 때 아래 오류로 Cline 활성화가 실패할 수 있습니다:
`Activating extension 'saoudrizwan.claude-dev' failed: command 'cline.plusButtonClicked' already exists.`

- **원인**: Careti가 Cline과 동일한 전역 command ID(예: `cline.plusButtonClicked`)를 등록하고 있었고, VS Code는 command ID가 전역 유니크여야 함.
- **해결**: Careti command를 확장 ID prefix로 네임스페이스 분리 (예: `caretive.careti.plusButtonClicked`).
- **주의**:
  - Careti의 기존 `cline.*` command ID를 직접 참조하던 사용자 커스텀 키바인딩/자동화가 있다면 업데이트가 필요.
  - 내장 keybindings/menus는 함께 갱신됨.

### 4. 명령 실행 대기와 "실행 중 진행" 질문 (command_output)
`execute_command`와 `attempt_completion`의 명령은 Cline 원래 동작대로 **명령이 끝날 때까지 기다린 뒤** 결과를 돌려줍니다.

- **증상(수정 전)**:
  - 명령이 끝난 뒤 사용자가 입력한 메시지가 처리되지 않음("메시지가 씹힘").
  - 이를 피하려고 넣었던 자동 진행(`autoContinueOnOutput`, 첫 출력 직후 또는 1초 뒤 진행) 때문에 모델이 최종 출력 대신 "아직 실행 중"만 받음.
- **원인**:
  - Cline 원본은 출력 조각마다 `command_output` 질문을 새로 띄우고, 앞선 질문은 무시(ignored)되게 둔다.
  - 패치 2의 ask 직렬화 아래에서는 앞선 질문이 무시되지 않는다. 두 번째 조각부터는 뮤텍스에 줄을 서고, 명령이 끝나도 첫 질문이 응답을 기다리며 뮤텍스를 쥐고 있어 **이후의 모든 질문이 시작되지 못한다**.
- **해결**:
  - `command_output` 질문은 **한 번에 하나만** 둔다. 대기 중에 나온 출력은 그 질문의 본문에 덧붙인다.
  - 명령이 끝나거나(completed/error) 제한 시간으로 돌아갈 때 대기 중인 질문을 "실행 중 진행" 응답으로 **반드시 푼 뒤** 일반 출력 메시지로 바꾼다. 질문이 메시지로 등록되는 도중에 명령이 끝난 경우에도 등록을 기다렸다가 푼다.
  - 두 도구 핸들러는 `autoContinueOnOutput`을 넘기지 않는다(Cline 원본과 같은 호출).
- **유지되는 동작**:
  - 사용자가 "실행 중 진행"을 누르면 "아직 실행 중" 결과로 바로 돌아간다. 자동 승인된 명령이 30초 넘게 돌면 알림이 뜬다.
  - Shell Integration 미지원 시 3초 폴백은 그대로다. 출력이 없는 동안의 판정은 패치 1을 따른다. 따라서 **끝나지 않는 명령(개발 서버 등)은 출력이 없어도 자동으로 넘어가지 않고**, 사용자가 "실행 중 진행"을 눌러야 한다. 남은 한계: Linux·macOS에서 셸 내장 명령만으로 5초 넘게 출력 없이 도는 경우는 여전히 완료로 판정된다.

### 5. CLI 설치 확인이 프로세스를 반복 실행 (이슈 #28, 높은 CPU 사용)
웰컴 화면의 CLI 배너와 설정 화면이 1.5초마다 CLI 설치 여부를 묻고, 그때마다 `careti version`과 `cline version`을 셸로 실행했습니다. CLI를 설치하지 않은 사용자는 화면이 떠 있는 동안 초당 한 번꼴로 프로세스가 실행됐습니다.

- **해결**(`careti-src/core/task/cli-installation-check.ts`):
  - 먼저 실행 파일이 있는지를 파일 시스템에서 봅니다(PATH와 원본이 살펴보던 설치 위치). **없으면 프로세스를 실행하지 않고** 미설치로 답합니다.
  - 있으면 한 번 실행해 확인하고 결과를 10분 동안 기억합니다. 미설치 판정은 5초 동안 기억하므로, 설치 직후 5초 안에 화면에 반영됩니다.
  - 동시에 들어온 확인은 하나로 묶습니다.
  - 웹뷰는 화면이 보이지 않을 때 묻지 않습니다.
- **수정 파일**: `src/core/controller/state/checkCliInstallation.ts`(확인기 호출), `src/utils/cli-detector.ts`(설치 위치 목록 내보내기), `CliInstallBanner.tsx`, `FeatureSettingsSection.tsx`.
- 이슈 보고자의 CPU 프로파일은 받지 못했습니다. 이 수정이 그 사례의 원인을 없앴는지는 확인되지 않았습니다.

### 6. (추가될 버그픽스 공간)
- *추후 Cline 원본의 버그나 호환성 문제가 발견되면 이곳에 기록합니다.*

---

## 🏗 수정 파일 (Code Scope)

| 영역 | 파일 | 변경 요약 |
| --- | --- | --- |
| **Terminal** | `src/integrations/terminal/TerminalProcess.ts` | `STREAM_IDLE_TIMEOUT` 도입. 출력이 끊기면 `careti-src`의 종료 판정을 호출. |
| **Terminal** | `src/integrations/terminal/TerminalRegistry.ts` | `getTerminalBranding()` 도입, `initialize(context)`에서 displayName/아이콘 경로 캐시. |
| **Terminal** | `src/hosts/vscode/hostbridge/workspace/executeCommandInTerminal.ts` | ad-hoc 터미널 생성 시에도 `getTerminalBranding()` 사용. |
| **Main** | `src/extension.ts` | activate 초기에 `TerminalRegistry.initialize(context)` 호출. |
| **Utils** | `careti-src/utils/brand-utils.ts` | dist/CLI 경로에서도 `package.json`을 찾도록 다중 후보 경로 탐색. |
| **Task** | `src/core/task/TaskState.ts` | `lastAskTs` 추가(ask 유효성 판정에서 `say()`와 분리). |
| **Task** | `src/core/task/index.ts` | ask 뮤텍스로 직렬화, abort-safe 대기, `lastAskTs` 기반 유효성 판정. |
| **Task** | `src/core/task/ToolExecutor.ts` | 비병렬 모드에서 complete tool 경합 완화(`didAlreadyUseTool` 선설정). |
| **Tests** | `src/core/task/__tests__/TaskAskConcurrency.test.ts` | ask/say 경합 및 ask 직렬화 회귀 테스트. |
| **Task** | `careti-src/core/task/command-output-ask.ts` | `command_output` 질문을 하나만 두고, 출력 덧붙이기와 명령 종료 시 해제를 담당. |
| **Task** | `src/core/task/index.ts` (`executeCommandTool`) | 위 구현 호출(질문/덧붙이기/해제), 타임아웃 복귀 시에도 해제. |
| **Task** | `src/core/task/tools/handlers/ExecuteCommandToolHandler.ts`, `AttemptCompletionHandler.ts` | `autoContinueOnOutput` 전달 제거(Cline 원본 호출로 복원). |
| **Tests** | `careti-src/core/task/__tests__/command-execution-wait.test.ts` | 명령 대기, 질문 해제, 출력 덧붙이기, 타임아웃·진행·취소 회귀 테스트. |
| **Tests** | `src/test/e2e/command.test.ts` | 실제 VS Code 터미널에서 3초 걸리는 명령, 8초 동안 출력이 없는 명령의 완료 결과가 모델에 전달되는지 확인. |
| **Terminal** | `careti-src/integrations/terminal/quiet-command.ts` | 출력이 끊긴 명령의 종료 판정(자식 프로세스 조회, 스트림 읽기). |
| **Tests** | `careti-src/integrations/terminal/__tests__/quiet-command.test.ts` | 종료 판정 회귀 테스트. |
| **VS Code** | `package.json` | `contributes.commands` + menus + keybindings의 `cline.*` → `caretive.careti.*` 변경. |
| **VS Code** | `src/registry.ts` | command prefix를 `${publisher}.${name}`로 사용해 Cline과 충돌 방지. |
| **Dev** | `src/dev/commands/tasks.ts` | dev command ID를 `caretive.careti.dev.*`로 변경. |
| **Tests** | `src/test/extension.test.ts` | plus 버튼 command를 `${publisher}.${name}.plusButtonClicked`로 실행. |
| **UI** | `src/core/controller/ui/openWalkthrough.ts` | 현재 extension id 기반으로 `CaretWalkthrough` 열기. |

---

## ✅ 검증 항목

1. **Linux (Shell Integration 지원)**
   - VS Code Dev Host에서 Careti에게 `node -v`, `npm -v` 요청.
   - 명령이 끝난 뒤 5초 내 `TerminalProcess`가 `continue` 이벤트를 emit하고 Task가 unblock 되는지 확인.
   - `sleep 10 && echo done`처럼 5초 넘게 출력이 없는 명령을 실행해, 끝난 뒤의 출력(`done`)이 결과에 들어가는지 확인.
2. **Linux (Shell Integration 미지원 / Cursor 등)**
   - fallback 분기(`terminal.sendText`)가 실행되고 3초 뒤 자동 continue 되는지 확인.
3. **브랜딩**
   - CLI 설치 배너와 VS Code 터미널 제목이 `"Careti"` + `robot_panel_light/dark.png`로 표시되는지 스크린샷 저장.
4. **Regression**
   - `npm run package:release` → 설치 후 `HostProvider.workspace.executeCommandInTerminal` 호출 경로 로그에 `success: true` 확인.
5. **Ask 동시성**
   - 승인 프롬프트가 필요한 도구(예: `read_file`)를 반복 실행하고 `Current ask promise was ignored`가 더 이상 발생하지 않는지 확인.
6. **명령 실행 대기**
   - 3초 넘게 걸리는 명령을 실행시키고, 도구 결과가 `Command executed`와 최종 출력으로 돌아오는지 확인.
   - 명령이 끝난 뒤 바로 메시지를 보내 정상 처리되는지 확인(질문이 남아 막히지 않아야 함).
7. **동시 설치(공존)**
   - Careti + Cline 동시 설치 후, 어느 쪽도 command ID 중복으로 활성화 실패하지 않는지 확인.

---

## 📎 참고

- 머징 표준 가이드의 **Backend Critical Files** 목록에 해당 파일 3종(TerminalRegistry / TerminalProcess / executeCommandInTerminal)이 추가됨.
- 머징 실행 마스터 플랜 Phase 4.T 항목과 연동되어, 다음 라운드에서도 자동으로 체크되도록 했다.
- upstream(Cline) 관점에서는 “ask 동시성” 이슈가 재현된다면 askId 매칭 또는 ask 큐(직렬화)가 가장 안전한 해결 방향임.
