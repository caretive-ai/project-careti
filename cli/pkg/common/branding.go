package common

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const (
	// defaultBrandDisplayName is used if package.json cannot be read.
	defaultBrandDisplayName = "Careti"
	// BrandSlug is a lowercase identifier used in log file names.
	BrandSlug = "careti"
	// ConfigDirName sets the root config directory (shared across caret/cline binaries).
	ConfigDirName = ".caret"
	// SupportURL should point to the Caret issue tracker.
	SupportURL = "https://github.com/caretive-ai/project-careti/issues"
	// CARETI MODIFICATION: NpmPackageName is the npm package this CLI is published as (cli-careti/package.json).
	// The updater checks and installs only this package.
	NpmPackageName = "@caretive/careti-cli"
)

var (
	brandDisplayNameOnce sync.Once
	brandDisplayName     = defaultBrandDisplayName
)

// CARETI MODIFICATION: compute ignore filename based on current brand (default ".caretignore")
func BrandIgnoreFileName() string {
	return fmt.Sprintf(".%signore", strings.ToLower(BrandDisplayName()))
}

// CARETI MODIFICATION: resolve brand display name from nearest package.json (install root), fallback to default.
func BrandDisplayName() string {
	brandDisplayNameOnce.Do(func() {
		execPath, err := os.Executable()
		if err != nil {
			brandDisplayName = defaultBrandDisplayName
			return
		}
		if name := readBrandFromPackageJSON(execPath); name != "" {
			brandDisplayName = name
			return
		}
		if resolved := ResolveBrandNameForPath(execPath); resolved != "" {
			brandDisplayName = resolved
		}
	})
	return brandDisplayName
}

// BrandCommandName returns the lowercase CLI command name for the current brand.
func BrandCommandName() string {
	return strings.ToLower(BrandDisplayName())
}

// BrandCLIName returns a display label for the CLI (e.g., "Caret CLI").
func BrandCLIName() string {
	return fmt.Sprintf("%s CLI", BrandDisplayName())
}

// BrandCoreName returns a display label for the core service (e.g., "Caret Core").
func BrandCoreName() string {
	return fmt.Sprintf("%s Core", BrandDisplayName())
}

// BrandAppURL returns the brand-specific web app base URL.
func BrandAppURL() string {
	switch strings.ToLower(BrandDisplayName()) {
	case "cline":
		return "https://app.cline.bot"
	default:
		return "https://careti.ai"
	}
}

// BrandDocsURL returns the brand-specific documentation base URL.
func BrandDocsURL() string {
	switch strings.ToLower(BrandDisplayName()) {
	case "cline":
		return "https://docs.cline.bot"
	default:
		return "https://docs.careti.ai"
	}
}

func readBrandFromPackageJSON(execPath string) string {
	dir := filepath.Dir(execPath)
	// Walk up to 4 levels to find package.json (npm global or repo layout).
	for i := 0; i < 4; i++ {
		pkgPath := filepath.Join(dir, "package.json")
		if data, err := os.ReadFile(pkgPath); err == nil {
			var pkg struct {
				DisplayName string `json:"displayName"`
			}
			if err := json.Unmarshal(data, &pkg); err == nil && pkg.DisplayName != "" {
				return pkg.DisplayName
			}
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return ""
}

// CARETI MODIFICATION: centralized brand/config helpers for caret CLI.
func DefaultConfigPath() (string, error) {
	homeDir, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(homeDir, ConfigDirName), nil
}

// CARETI MODIFICATION: shared logs dir helper for caret CLI.
func LogsDir(configPath string) string {
	return filepath.Join(configPath, "logs")
}

// ResolveBrandNameForPath infers the correct brand label from the binary path.
// CARETI MODIFICATION: Updated to recognize "caret" as the current binary name
func ResolveBrandNameForPath(execPath string) string {
	if execPath == "" {
		return defaultBrandDisplayName
	}

	base := strings.ToLower(filepath.Base(execPath))
	switch {
	case strings.Contains(base, "cline"):
		return "Cline"
	case strings.Contains(base, "caret"): // Matches both "caret" and legacy "careti"
		return "Careti"
	default:
		return defaultBrandDisplayName
	}
}
