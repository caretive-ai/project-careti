# Project Overview
- Careti: Cline 기반 포크이며, 핵심은 유지하고 careti-src/로 확장합니다.
- 이중 디렉토리: `.agents/` (AI용, 토큰 최적화), `.users/` (사람용, 상세 설명)

# IMPORTANT: 세션 시작 시 필수 작업
**아래 파일들을 반드시 먼저 읽어주세요:**
1. `.agents/context/agents-rules.json` - 프로젝트 핵심 규칙 (SoT)
2. `.agents/context/ai-work-index.yaml` - 작업 유형별 워크플로우 인덱스

필요 시 `.agents/workflows/`에서 관련 워크플로우를 온디맨드로 로드합니다.

# Operations
- Proto 갱신: `npm run protos`, `npm run protos-go` (proto 변경 시 순서대로 실행)
- 컴파일: `npm run compile`
- CLI 컴파일: `npm run compile-cli` (Go 바이너리 빌드)
- 패키지: `npm run package`
- 배포본 리허설: `npm run test:e2e:build`로 `dist/e2e.vsix`를 만들고, 압축을 푼 뒤 `E2E_EXTENSION_PATH=<푼 폴더>/extension npx playwright test`로 E2E를 돌린다. `.vscodeignore`를 고쳤을 때 배포본에 필요한 파일이 빠지지 않았는지 확인하는 방법이다. vsce에서는 `!` 포함 패턴이 제외 패턴보다 항상 우선하므로 포함 패턴을 좁게 쓴다.

## Desktop (Tauri)

Desktop은 Tauri(Rust) + webview-ui(React) + cline-core(Node.js stdio)의 3계층 구조입니다.

### 빌드 순서

```bash
# 1. standalone 빌드 (cline-core.js 생성 — 필수 선행)
npm run compile-standalone
# → dist-standalone/cline-core.js (46MB)
# → scripts/package-standalone.mjs로 패키징 (ripgrep, proto, bins)

# 2. desktop 개발 실행
pkill -f "npm run dev:webview"   # 포트 충돌 방지 (필수)
cd desktop && npm install && npm run tauri dev
# → beforeDevCommand: cd ../webview-ui && PLATFORM=standalone npm run dev
# → Tauri가 node dist-standalone/cline-core.js --stdio 자동 실행
# → main(368x1024) + avatar(300x400) 2개 윈도우

# 3. 프로덕션 빌드
cd desktop && npm run tauri build
# → webview-ui/build/ + Rust 컴파일 → deb/dmg/msi 패키지
```

### 통신 흐름

```
webview → standalonePostMessage(json)
  → Tauri proto_bus_message command
  → node cline-core.js stdin (JSON)
  → stdio-adapter.ts → gRPC handler
  → stdout → Rust BufReader
  → emit("grpc_response") → webview
```

### 주요 파일

| 파일 | 역할 |
|------|------|
| `desktop/src-tauri/src/lib.rs` | Tauri ↔ cline-core 브릿지 |
| `src/standalone/stdio-adapter.ts` | JSON stdio 핸들러 |
| `src/standalone/cline-core.ts` | standalone 엔트리포인트 |
| `desktop/src-tauri/tauri.conf.json` | Tauri 앱 설정 |

### 환경 변수 (개발용 오버라이드)

| 변수 | 기본값 | 설명 |
|------|--------|------|
| `CLINE_CORE_PATH` | `node` | cline-core 실행 바이너리 |
| `CLINE_CORE_SCRIPT` | `dist-standalone/cline-core.js` | cline-core 스크립트 경로 |

### E2E 검증 체크리스트

Desktop 자동 테스트는 미구현. 수동 검증:
1. `npm run compile-standalone` — 빌드 성공, `dist-standalone/cline-core.js` 생성
2. `cd desktop && npm run tauri dev` — Tauri 창 표시
3. 콘솔에서 `[cline-core→Tauri] ... ready` 메시지 확인
4. 메시지 입력 → 응답 표시 (round-trip 검증)
5. 스트리밍 응답 정상 표시
6. 아바타 윈도우 렌더링
7. 워크스페이스 폴더 선택 동작

상세 문서: `desktop/AGENTS.md`, `desktop/.agents/context/`

# Testing (자동 테스트)

## 테스트 명령어
| 명령어 | 설명 |
|--------|------|
| `npm run test:unit` | 백엔드 유닛 테스트 (mocha) |
| `npm run test:careti` | careti-src의 vitest 기반 테스트 (루트 `vitest.config.ts`) |
| `npm run test:webview` | 웹뷰 테스트 (vitest) |
| `npm run test:e2e` | E2E 테스트 (playwright, VS Code 실행) |
| `npm run test:report` | 전체 테스트 실행 및 요약 보고서 |
| `npm run test:report:json` | JSON 형식 테스트 결과 (AI 파싱용) |

## AI 테스트 실행 가이드
1. 코드 변경 후 `npm run test:report:json` 실행
2. JSON 출력에서 `status` 필드 확인 (`pass` 또는 `fail`)
3. 실패 시 `resultsDir` 경로에서 상세 로그 확인

## 주요 테스트 파일 위치
- Proto 변환 테스트: `src/shared/proto-conversions/models/__tests__/`
- API Configuration 테스트: `src/shared/proto-conversions/models/__tests__/api-*.test.ts`
- StateManager 테스트: `src/shared/proto-conversions/models/__tests__/state-manager-api-config.test.ts`
- 웹뷰 테스트: `webview-ui/src/**/__tests__/`

## 현재 테스트 상태 (2026-12-30)
- Unit (mocha): 1071 passing, 177 pending (Windows 로컬 기준)
- Careti (vitest): 75 passing, 10 skipped (제품 변경을 따라오지 못한 테스트 7건은 `STALE` 주석과 함께 skip)
- Webview: 164 passing
- E2E: 12건 (Windows 로컬 통과)

mocha 테스트의 require 훅(`src/test/requires.ts`)은 `@/`·`@careti/` 경로를 `out/`의 컴파일 결과물에서 먼저 찾는다. CI는 유닛 테스트 전에 `out/`을 새로 빌드한다(`npm run ci:build`). 그래서 두 가지를 조심한다.
- 로컬에 오래된 `out/`이 있으면 수정한 소스가 아니라 예전 코드로 테스트가 돈다. 지우거나 `npm run compile-tests`로 다시 만든다.
- `out/`이 있으면 `@/shared/x`(컴파일본)와 `@shared/x`(소스)는 같은 파일이어도 서로 다른 모듈이다. 모듈 상태를 바꾸는 테스트(가짜 fetch, 싱글턴 교체)는 제품 코드와 같은 경로 표기로 가져와야 한다. 다르게 가져오면 로컬(`out/` 없음)에서는 통과하고 CI에서는 실패한다.
- PR 전에 `npm run compile-tests` 뒤 `npm run test:unit`을 한 번 더 돌리면 CI와 같은 조건이 된다.
- CI의 통합 러너(`npm run test:integration`)는 `out/**/*.test.js`를 모두 돌린다. `.mocharc.json`의 `spec`에 없는 테스트(예: `src/services/banner/BannerService.test.ts`)도 여기서 실행되므로, 서비스의 동작을 바꾸면 그 옆의 `*.test.ts`를 직접 돌려 본다.

careti-src 테스트는 작성 방식에 따라 러너가 다르다. chai/sinon 테스트는 `.mocharc.json`의 `spec`에, vitest 테스트는 `vitest.config.ts`의 `include`에 경로가 있어야 실행된다.

# CLI Testing

## 테스트 실행
```bash
cd cli && go test ./e2e/... -v           # 모든 E2E 테스트
cd cli && go test ./e2e/... -v -short    # 빠른 테스트만 (통합 테스트 스킵)
cd cli && go test ./e2e/... -v -run TestInteractive  # 특정 테스트만
```

## 테스트 구조 (cli/e2e/)
| 파일 | 설명 |
|-----|------|
| `helpers_test.go` | 테스트 유틸리티 (바이너리 경로, gRPC 헬퍼 등) |
| `cli_behavior_test.go` | CLI 동작 검증 (플래그, 명령어 구조) |
| `cli_output_test.go` | 출력 형식 검증 |
| `interactive_mode_test.go` | Interactive/Yolo 모드 동작 |
| `start_list_test.go` | 인스턴스 시작/목록 테스트 |

## 주요 테스트 시나리오
- **Interactive 모드**: 스트림 EOF 시 재연결, 프로세스 계속 실행
- **Yolo/Headless 모드**: 완료 후 종료, followup ask를 완료로 처리
- **스트림 재연결**: `handleStateStream`, `handlePartialMessageStream`의 EOF 처리

## 테스트 전제조건
- `npm run compile-cli` 실행 필요
- 통합 테스트는 실행 중인 cline-core 인스턴스 필요 (없으면 skip)

# Conventions
- **항상 한국어로 응답**합니다.
- **사전지식 의존 금지**: 작업 전 위의 필수 파일들을 먼저 읽습니다.
- TDD: Integration 테스트 우선 → 최소 구현 → 리팩터.
- 브랜드/경로/표기 계산은 `careti-src/utils/brand-utils.ts`를 사용합니다.
- `careti-src/`의 로그는 `CaretiLogger`(`careti-src/services/logging/careti-logger.ts`)로 남깁니다. `console.*`를 직접 쓰면 유닛 테스트가 실패합니다. 토큰이나 인증 URL의 쿼리 같은 값은 넘기지 않습니다.

# Work Logs (작업 로그)

작업 로그는 parent의 `docs-work-logs/luke/project-careti/` 폴더에 기록합니다.

## 규칙
- **파일명 형식**: `YYYYMMDD-{번호}-{주제}.md` (예: `20260124-20-opencode-tool-complete-port.md`)
- **폴더 구조**: `todo/`, `doing/`, `done/`
- **날짜 기록**: 각 작업 단계마다 날짜 기록 (일간/주간/월간 요약용)
- **언어**: 한국어 선호

## 참조
- `docs-work-logs/AGENTS.md` - 작업 로그 저장소 가이드
- `docs-work-logs/.agents/context/agents-rules.json` - 상세 규칙

# Boundaries
- 보호 디렉토리(`src/`, `webview-ui/` 등)에 신규 파일 추가 시 파일 상단에 `// CARETI MODIFICATION:` 표기.
- Cline 원본 파일 수정은 최소 침습 원칙(1~3줄)과 `// CARETI MODIFICATION:` 주석을 준수.
- `.cline` 백업 파일 생성 규칙은 **deprecated** (새로 만들지 않음).
- `work-logs`는 사용자가 요청하지 않는 한 언급/수정하지 않습니다.

# Directory Structure (Dual-directory Architecture)
```
.agents/                    # AI용 (영어, 토큰 최적화)
├── context/               # 시스템 규칙 (JSON/YAML)
│   ├── agents-rules.json   # 메인 규칙 파일 (SoT) ← 필수 읽기
│   └── ai-work-index.yaml  # 작업 인덱스 ← 필수 읽기
├── workflows/             # 작업 워크플로우 (온디맨드)
│   └── atoms/             # 재사용 가능한 빌딩 블록
├── skills/
└── hooks/

.users/                     # 사람용 (한국어, 상세)
├── context/               # 프로젝트 컨텍스트 (Markdown)
├── workflows/
├── skills/
└── hooks/

# Source Code Structure
src/                        # Cline 원본 소스 (보호)
careti-src/                 # Careti 전용 확장 소스
cli/                        # Go 기반 CLI (Cline 원본)
cli-careti/                 # Careti CLI의 npm 배포 패키지 (Go 바이너리 + cline-core 번들)
standalone/                 # CLI용 VS Code 스텁 런타임
desktop/                    # Tauri 데스크톱 앱 (독립)
├── src/                   # 프론트엔드 (아바타 UI 등)
├── src-tauri/             # Rust 백엔드
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   └── src/main.rs
├── package.json
└── vite.config.js
```

# Skills
- 표준 경로: `.agents/skills/<skill>/SKILL.md`
- 호환 링크: `.github/skills`, `.claude/skills`
- 사용자가 스킬을 지정하거나 요청이 스킬 설명과 일치하면 해당 스킬을 우선 사용합니다.

# MCP
- MCP 설정은 프로젝트의 표준 설정(브랜드 유틸/설정 파일)을 따릅니다.
- 토큰/비밀정보는 로그/문서에 남기지 않습니다.

# Model List Documentation
- **자동 업데이트**: `npm run models:generate` 실행
- **스크립트**: `careti-scripts/build/generate-support-model-list.js`
