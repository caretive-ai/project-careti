// CARETI MODIFICATION: 명령 실행 대기 E2E.
// execute_command가 명령이 끝날 때까지 기다린 뒤 "Command executed" 결과를 모델에 돌려주는지 실제 VS Code 터미널로 확인한다.
// 모의 API 서버는 도구 결과를 보고 응답 문구를 고른다 (fixtures/server/api.ts의 pickCommandWaitResponse).
import { expect, type Frame } from "@playwright/test"
import { E2E_COMMAND_WAIT } from "./fixtures/server/api"
import { e2e, FIRST_RESPONSE_TIMEOUT_MS, setupCaretiApiKey } from "./utils/helpers"

// 명령 실행(최대 8초) + 터미널 준비(셸 통합 대기 최대 4초) + 다음 요청 왕복
const COMMAND_RESULT_TIMEOUT_MS = 45_000

/** 프롬프트를 보내고 모델이 요청한 명령을 승인한다 */
async function requestAndApproveCommand(sidebar: Frame, prompt: string) {
	await setupCaretiApiKey(sidebar, true)

	const inputbox = sidebar.getByTestId("chat-input")
	await expect(inputbox).toBeVisible()
	await inputbox.fill(prompt)
	await sidebar.getByTestId("send-button").click()
	await expect(inputbox).toHaveValue("")

	// 승인이 필요한 명령이라 실행 버튼이 뜬다
	await sidebar.getByRole("button", { name: "Run Command" }).click({ timeout: FIRST_RESPONSE_TIMEOUT_MS })
}

e2e("Command - waits for a running command and returns its final result to the model", async ({ sidebar }) => {
	e2e.setTimeout(120_000) // 온보딩 + 명령 실행 + 요청 두 번
	// 모델이 3초 걸리는 명령을 요청한다
	await requestAndApproveCommand(sidebar, E2E_COMMAND_WAIT.PROMPT)

	// 명령이 끝난 뒤의 결과가 모델에 전달되면 모의 서버가 EXECUTED 문구로 작업을 마친다.
	// 1초 뒤 "아직 실행 중"으로 돌아가던 예전 동작이면 NOT_EXECUTED가 나온다.
	const completion = sidebar
		.getByText(new RegExp(`${E2E_COMMAND_WAIT.EXECUTED_WITH_OUTPUT}|${E2E_COMMAND_WAIT.EXECUTED_NO_OUTPUT}`))
		.first()
	await expect(completion).toBeVisible({ timeout: COMMAND_RESULT_TIMEOUT_MS })
	console.log(`[command.test] tool result reported by mock server: ${await completion.textContent()}`)
	await expect(sidebar.getByText(E2E_COMMAND_WAIT.NOT_EXECUTED)).toHaveCount(0)
})

e2e("Command - keeps waiting while a running command prints nothing for a while", async ({ sidebar }) => {
	e2e.setTimeout(120_000)
	// 모델이 8초 동안 아무것도 출력하지 않다가 한 줄을 출력하는 명령을 요청한다.
	// 출력이 5초 동안 없다고 끝난 것으로 판정하면, 그 한 줄이 도구 결과에 들어가지 않는다.
	await requestAndApproveCommand(sidebar, E2E_COMMAND_WAIT.QUIET_PROMPT)

	const completion = sidebar.getByText(/COMMAND_(EXECUTED_WITH_OUTPUT|EXECUTED_NO_OUTPUT|NOT_EXECUTED)/).first()
	await expect(completion).toBeVisible({ timeout: COMMAND_RESULT_TIMEOUT_MS })
	console.log(`[command.test] quiet command, tool result reported by mock server: ${await completion.textContent()}`)
	await expect(completion).toContainText(E2E_COMMAND_WAIT.EXECUTED_WITH_OUTPUT)
})
