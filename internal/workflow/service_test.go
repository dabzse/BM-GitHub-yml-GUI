package workflow

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseExtractsTriggersJobsAndUsesWithLines(t *testing.T) {
	yml := `name: Build and Release
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: write

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: ./.github/actions/local-step
`
	parsed := Parse(yml)
	if parsed.ParseError != "" {
		t.Fatalf("unexpected parse error: %s", parsed.ParseError)
	}
	if parsed.Name != "Build and Release" {
		t.Fatalf("expected name 'Build and Release', got %q", parsed.Name)
	}
	if len(parsed.Triggers) != 2 || parsed.Triggers[0] != "push" || parsed.Triggers[1] != "workflow_dispatch" {
		t.Fatalf("unexpected triggers: %#v", parsed.Triggers)
	}
	if parsed.Permissions != "contents: write" {
		t.Fatalf("unexpected permissions: %q", parsed.Permissions)
	}
	if len(parsed.Jobs) != 1 || parsed.Jobs[0].ID != "build" || parsed.Jobs[0].StepCount != 2 {
		t.Fatalf("unexpected jobs: %#v", parsed.Jobs)
	}
	if len(parsed.UsesRefs) != 2 {
		t.Fatalf("expected 2 uses refs, got %d", len(parsed.UsesRefs))
	}

	first := parsed.UsesRefs[0]
	if first.OwnerRepo != "actions/checkout" || first.Ref != "v4" || first.IsLocal || first.Line != 15 {
		t.Fatalf("unexpected first uses ref: %#v", first)
	}
	if len(first.WithKeys) != 1 || first.WithKeys[0] != "fetch-depth" {
		t.Fatalf("unexpected with keys: %#v", first.WithKeys)
	}

	second := parsed.UsesRefs[1]
	if !second.IsLocal || second.OwnerRepo != "./.github/actions/local-step" {
		t.Fatalf("expected local action ref, got %#v", second)
	}
}

func TestResolveWorkflowPathRejectsTraversal(t *testing.T) {
	root := t.TempDir()
	badNames := []string{"../evil.yml", "sub/ci.yml", "readme.txt", "", ".."}
	for _, name := range badNames {
		if _, _, err := ResolveWorkflowPath(root, name); err == nil {
			t.Errorf("expected error for %q, got nil", name)
		}
	}

	full, rel, err := ResolveWorkflowPath(root, "ci.yml")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if rel != ".github/workflows/ci.yml" {
		t.Fatalf("unexpected rel path: %q", rel)
	}
	if full != filepath.Join(root, ".github", "workflows", "ci.yml") {
		t.Fatalf("unexpected full path: %q", full)
	}
}

func TestCreateSaveAndListWorkflows(t *testing.T) {
	root := t.TempDir()

	doc, err := CreateStarter(root, "release.yml")
	if err != nil {
		t.Fatalf("CreateStarter failed: %v", err)
	}
	if doc.Parsed.Name != "Release" || len(doc.Parsed.UsesRefs) < 2 {
		t.Fatalf("unexpected starter doc: %#v", doc.Parsed)
	}

	// Creating the same file again must fail rather than overwrite.
	if _, err := CreateStarter(root, "release.yml"); err == nil {
		t.Fatalf("expected error creating duplicate release.yml")
	}

	if _, err := Save(root, "ci.yml", "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n"); err != nil {
		t.Fatalf("Save ci.yml failed: %v", err)
	}

	list, exists := ListWorkflows(root)
	if !exists {
		t.Fatalf("expected workflows dir to exist")
	}
	if len(list) != 2 || list[0].FileName != "ci.yml" || list[1].FileName != "release.yml" {
		t.Fatalf("expected ci.yml then release.yml, got %#v", list)
	}

	if _, err := os.Stat(filepath.Join(root, ".github", "workflows", "ci.yml")); err != nil {
		t.Fatalf("expected ci.yml on disk: %v", err)
	}
}

func TestBuildTemplateForStacksMatchesDetectedTech(t *testing.T) {
	wailsCI := BuildTemplateForStacks("ci.yml", []string{"Go", "Wails"})
	if !stringsContainsAll(wailsCI, "libwebkit2gtk-4.1-dev", "go test") {
		t.Fatalf("unexpected Wails CI template: %s", wailsCI)
	}

	cppCI := BuildTemplateForStacks("ci.yml", []string{"C / C++", "Qt"})
	if !stringsContainsAll(cppCI, "cmake -B build", "ctest") {
		t.Fatalf("unexpected C++/Qt CI template: %s", cppCI)
	}

	rustRel := BuildTemplateForStacks("release.yml", []string{"Rust"})
	if !stringsContainsAll(rustRel, "cargo build --release", "action-gh-release") {
		t.Fatalf("unexpected Rust release template: %s", rustRel)
	}
}

func stringsContainsAll(s string, subs ...string) bool {
	for _, sub := range subs {
		if !strings.Contains(s, sub) {
			return false
		}
	}
	return true
}
