// CARETI MODIFICATION: test stub for shell utilities to avoid ESM loader issues
module.exports = {
	getShell: () => "/bin/sh", // CARETI MODIFICATION: Careti 프롬프트가 셸을 getShell()로 얻는다
	getShellPath: async () => "/bin/sh",
	getUserShell: () => "/bin/sh",
	getDefaultShell: () => "/bin/sh",
	getEnvVariables: () => ({}),
	getWindowsHomeDrive: () => "C:",
	getWindowsHomePath: () => "C:\\Users\\test",
	getUserHomeDir: () => "/tmp",
	getWorkspaceHomeDir: () => "/tmp",
	formatWindowsPath: (p) => p,
	formatWSLPath: (p) => p,
	isWindows: false,
	isMac: false,
	isLinux: true,
	ensureShellPath: () => "/bin/sh",
}
