// standalone 코어(CLI, 데스크톱)가 쓰는 바이너리의 위치를 정한다.
//
// 코어는 실행 폴더에 바이너리가 풀려 있다고 가정한다(`<실행 폴더>/rg`). Careti CLI 패키지에서 그 파일은
// postinstall이 `ripgrep-binaries/<플랫폼>/`에서 복사해 만든다. 그런데 npm 11은 설치 후 스크립트를 기본으로
// 막는다. 그래서 실행 폴더에 없으면 패키지에 든 플랫폼별 ripgrep을 직접 쓴다.

import fs from "node:fs"
import path from "node:path"

export interface BinaryLookup {
	platform?: NodeJS.Platform
	arch?: string
	exists?: (file: string) => boolean
}

/** 패키지 안의 ripgrep 폴더 이름. cli-careti/postinstall.js, scripts/download-ripgrep.mjs와 같아야 한다 */
export function ripgrepPlatformDir(platform: NodeJS.Platform, arch: string): string | undefined {
	if (platform === "darwin") {
		return arch === "arm64" ? "darwin-arm64" : "darwin-x64"
	}
	if (platform === "win32") {
		return "win-x64"
	}
	if (platform === "linux") {
		return arch === "arm64" ? "linux-arm64" : "linux-x64"
	}
	return undefined
}

/**
 * @param baseDir 코어의 실행 폴더
 * @param name 바이너리 이름 (확장자 없이, 예: "rg")
 */
export function resolveStandaloneBinary(baseDir: string, name: string, lookup: BinaryLookup = {}): string {
	const platform = lookup.platform ?? process.platform
	const arch = lookup.arch ?? process.arch
	const exists = lookup.exists ?? fs.existsSync

	const fileName = platform === "win32" ? `${name}.exe` : name
	const inPlace = path.join(baseDir, name)
	if (name !== "rg" || exists(path.join(baseDir, fileName))) {
		return inPlace
	}

	const platformDir = ripgrepPlatformDir(platform, arch)
	if (platformDir) {
		const candidates = [
			path.join(baseDir, "ripgrep-binaries", platformDir, fileName),
			path.join(baseDir, "dist-standalone", "ripgrep-binaries", platformDir, fileName),
		]
		const packaged = candidates.find((candidate) => exists(candidate))
		if (packaged) {
			return packaged
		}
	}
	return inPlace
}
