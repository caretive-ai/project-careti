import type { Page } from "@playwright/test"

export const openTab = async (_page: Page, tabName: string) => {
	await _page
		.getByRole("tab", { name: new RegExp(`${tabName}`) })
		.locator("a")
		.click()
}

export const addSelectedCodeToClineWebview = async (_page: Page) => {
	await _page.locator("div:nth-child(4) > span > span").first().click()
	await _page.getByRole("textbox", { name: "The editor is not accessible" }).press("ControlOrMeta+a")

	// Open Code Actions via keyboard for cross-platform reliability
	await _page.keyboard.press("ControlOrMeta+.")
	// CARETI MODIFICATION: 코드 액션 메뉴("Action Widget")가 뜨고 "Add to ..." 항목이 보일 때까지 기다린 뒤 그 항목을 누른다.
	// 예전에는 화면의 첫 번째 listbox를 기다렸는데, 그것은 메뉴가 아니라 에디터의 전구 아이콘(lightBulbWidget)이다.
	// 전구가 메뉴보다 먼저 보이면 Enter가 에디터로 들어가 선택한 코드가 지워지고, 채팅 입력창은 빈 채로 남았다.
	const actionWidget = _page.getByRole("listbox", { name: "Action Widget" })
	try {
		await actionWidget.waitFor({ state: "visible", timeout: 10000 })
	} catch {
		// 다른 VS Code 버전: 메뉴 형태로 뜨면 첫 항목을 고른다
		await _page.getByRole("menu").first().waitFor({ state: "visible", timeout: 5000 })
		await _page.keyboard.press("Enter", { delay: 100 }) // First action - "Add to Cline"
		return
	}
	await actionWidget
		.getByRole("option", { name: /^Add to / })
		.first()
		.click()
}

export const toggleNotifications = async (_page: Page) => {
	await _page.waitForLoadState("domcontentloaded")
	await _page.keyboard.press("ControlOrMeta+Shift+p")
	const editorSearchBar = _page.getByRole("textbox")
	if (!editorSearchBar.isVisible()) {
		await _page.keyboard.press("ControlOrMeta+Shift+p")
	}
	await editorSearchBar.click({ delay: 100 }) // Ensure focus
	await editorSearchBar.fill("> Toggle Do Not Disturb Mode")
	await _page.keyboard.press("Enter")
	return _page
}

export async function cleanChatView(sidebar: Page): Promise<Page> {
	// CARETI MODIFICATION: match both Cline and Caret branding
	const signUpBtn = sidebar.getByRole("button", { name: /Login to (Cline|Caret)/ })
	if (await signUpBtn.isVisible()) {
		await signUpBtn.click({ delay: 50 })
	}
	// Verify the help improve banner is visible and can be closed.
	const helpBanner = sidebar.getByText(/Help Improve (Cline|Caret)/)
	if (await helpBanner.isVisible()) {
		await sidebar.getByRole("button", { name: "Close banner and enable" }).click()
	}

	// Verify the release banner is visible for new installs and can be closed.
	const releaseBanner = sidebar.getByRole("heading", {
		name: /^🎉 New in v\d/,
	})
	if (await releaseBanner.isVisible()) {
		await sidebar.getByTestId("close-button").locator("span").first().click()
	}

	return sidebar
}
