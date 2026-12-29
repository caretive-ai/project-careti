// Careti JSON 프롬프트의 자리 표시({{...}})에 넣을 실제 값을 만든다.
//
// 배경: 예전에는 작업 폴더를 process.cwd()(확장 호스트의 실행 위치), 셸을 SHELL 환경 변수로 채웠고,
//       MCP 서버 목록은 고정 문구였다. Cline에서 가져온 도구 설명의 자리 표시는 채우지 않아
//       "{{CWD}}"가 그대로 모델에 전달됐다.
// 규칙: 값은 Cline 프롬프트가 쓰는 것과 같은 출처에서 얻는다. 문구는 JSON 섹션에 두고 여기서는 값만 만든다.

import * as os from "node:os"
import type { CaretSystemPromptContext } from "@careti/core/prompts/system/types"
import { getMcp } from "@core/prompts/system-prompt/components/mcp"
import { getToolUseToolsSection } from "@core/prompts/system-prompt/components/tool_use/tools"
import { SystemPromptSection } from "@core/prompts/system-prompt/templates/placeholders"
import type { PromptVariant } from "@core/prompts/system-prompt/types"
import { getShell } from "@utils/shell"
import osName from "os-name"

/** 섹션의 "conditional" 값으로 쓰는 조건 이름 */
export const TEMPLATE_CONDITIONS = {
	MCP_SERVERS_AVAILABLE: "mcp_servers_available",
	MULTI_ROOT_WORKSPACE: "multi_root_workspace",
} as const

export interface CaretTemplateVars {
	/** 자리 표시 이름 → 값 */
	values: Record<string, string>
	/** 지금 성립하는 조건. 섹션의 "conditional"이 여기에 없으면 그 섹션은 뺀다 */
	conditions: Set<string>
}

export async function buildCaretTemplateVars(
	context: CaretSystemPromptContext,
	isChatbotMode: boolean,
): Promise<CaretTemplateVars> {
	const conditions = new Set<string>()

	const workspaceRoots = context.isMultiRootEnabled && context.workspaceRoots ? context.workspaceRoots : []
	if (workspaceRoots.length > 1) {
		conditions.add(TEMPLATE_CONDITIONS.MULTI_ROOT_WORKSPACE)
	}

	const mcpServersList = await getConnectedMcpServersList(context)
	if (mcpServersList) {
		conditions.add(TEMPLATE_CONDITIONS.MCP_SERVERS_AVAILABLE)
	}

	return {
		values: {
			current_mode: isChatbotMode ? "CHATBOT" : "AGENT",
			working_dir: context.cwd || process.cwd(),
			os: getOsLabel(),
			shell: getShell(),
			home_dir: os.homedir(),
			workspace_roots: workspaceRoots
				.map((root) => `- ${root.name}: ${root.path}${root.vcs ? ` (${root.vcs})` : ""}`)
				.join("\n"),
			mcp_servers_list: mcpServersList,
		},
		conditions,
	}
}

/**
 * 모델에 알려 줄 OS 이름 (예: "Windows 11 Pro", "macOS Sequoia", "Linux 6.8").
 * Cline은 os-name을 쓰는데, Windows에서는 호출할 때마다 프로세스를 실행해 확장 호스트를 약 0.7초 멈춘다.
 * 프롬프트는 요청마다 만들므로 Windows에서는 Node가 바로 알려 주는 os.version()을 쓴다.
 */
export function getOsLabel(platform: NodeJS.Platform = process.platform): string {
	return platform === "win32" ? os.version() : osName()
}

/** 값이 준비된 자리 표시만 바꾼다. 모르는 자리 표시는 그대로 둔다 */
export function applyCaretTemplateVars(content: string, values: Record<string, string>): string {
	return content.replace(/\{\{\s*(\w+)\s*\}\}/g, (placeholder, name: string) => values[name] ?? placeholder)
}

/**
 * 연결된 MCP 서버와 그 도구·리소스 목록. Cline 프롬프트와 같은 형식이다. 연결된 서버가 없으면 빈 문자열.
 * Cline의 MCP 구성요소에 "목록만 있는 템플릿"을 넘겨 목록 부분만 받는다.
 */
async function getConnectedMcpServersList(context: CaretSystemPromptContext): Promise<string> {
	const listOnlyVariant = {
		componentOverrides: { [SystemPromptSection.MCP]: { template: "{{MCP_SERVERS_LIST}}" } },
	} as unknown as PromptVariant
	try {
		return ((await getMcp(listOnlyVariant, context)) ?? "").trim()
	} catch {
		return ""
	}
}

/**
 * Cline 도구 설명들의 자리 표시({{CWD}}, {{MULTI_ROOT_HINT}}, 브라우저 크기 등)를 Cline과 같은 값으로 채운다.
 * Cline은 도구 전체를 한 덩어리로 채워서 돌려주므로, 각 도구의 제목 줄("## 도구이름")을 기준으로 다시 나눈다.
 * 나누지 못하면 undefined를 돌려준다.
 */
export async function resolveClineToolPrompts(
	variant: PromptVariant,
	context: CaretSystemPromptContext,
	rawToolPrompts: readonly string[],
): Promise<string[] | undefined> {
	const resolvedAll = await getToolUseToolsSection(variant, context)

	const starts: number[] = []
	let searchFrom = 0
	for (const rawPrompt of rawToolPrompts) {
		if (!rawPrompt) {
			starts.push(-1) // 설명이 없는 자리 채움용 도구
			continue
		}
		const title = rawPrompt.split("\n", 1)[0]
		const at = resolvedAll.indexOf(`\n\n${title}\n`, searchFrom)
		if (at === -1) {
			return undefined
		}
		starts.push(at + 2)
		searchFrom = at + 2 + title.length
	}

	return rawToolPrompts.map((rawPrompt, index) => {
		if (!rawPrompt) {
			return ""
		}
		const nextStart = starts.slice(index + 1).find((start) => start !== -1)
		return resolvedAll.slice(starts[index], nextStart).trimEnd()
	})
}
