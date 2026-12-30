// 아바타가 본문 폭을 계속 차지하지 않는지 확인한다 (이슈 #13).

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import PersonaMessageLayout from "../PersonaMessageLayout"

describe("PersonaMessageLayout (#13)", () => {
	it("아바타를 왼쪽에 띄우고 본문은 일반 블록으로 둔다", () => {
		render(
			<PersonaMessageLayout avatar={<img alt="persona" data-testid="avatar" />}>
				<p data-testid="body">본문</p>
			</PersonaMessageLayout>,
		)

		const layout = screen.getByTestId("persona-message-layout")
		const slot = screen.getByTestId("persona-message-avatar")
		const body = screen.getByTestId("body")

		// 띄운 아바타는 자기 높이만큼만 본문을 밀어내고, 그 아래 줄은 전체 폭을 쓴다.
		expect(slot.style.float).toBe("left")
		expect(slot).toContainElement(screen.getByTestId("avatar"))
		// 본문이 한두 줄이어도 행 높이가 아바타보다 작아지지 않는다.
		expect(layout.style.display).toBe("flow-root")
		// 본문이 flex 칸에 갇히면 아바타 폭만큼의 여백이 끝까지 남는다.
		expect(body.parentElement).toBe(layout)
		expect(slot.nextElementSibling).toBe(body)
	})

	it("목록과 코드 블록이 아바타와 겹치지 않게 하는 클래스를 단다", () => {
		render(
			<PersonaMessageLayout avatar={<img alt="persona" />}>
				<p>본문</p>
			</PersonaMessageLayout>,
		)

		expect(screen.getByTestId("persona-message-layout")).toHaveClass("careti-persona-message")
	})

	it("아바타가 없으면 본문만 그대로 그린다", () => {
		const { container } = render(
			<PersonaMessageLayout avatar={null}>
				<p data-testid="body">본문</p>
			</PersonaMessageLayout>,
		)

		expect(screen.queryByTestId("persona-message-avatar")).toBeNull()
		expect(screen.queryByTestId("persona-message-layout")).toBeNull()
		expect(screen.getByTestId("body").parentElement).toBe(container)
	})
})
