// CARETI MODIFICATION: 새 파일. 업데이터가 Careti CLI 패키지만 조회하고 설치하는지 확인한다.
// 배경: 패키지명이 "cline"으로 고정돼 있어, Careti CLI가 npm의 cline 버전을 조회하고
// 더 높으면(항상 높다) 백그라운드에서 `npm install -g cline`을 실행했다.
package updater

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/cline/cli/pkg/common"
)

func TestUpdatePackageIsCaretiCLI(t *testing.T) {
	if got := updatePackageSpec("latest"); got != "@caretive/careti-cli" {
		t.Errorf("latest 채널: %q", got)
	}
	if got := updatePackageSpec("nightly"); got != "@caretive/careti-cli@nightly" {
		t.Errorf("nightly 채널: %q", got)
	}
}

func TestUpdateCommandInstallsOnlyCaretiCLI(t *testing.T) {
	want := []string{"install", "-g", "@caretive/careti-cli"}
	if got := updateCommandArgs("latest"); !reflect.DeepEqual(got, want) {
		t.Errorf("설치 명령 인자: %v", got)
	}
	for _, arg := range updateCommandArgs("nightly") {
		if arg == "cline" || strings.HasPrefix(arg, "cline@") {
			t.Errorf("cline 패키지를 설치하려 한다: %v", updateCommandArgs("nightly"))
		}
	}
}

func TestFetchLatestVersionQueriesCaretiPackage(t *testing.T) {
	var requestedPath string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedPath = r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"dist-tags":{"latest":"0.0.23","nightly":"0.0.24-nightly.1"}}`))
	}))
	defer server.Close()

	original := npmRegistryBaseURL
	npmRegistryBaseURL = server.URL
	defer func() { npmRegistryBaseURL = original }()

	version, err := fetchLatestVersion()
	if err != nil {
		t.Fatalf("조회 실패: %v", err)
	}
	if requestedPath != "/@caretive/careti-cli" {
		t.Errorf("조회한 패키지 경로: %q", requestedPath)
	}
	if version != "0.0.23" {
		t.Errorf("버전: %q", version)
	}
}

// 업데이터가 쓰는 패키지명은 실제로 배포하는 패키지의 이름과 같아야 한다.
func TestPackageNameMatchesPublishedPackage(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "cli-careti", "package.json"))
	if err != nil {
		t.Skipf("cli-careti/package.json을 읽을 수 없다: %v", err)
	}
	var pkg struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(data, &pkg); err != nil {
		t.Fatalf("package.json 해석 실패: %v", err)
	}
	if pkg.Name != common.NpmPackageName {
		t.Errorf("배포 패키지명 %q, 업데이터 패키지명 %q", pkg.Name, common.NpmPackageName)
	}
}
