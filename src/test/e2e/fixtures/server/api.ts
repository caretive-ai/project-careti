export const E2E_REGISTERED_MOCK_ENDPOINTS = {
	"/api/v1": {
		GET: [
			"/generation",
			"/organizations/{orgId}/balance",
			"/organizations/{orgId}/members/{memberId}/usages",
			"/users/me",
			"/users/{userId}/balance",
			"/users/{userId}/usages",
			"/users/{userId}/payments",
		],
		POST: ["/chat/completions", "/auth/token", "/auth/refresh"],
		PUT: ["/users/active-account"],
	},
	"/.test": {
		GET: [],
		POST: ["/auth", "/setUserBalance", "/setUserHasOrganization", "/setOrgBalance"],
		PUT: [],
	},
	"/health": {
		POST: [],
		GET: ["/", "/ping"],
		PUT: [],
	},
}

const replace_in_file = `I successfully replaced "john" with "cline" in the test.ts file. The change has been completed and the file now contains:

\`\`\`typescript
export const name = "cline"
\`\`\`

The TypeScript errors shown in the output are unrelated to this change - they appear to be existing issues in the broader codebase related to missing type definitions and dependencies. The specific task of updating the name in test.ts has been completed successfully.

<attempt_completion>
<result>
I have successfully replaced the name "john" with "cline" in the test.ts file. The file now exports:

\`\`\`typescript
export const name = "cline"
\`\`\`

The change has been applied and saved to the file.
</result>
</attempt_completion>`

const edit_request = `<thinking>
The user wants me to replace the name "john" with "cline" in the test.ts file. I can see the file content provided:

\`\`\`typescript
export const name = "john"
\`\`\`

I need to change "john" to "cline". This is a simple targeted edit, so I should use the replace_in_file tool rather than write_to_file since I\'m only changing one small part of the file.

I need to:
1. Use replace_in_file to change "john" to "cline" in the test.ts file
2. The SEARCH block should match the exact content: \`export const name = "john"\`
3. The REPLACE block should be: \`export const name = "cline"\`
</thinking>

I\'ll replace "john" with "cline" in the test.ts file.

<replace_in_file>
<path>test.ts</path>
<diff>
------- SEARCH
export const name = "john"
=======
export const name = "cline"
+++++++ REPLACE
</diff>
</replace_in_file>`

// CARETI MODIFICATION: 명령 실행 대기 E2E (command.test.ts)용 응답.
// 명령은 정해진 시간 뒤에 한 줄을 출력하고 끝난다. 출력 문자열은 명령 본문에 그대로 나오지 않게 이어 붙여 만든다
// (요청 본문에서 "명령의 출력"과 "명령 자체"를 구분하기 위해서다). 출력에는 출력 시각을 넣어,
// 도구 결과가 그로부터 얼마 뒤에 도착했는지 잴 수 있게 한다.
export const E2E_COMMAND_WAIT = {
	/** 3초 뒤에 출력하는 명령을 요청하게 하는 프롬프트 */
	PROMPT: "command_wait_request",
	/** 8초 동안 아무 출력이 없다가 출력하는 명령을 요청하게 하는 프롬프트 (5초 무출력 판정보다 길다) */
	QUIET_PROMPT: "command_quiet_request",
	OUTPUT_MARKER: "careti-command-finished",
	EXECUTED_WITH_OUTPUT: "COMMAND_EXECUTED_WITH_OUTPUT",
	EXECUTED_NO_OUTPUT: "COMMAND_EXECUTED_NO_OUTPUT",
	NOT_EXECUTED: "COMMAND_NOT_EXECUTED",
}

const commandWaitRequest = (delayMs: number) => `I will run a command.

<execute_command>
<command>node -e "setTimeout(()=>console.log('careti-command-'+'finished at '+Date.now()),${delayMs})"</command>
<requires_approval>true</requires_approval>
</execute_command>`

const commandWaitCompletion = (result: string) => `<attempt_completion>
<result>${result}</result>
</attempt_completion>`

/**
 * CARETI MODIFICATION: 명령 실행 대기 E2E의 대화라면 다음 응답을 고른다. 아니면 undefined.
 * 도구 결과가 "Command executed"로 돌아왔는지, 그 안에 명령의 출력이 있는지를 응답 문구로 되돌려 준다.
 */
export function pickCommandWaitResponse(messages: unknown): string | undefined {
	const conversation = JSON.stringify(Array.isArray(messages) ? messages.filter((message) => message?.role !== "system") : [])
	const isQuietCommand = conversation.includes(E2E_COMMAND_WAIT.QUIET_PROMPT)
	if (!isQuietCommand && !conversation.includes(E2E_COMMAND_WAIT.PROMPT)) {
		return undefined
	}
	if (!conversation.includes("[execute_command for")) {
		return commandWaitRequest(isQuietCommand ? 8_000 : 3_000)
	}
	if (!conversation.includes("Command executed")) {
		return commandWaitCompletion(E2E_COMMAND_WAIT.NOT_EXECUTED)
	}
	const printedAt = conversation.match(new RegExp(`${E2E_COMMAND_WAIT.OUTPUT_MARKER} at (\\d{13})`))?.[1]
	if (!printedAt) {
		return commandWaitCompletion(E2E_COMMAND_WAIT.EXECUTED_NO_OUTPUT)
	}
	const lagMs = Date.now() - Number(printedAt)
	return commandWaitCompletion(
		`${E2E_COMMAND_WAIT.EXECUTED_WITH_OUTPUT} (tool result arrived ${lagMs}ms after the command printed its last line)`,
	)
}

export const E2E_MOCK_API_RESPONSES = {
	DEFAULT: "Hello! I'm a mock Cline API response.",
	REPLACE_REQUEST: replace_in_file,
	EDIT_REQUEST: edit_request,
}
