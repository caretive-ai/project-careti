// CARETI MODIFICATION: 새 파일. cline-core의 gRPC 전체 추적은 --verbose일 때만 켠다.
package global

import (
	"strings"
	"testing"
)

func TestCoreDebugEnvOffByDefault(t *testing.T) {
	if env := coreDebugEnv(false); len(env) != 0 {
		t.Errorf("기본 실행에 디버그 환경변수가 들어간다: %v", env)
	}
}

func TestCoreDebugEnvOnWhenVerbose(t *testing.T) {
	joined := strings.Join(coreDebugEnv(true), " ")
	for _, want := range []string{"GRPC_TRACE=all", "GRPC_VERBOSITY=DEBUG"} {
		if !strings.Contains(joined, want) {
			t.Errorf("--verbose인데 %s가 없다: %s", want, joined)
		}
	}
}
