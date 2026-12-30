import type React from "react"
import { CHAT_FONT_SIZE } from "../utils/chat-typography"
import "./PersonaMessageLayout.css"

interface PersonaMessageLayoutProps {
	/** 본문 왼쪽 위에 둘 아바타. 없으면 본문만 그대로 그린다. */
	avatar?: React.ReactNode
	children: React.ReactNode
}

/**
 * 페르소나 아바타와 대화 본문을 함께 놓는 틀.
 *
 * 아바타를 왼쪽에 띄운다(float). 본문은 아바타 높이만큼만 좁아지고, 그 아래 줄부터는 전체 폭을 쓴다.
 * 아바타와 본문을 flex 두 칸으로 나누면 아바타 폭만큼의 여백이 본문 끝까지 남아 줄바꿈이 늘어난다.
 *
 * 본문(문단)은 이 틀의 바로 아래에 일반 블록으로 있어야 한다. 사이에 `overflow: hidden`이나 flex 같은
 * 독립된 서식 영역이 끼면 본문 전체가 아바타 옆으로 밀려 여백이 다시 생긴다.
 */
export const PersonaMessageLayout: React.FC<PersonaMessageLayoutProps> = ({ avatar, children }) => {
	if (!avatar) {
		return <>{children}</>
	}

	return (
		<div
			className="careti-persona-message"
			data-testid="persona-message-layout"
			// flow-root: 본문이 한두 줄이어도 이 틀이 띄운 아바타를 감싼다.
			style={{ display: "flow-root" }}>
			<div
				data-testid="persona-message-avatar"
				style={{
					float: "left",
					// 본문 첫 문단과 끝 문단의 여백(1em)만큼 띄워, 아바타 윗변을 첫 줄에 맞추고 아래 요소와 겹치지 않게 한다.
					fontSize: CHAT_FONT_SIZE,
					margin: "calc(1em + 2px) 8px 1em 0",
					lineHeight: 0,
				}}>
				{avatar}
			</div>
			{children}
		</div>
	)
}

export default PersonaMessageLayout
