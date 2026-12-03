package service

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSecurityHardening_DockerRefAndProxyTokens(t *testing.T) {
	if validDockerRef("-f") || validDockerRef(" --privileged") || validDockerRef("foo bar") || validDockerRef("") {
		t.Fatal("validDockerRef accepted unsafe CLI reference")
	}
	if !validDockerRef("my_container-1.0") {
		t.Fatal("validDockerRef rejected valid container name")
	}

	if validProxyToken("-caddy", false) || validProxyToken("--help", true) || validProxyToken("", false) {
		t.Fatal("validProxyToken accepted leading dash or empty token")
	}
	if !validProxyToken("app-1.example.local", true) {
		t.Fatal("validProxyToken rejected valid hostname")
	}

	if safeStackNameRegex.MatchString("../escape") || safeStackNameRegex.MatchString("-flag") {
		t.Fatal("safeStackNameRegex accepted traversal or leading flag")
	}
	if !safeStackNameRegex.MatchString("my-app_v1.2") {
		t.Fatal("safeStackNameRegex rejected valid stack name")
	}
}

func TestSanitizeComposeFile_PreservesInterpolatedLocalhostPort(t *testing.T) {
	dir := t.TempDir()
	composePath := filepath.Join(dir, "docker-compose.yml")
	original := "services:\n  web:\n    image: nginx:alpine\n    ports:\n      - \"127.0.0.1:${PORT:-8080}:80\"\n"
	if err := os.WriteFile(composePath, []byte(original), 0644); err != nil {
		t.Fatal(err)
	}

	SanitizeComposeFile(composePath)

	after, err := os.ReadFile(composePath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(after), "127.0.0.1:${PORT:-8080}:80") {
		t.Fatalf("SanitizeComposeFile rewrote interpolated localhost binding:\n%s", string(after))
	}
}

func TestStorageDoctor_UnmountedHostPathNotFlaggedMissing(t *testing.T) {
	doc := NewStorageDoctor(nil, nil)
	chk := doc.inspectPath("mount", "Bind Mount: cache (mediastorm)", "/definitely/not/mounted/inside/docktun/cache", true, true)
	if chk.Status != "ok" {
		t.Fatalf("expected ok status for unmounted host path, got %s (%s)", chk.Status, chk.Message)
	}
	if chk.Remediation != "" {
		t.Fatalf("expected no spurious mkdir remediation for unmounted host path, got %q", chk.Remediation)
	}
}
