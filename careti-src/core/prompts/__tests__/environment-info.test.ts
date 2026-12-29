// 회귀 테스트: Careti 모드 시스템 프롬프트에 실제 환경 정보가 들어간다.
// 배경: 프롬프트의 작업 폴더는 확장 호스트의 process.cwd(), 셸은 SHELL 환경 변수(없으면 /bin/bash)로 채워졌다.
//       그래서 Windows에서는 워크스페이스가 아닌 경로와 존재하지 않는 셸이 모델에 전달됐다.
//       MCP 서버 목록은 서버가 연결돼 있어도 "No MCP servers currently connected"로 고정됐고,
//       스킬은 use_skill 도구만 있고 어떤 스킬이 있는지는 알려 주지 않았다.
// 요구: 작업 폴더는 워크스페이스 경로, 셸은 실제 감지 값이다. 연결된 MCP 서버와 도구, 스킬 목록이 들어간다.
//       챗봇 모드는 읽기 전용이므로 MCP 도구와 스킬 사용법을 안내하지 않는다.

import * as os from "node:os"
import * as path from "node:path"
import { JsonTemplateLoader } from "@careti/core/prompts/system/JsonTemplateLoader"
import { PromptSystemManager } from "@careti/core/prompts/system/PromptSystemManager"
import { getOsLabel } from "@careti/core/prompts/system/template-vars"
import type { CaretSystemPromptContext } from "@careti/core/prompts/system/types"
import { CARETI_MODES } from "@careti/shared/constants/PromptSystemConstants"
import { getShell } from "@utils/shell"
import { expect } from "chai"
import { after, before, describe, it } from "mocha"
import { registerClineToolSets } from "@/core/prompts/system-prompt/tools/init"
import { HostProvider } from "@/hosts/host-provider"

const WORKSPACE = path.join(os.tmpdir(), "careti-workspace", "my-app")

type Mode = typeof CARETI_MODES.AGENT | typeof CARETI_MODES.CHATBOT

function createContext(mode: Mode, overrides: Record<string, unknown> = {}): CaretSystemPromptContext {
	return {
		modeSystem: "careti",
		mode,
		ide: "vscode",
		cwd: WORKSPACE,
		providerInfo: {
			providerId: "zai",
			model: {
				id: "glm-4.7",
				info: { supportsImages: false, supportsPromptCache: true, maxTokens: 128_000, contextWindow: 200_000 },
			},
		},
		...overrides,
	} as CaretSystemPromptContext
}

const mcpHub = {
	getServers: () => [
		{
			name: "weather-server",
			status: "connected",
			config: JSON.stringify({ command: "node", args: ["weather.js"] }),
			tools: [
				{
					name: "get_forecast",
					description: "Get the weather forecast for a city",
					inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
				},
			],
			resources: [{ uri: "weather://cities", name: "cities", description: "Supported cities" }],
			resourceTemplates: [],
		},
		{ name: "offline-server", status: "disconnected", config: JSON.stringify({ command: "node" }) },
	],
}

const skills = [
	{ name: "deploy-preview", description: "Deploy a preview build", path: "/skills/deploy-preview/SKILL.md", source: "project" },
]

describe("Careti 프롬프트의 환경 정보", function () {
	this.timeout(30_000)

	const manager = new PromptSystemManager()
	const prompt = (mode: Mode, overrides?: Record<string, unknown>) => manager.getPrompt(createContext(mode, overrides))
	let originalShellEnv: string | undefined

	before(async () => {
		HostProvider.reset()
		HostProvider.initialize(
			() => ({}) as any,
			() => ({}) as any,
			{
				workspaceClient: { getWorkspacePaths: async () => ({ paths: [] }) },
				envClient: {},
				windowClient: {},
				diffClient: {},
			} as any,
			() => {},
			async () => "http://localhost:1234/",
			async (name) => `/mock/path/${name}`,
			"/mock/extension",
			"/mock/globalstorage",
		)
		await JsonTemplateLoader.getInstance().initialize(path.resolve(__dirname, "../sections"))
		registerClineToolSets()

		// 예전 구현이 읽던 값. 프롬프트에 그대로 나오면 안 된다.
		originalShellEnv = process.env.SHELL
		process.env.SHELL = "/sentinel/not-the-real-shell"
	})

	after(() => {
		if (originalShellEnv === undefined) {
			delete process.env.SHELL
		} else {
			process.env.SHELL = originalShellEnv
		}
	})

	for (const mode of [CARETI_MODES.AGENT, CARETI_MODES.CHATBOT]) {
		describe(`${mode} 모드`, () => {
			it("작업 폴더는 확장 호스트의 실행 위치가 아니라 워크스페이스 경로다", async () => {
				const text = await prompt(mode)
				expect(WORKSPACE).to.not.equal(process.cwd())
				expect(text).to.include(`**CWD**: ${WORKSPACE}`)
				expect(text).to.not.include(`**CWD**: ${process.cwd()}`)
			})

			it("셸·OS·홈 폴더는 실제 감지 값이다", async () => {
				const text = await prompt(mode)
				const shell = getShell()
				expect(text).to.include(`**Shell**: ${shell}`)
				if (shell !== process.env.SHELL) {
					expect(text).to.not.include(process.env.SHELL)
				}
				// OS는 "win32" 같은 플랫폼 코드가 아니라 사람이 읽는 이름이다
				expect(text).to.include(`**OS**: ${getOsLabel()}`)
				expect(getOsLabel()).to.not.equal(process.platform)
				expect(text).to.include(`**Home**: ${os.homedir()}`)
			})

			it("채워지지 않은 자리 표시가 남지 않는다", async () => {
				const text = await prompt(mode, { mcpHub, skills, isMultiRootEnabled: true, workspaceRoots: [] })
				expect(text.match(/\{\{\s*\w+\s*\}\}/g) ?? []).to.deep.equal([])
			})

			it("MCP 서버가 없으면 MCP 안내를 넣지 않는다", async () => {
				const text = await prompt(mode)
				expect(text).to.not.include("MCP INTEGRATION")
				expect(text).to.not.include("No MCP servers currently connected")
			})
		})
	}

	it("프롬프트를 만들 때 확장 호스트를 오래 멈추지 않는다", async () => {
		// Windows에서 os-name은 호출마다 프로세스를 실행해 약 0.7초를 막는다. 프롬프트는 요청마다 만든다.
		await prompt(CARETI_MODES.AGENT) // 첫 호출의 초기화 비용 제외
		const startedAt = Date.now()
		await prompt(CARETI_MODES.AGENT, { mcpHub, skills })
		expect(Date.now() - startedAt).to.be.lessThan(300)
	})

	describe("워크스페이스 루트가 여러 개일 때", () => {
		const workspaceRoots = [
			{ name: "frontend", path: path.join(os.tmpdir(), "careti-workspace", "frontend"), vcs: "git" },
			{ name: "backend", path: path.join(os.tmpdir(), "careti-workspace", "backend") },
		]

		it("루트 이름과 경로를 모두 알려 준다", async () => {
			const text = await prompt(CARETI_MODES.AGENT, { isMultiRootEnabled: true, workspaceRoots })
			for (const root of workspaceRoots) {
				expect(text).to.include(`${root.name}: ${root.path}`)
			}
			expect(text).to.include(`**CWD**: ${WORKSPACE}`)
		})

		it("루트가 하나면 루트 목록을 넣지 않는다", async () => {
			const text = await prompt(CARETI_MODES.AGENT, {
				isMultiRootEnabled: true,
				workspaceRoots: workspaceRoots.slice(0, 1),
			})
			expect(text).to.not.include("Workspace Roots")
		})
	})

	describe("MCP 서버가 연결돼 있을 때", () => {
		it("에이전트 모드: 연결된 서버 이름과 도구를 알려 준다", async () => {
			const text = await prompt(CARETI_MODES.AGENT, { mcpHub })
			expect(text).to.include("weather-server")
			expect(text).to.include("get_forecast")
			expect(text).to.include("Get the weather forecast for a city")
			expect(text).to.include("weather://cities")
			expect(text).to.not.include("offline-server") // 연결되지 않은 서버
			expect(text).to.not.include("No MCP servers currently connected")
		})

		it("챗봇 모드: 쓸 수 없는 MCP 도구를 안내하지 않는다", async () => {
			const text = await prompt(CARETI_MODES.CHATBOT, { mcpHub })
			expect(text).to.not.include("get_forecast")
			expect(text).to.not.include("## use_mcp_tool")
			expect(text).to.not.match(/CHATBOT Mode\*\*: Access MCP resources/)
		})
	})

	describe("스킬이 있을 때", () => {
		it("에이전트 모드: 스킬 이름과 설명을 알려 준다", async () => {
			const text = await prompt(CARETI_MODES.AGENT, { skills })
			expect(text).to.include("## use_skill")
			expect(text).to.include('"/deploy-preview": Deploy a preview build')
		})

		it("챗봇 모드: 쓸 수 없는 스킬을 안내하지 않는다", async () => {
			const text = await prompt(CARETI_MODES.CHATBOT, { skills })
			expect(text).to.not.include("## use_skill")
			expect(text).to.not.include("/deploy-preview")
		})

		it("스킬이 없으면 스킬 안내를 넣지 않는다", async () => {
			const text = await prompt(CARETI_MODES.AGENT)
			expect(text).to.not.include("COMMANDS")
		})
	})
})
