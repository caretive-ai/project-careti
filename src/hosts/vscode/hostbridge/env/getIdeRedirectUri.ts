import { EmptyRequest, String } from "@shared/proto/cline/common"
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"

export async function getIdeRedirectUri(_: EmptyRequest): Promise<String> {
	const uriScheme = vscode.env.uriScheme || "vscode"
	// CARETI MODIFICATION: Cline 확장 ID(saoudrizwan.claude-dev)로 고정돼 있던 것을 이 확장의 ID로 바꾼다
	const url = `${uriScheme}://${ExtensionRegistryInfo.id}`
	return { value: url }
}
