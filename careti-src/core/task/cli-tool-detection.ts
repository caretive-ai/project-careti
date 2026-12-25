// Careti: 시스템에 설치된 CLI 도구 탐지.
//
// Cline 원본(src/core/task/utils.ts의 detectAvailableCliTools)은 도구마다 where/which를
// 하나씩 동기 실행한다. 도구가 41개라 Windows에서는 확장 호스트가 6~7초 멈추고, 그만큼
// 태스크의 첫 요청이 늦어진다. 여기서는 프로세스를 실행하지 않고 PATH 폴더를 한 번씩
// 읽어 같은 결과를 만든다(같은 PC에서 약 5ms).
//
// 판정은 원본이 쓰던 명령과 같게 맞춘다.
// - Windows(where): 현재 폴더와 PATH에서 이름이 같거나 PATHEXT 확장자가 붙은 파일. 대소문자 무시.
// - 그 외(which): PATH에서 이름이 정확히 같고 실행 권한이 있는 일반 파일.

import { constants, type Dirent, promises as fs } from "node:fs"
import * as path from "node:path"

export interface CliToolSearchEnvironment {
	platform: NodeJS.Platform
	/** PATH를 구분자로 나눈 폴더 목록. 빈 항목이나 따옴표가 섞여 있어도 된다. */
	pathDirs: string[]
	/** Windows의 PATHEXT 값. 없으면 기본 확장자를 쓴다. */
	pathExt: string | undefined
	cwd: string
}

const DEFAULT_WINDOWS_PATHEXT = ".COM;.EXE;.BAT;.CMD"

function currentEnvironment(): CliToolSearchEnvironment {
	return {
		platform: process.platform,
		pathDirs: (process.env.PATH ?? "").split(path.delimiter),
		pathExt: process.env.PATHEXT,
		cwd: process.cwd(),
	}
}

/**
 * `tools` 가운데 실행할 수 있는 것만 입력 순서대로 돌려준다.
 * 읽을 수 없는 폴더는 건너뛰며 예외를 던지지 않는다.
 */
export async function detectCliToolsInPath(
	tools: readonly string[],
	environment: CliToolSearchEnvironment = currentEnvironment(),
): Promise<string[]> {
	const isWindows = environment.platform === "win32"
	const directories = searchDirectories(environment, isWindows)
	const suffixes = isWindows ? ["", ...windowsExtensions(environment.pathExt)] : [""]
	const found = new Set<string>()

	await Promise.all(
		directories.map(async (directory) => {
			const fileNames = await listFileNames(directory, isWindows)
			if (fileNames.size === 0) {
				return
			}
			await Promise.all(
				tools.map(async (tool) => {
					const lookupName = isWindows ? tool.toLowerCase() : tool
					for (const suffix of suffixes) {
						const actualName = fileNames.get(lookupName + suffix)
						if (actualName === undefined) {
							continue
						}
						if (isWindows || (await isExecutableFile(path.join(directory, actualName)))) {
							found.add(tool)
							return
						}
					}
				}),
			)
		}),
	)

	return tools.filter((tool) => found.has(tool))
}

function searchDirectories(environment: CliToolSearchEnvironment, isWindows: boolean): string[] {
	const fromPath = environment.pathDirs.map((entry) => entry.trim().replace(/^"(.*)"$/, "$1")).filter((entry) => entry !== "")
	// where는 현재 폴더를 먼저 찾고, which는 PATH만 찾는다.
	return [...new Set(isWindows ? [environment.cwd, ...fromPath] : fromPath)]
}

function windowsExtensions(pathExt: string | undefined): string[] {
	return (pathExt || DEFAULT_WINDOWS_PATHEXT)
		.split(";")
		.map((extension) => extension.trim().toLowerCase())
		.filter((extension) => extension !== "")
}

/** 폴더 안의 파일 이름을 "비교용 이름 → 실제 이름"으로 돌려준다. 하위 폴더는 뺀다. */
async function listFileNames(directory: string, ignoreCase: boolean): Promise<Map<string, string>> {
	const fileNames = new Map<string, string>()
	let entries: Dirent[]
	try {
		entries = await fs.readdir(directory, { withFileTypes: true })
	} catch {
		return fileNames
	}
	for (const entry of entries) {
		// 심볼릭 링크와 Windows 앱 실행 별칭(WindowsApps의 python.exe 등)은 파일로 취급한다.
		if (!entry.isDirectory()) {
			fileNames.set(ignoreCase ? entry.name.toLowerCase() : entry.name, entry.name)
		}
	}
	return fileNames
}

async function isExecutableFile(filePath: string): Promise<boolean> {
	try {
		await fs.access(filePath, constants.X_OK)
		return (await fs.stat(filePath)).isFile()
	} catch {
		return false
	}
}
