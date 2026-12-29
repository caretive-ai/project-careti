// CARETI MODIFICATION: 새 파일. cline-core 프로세스에 넘기는 디버그 환경변수.
package global

// coreDebugEnv returns the gRPC tracing settings for the cline-core process.
// 전체 추적(GRPC_TRACE=all)은 요청마다 로그 파일에 수백 줄을 남긴다. 예전에는 항상 켜져 있었다.
// 문제를 조사할 때만 필요하므로 --verbose일 때만 켠다.
func coreDebugEnv(verbose bool) []string {
	if !verbose {
		return nil
	}
	return []string{"GRPC_TRACE=all", "GRPC_VERBOSITY=DEBUG"}
}
