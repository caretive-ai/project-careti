// CARETI MODIFICATION: 오류 수집 대상 판정
import { isOwnExtensionStacktrace } from "@careti/services/logging/own-extension"
import { EventMessage, PostHog } from "posthog-node"
import { posthogConfig } from "@/shared/services/config/posthog-config"

export class PostHogClientProvider {
	private static _instance: PostHogClientProvider | null = null

	public static getInstance(): PostHogClientProvider {
		if (!PostHogClientProvider._instance) {
			PostHogClientProvider._instance = new PostHogClientProvider()
		}
		return PostHogClientProvider._instance
	}

	public static getClient(): PostHog | null {
		return PostHogClientProvider.getInstance().client
	}

	private readonly client: PostHog | null

	private constructor() {
		// Initialize PostHog client
		this.client = posthogConfig.apiKey
			? new PostHog(posthogConfig.apiKey, {
					host: posthogConfig.host,
					enableExceptionAutocapture: false, // This is only enabled for error services
					before_send: (event: any) => PostHogClientProvider.eventFilter(event),
				})
			: null
	}

	/**
	 * Filters PostHog events before they are sent.
	 * For exceptions, we only capture those from the Cline extension.
	 * this is specifically to avoid capturing errors from anything other than Cline
	 */
	static eventFilter(event: EventMessage | null) {
		if (!event || event?.event !== "$exception") {
			return event
		}
		const exceptionList = event.properties?.["$exception_list"]
		if (!exceptionList?.length) {
			return null
		}
		// Check if any exception is from Cline
		for (let i = 0; i < exceptionList.length; i++) {
			const stacktrace = exceptionList[i].stacktrace
			// CARETI MODIFICATION: Careti 확장에서 난 예외도 수집한다 (아래 원본은 Cline 확장 경로만 본다)
			if (isOwnExtensionStacktrace(stacktrace)) {
				return event
			}
			// Fast check: error message contains "cline"
			if (stacktrace?.value?.toLowerCase().includes("cline")) {
				return event
			}
			// Check stack frames for Cline extension path
			const frames = stacktrace?.frames
			if (frames?.length) {
				for (let j = 0; j < frames.length; j++) {
					if (frames[j]?.filename?.includes("saoudrizwan")) {
						return event
					}
				}
			}
		}
		return null
	}

	public async dispose(): Promise<void> {
		await this.client?.shutdown().catch((error) => console.error("Error shutting down PostHog client:", error))
	}
}
