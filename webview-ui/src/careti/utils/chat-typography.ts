/**
 * 대화 본문(어시스턴트 마크다운, 사용자 메시지)의 글자 크기.
 *
 * 입력창과 코드 블록은 이미 에디터 글자 크기(`editor.fontSize`)를 쓴다. 본문만 UI 글자 크기(13px 고정)를
 * 쓰면 에디터 글자를 키운 사용자에게 대화만 작게 보인다. 그래서 본문도 에디터 글자 크기를 따르게 한다.
 * 에디터 변수가 없는 환경(데스크톱 앱 등)에서는 UI 글자 크기로 돌아간다.
 */
export const CHAT_FONT_SIZE = "var(--vscode-editor-font-size, var(--vscode-font-size, 13px))"
