package checker

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type mockActionResolver struct {
	yamls   map[string]string
	latest  map[string]string
	secrets []string
}

func (m *mockActionResolver) ListRepoSecrets(_ context.Context, _ string) ([]string, error) {
	return m.secrets, nil
}

func (m *mockActionResolver) FetchActionYAML(_ context.Context, repoSlug, subpath, ref string) ([]byte, string, error) {
	key := repoSlug + "@" + ref
	if subpath != "" {
		key = repoSlug + "/" + subpath + "@" + ref
	}
	if y, ok := m.yamls[key]; ok {
		return []byte(y), "https://github.com/" + repoSlug, nil
	}
	return nil, "", fmt.Errorf("404 not found: %s", key)
}

func (m *mockActionResolver) FetchLatestTag(_ context.Context, repoSlug string) (string, error) {
	return m.latest[repoSlug], nil
}

func findDiagnostic(diags []Diagnostic, kind string) (Diagnostic, bool) {
	for _, d := range diags {
		if d.Kind == kind {
			return d, true
		}
	}
	return Diagnostic{}, false
}

func hasDiagnosticSource(diags []Diagnostic, source string) bool {
	for _, d := range diags {
		if d.Source == source {
			return true
		}
	}
	return false
}

func TestCheckerValidatesUsesInputsAndActionlint(t *testing.T) {
	resolver := &mockActionResolver{
		yamls: map[string]string{
			"actions/checkout@v4": `name: Checkout
inputs:
  fetch-depth:
    description: Number of commits to fetch
    required: false
  ref:
    description: Branch or tag
    required: false
`,
			"custom/deploy@v1": `name: Deploy
inputs:
  api-key:
    description: Deployment API key
    required: true
  legacy-mode:
    description: Old flag
    deprecationMessage: Use v2 mode instead
`,
		},
		latest: map[string]string{
			"actions/checkout": "v5.0.0",
		},
		secrets: []string{"EXISTING_SECRET"},
	}

	c := NewCheckerWithResolver(resolver)
	root := t.TempDir()

	badWorkflow := `name: Broken
on: [push]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch_depth: 0
      - uses: custom/deploy@v1
        with:
          legacy-mode: true
        env:
          KEY: ${{ secrets.MISSING_SECRET }}
          OK: ${{ secrets.EXISTING_SECRET }}
          TOK: ${{ secrets.GITHUB_TOKEN }}
      - run: echo ${{ github.invalid_ctx_field }}
`
	report, err := c.CheckWorkflow(context.Background(), root, "ci.yml", badWorkflow, true)
	if err != nil {
		t.Fatalf("CheckWorkflow failed: %v", err)
	}
	if report.Passed {
		t.Fatalf("expected report.Passed == false, got true")
	}

	typo, ok := findDiagnostic(report.Diagnostics, "unknown-input")
	if !ok || !strings.Contains(typo.Suggestion, "fetch-depth") || typo.Fix == nil || typo.Fix.NewText != "fetch-depth" {
		t.Errorf("expected unknown-input with fetch-depth fix, got %#v", report.Diagnostics)
	}
	secDiag, ok := findDiagnostic(report.Diagnostics, "missing-secret")
	if !ok || !strings.Contains(secDiag.Message, "MISSING_SECRET") {
		t.Errorf("expected missing-secret for MISSING_SECRET, got %#v", report.Diagnostics)
	}
	if reqDiag, ok := findDiagnostic(report.Diagnostics, "missing-required-input"); !ok || !strings.Contains(reqDiag.Message, "api-key") {
		t.Errorf("expected missing-required-input for api-key, got %#v", report.Diagnostics)
	}
	if _, ok := findDiagnostic(report.Diagnostics, "deprecated-input"); !ok {
		t.Errorf("expected deprecated-input warning, got %#v", report.Diagnostics)
	}
	if _, ok := findDiagnostic(report.Diagnostics, "newer-major-version"); !ok {
		t.Errorf("expected newer-major-version info, got %#v", report.Diagnostics)
	}
	if !hasDiagnosticSource(report.Diagnostics, "actionlint") {
		t.Errorf("expected actionlint diagnostic for github.invalid_ctx_field, got %#v", report.Diagnostics)
	}
}

func TestCheckerValidatesLocalActionAndReleasePermissions(t *testing.T) {
	root := t.TempDir()
	localDir := filepath.Join(root, ".github", "actions", "build-step")
	if err := os.MkdirAll(localDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(localDir, "action.yml"), []byte("name: Local\ninputs:\n  target:\n    required: true\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	resolver := &mockActionResolver{
		yamls: map[string]string{
			"softprops/action-gh-release@v2": "name: GH Release\ninputs:\n  generate_release_notes:\n    required: false\n",
		},
		latest: map[string]string{},
	}
	c := NewCheckerWithResolver(resolver)

	yml := `name: Release
on:
  push:
    tags: ["v*"]
jobs:
  rel:
    runs-on: ubuntu-latest
    steps:
      - uses: ./.github/actions/build-step
        with:
          target: linux
      - uses: softprops/action-gh-release@v2
        with:
          generate_release_notes: true
`
	report, err := c.CheckWorkflow(context.Background(), root, "release.yml", yml, true)
	if err != nil {
		t.Fatalf("CheckWorkflow failed: %v", err)
	}

	foundPermWarn := false
	for _, d := range report.Diagnostics {
		if d.Kind == "release-permissions" {
			foundPermWarn = true
		}
	}
	if !foundPermWarn {
		t.Fatalf("expected release-permissions warning, got %#v", report.Diagnostics)
	}
}
