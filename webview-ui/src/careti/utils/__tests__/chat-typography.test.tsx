// 대화 본문의 글자 크기가 에디터 글자 크기를 따르는지 확인한다 (이슈 #13).

import { render, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import UserMessage from "@/components/chat/UserMessage"
import MarkdownBlock from "@/components/common/MarkdownBlock"
import { CHAT_FONT_SIZE } from "../chat-typography"

vi.mock("@/careti/utils/i18n", () => ({
	t: (key: string) => key,
}))

vi.mock("@/services/grpc-client", () => ({
	FileServiceClient: {
		ifFileExistsRelativePath: vi.fn().mockResolvedValue({ value: false }),
		openFileRelativePath: vi.fn(),
	},
	StateServiceClient: {
		togglePlanActModeProto: vi.fn(),
	},
	CheckpointsServiceClient: {
		checkpointRestore: vi.fn(),
	},
}))

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		mode: "act",
		checkpointManagerErrorMessage: undefined,
	}),
}))

const compact = (css: string) => css.replace(/\s+/g, "")

function injectedCss(): string {
	return compact(
		Array.from(document.querySelectorAll("style"))
			.map((style) => style.textContent ?? "")
			.join("\n"),
	)
}

describe("대화 본문 글자 크기 (#13)", () => {
	it("에디터 글자 크기를 먼저 쓰고, 없으면 UI 글자 크기로 돌아간다", () => {
		expect(CHAT_FONT_SIZE).toBe("var(--vscode-editor-font-size, var(--vscode-font-size, 13px))")
	})

	it("어시스턴트 본문(마크다운)과 표가 그 크기를 쓴다", async () => {
		const { container } = render(<MarkdownBlock markdown={"본문 한 줄"} />)
		await waitFor(() => expect(container.textContent).toContain("본문 한 줄"))

		const css = injectedCss()
		expect(css).toContain(`font-size:${compact(CHAT_FONT_SIZE)}`)
		// UI 글자 크기(13px)로 고정하던 예전 선언이 남아 있으면 안 된다.
		expect(css).not.toContain("font-size:var(--vscode-font-size,13px)")
	})

	it("사용자 메시지도 같은 크기를 쓴다", () => {
		const { getByText } = render(<UserMessage text="사용자 메시지" />)

		const bubble = getByText("사용자 메시지").closest("div") as HTMLDivElement
		expect(bubble.style.fontSize).toBe(CHAT_FONT_SIZE)
	})
})
