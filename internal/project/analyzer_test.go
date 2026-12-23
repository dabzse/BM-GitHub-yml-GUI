package project

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func hasWorkflowEntry(entries []ProjectEntry, relPath string) bool {
	for _, entry := range entries {
		if entry.RelativePath == relPath && entry.IsWorkflow {
			return true
		}
		if hasWorkflowEntry(entry.Children, relPath) {
			return true
		}
	}
	return false
}

func TestAnalyzeDetectsStacksAndWorkflowTree(t *testing.T) {
	root := t.TempDir()

	// Create Go + CMake/Qt + workflow files.
	if err := os.WriteFile(filepath.Join(root, "go.mod"), []byte("module example.com/app\n\ngo 1.26.0\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "CMakeLists.txt"), []byte("cmake_minimum_required(VERSION 3.24)\nfind_package(Qt6 REQUIRED COMPONENTS Widgets)\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	wfDir := filepath.Join(root, ".github", "workflows")
	if err := os.MkdirAll(wfDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(wfDir, "ci.yml"), []byte("name: CI\non: push\njobs:\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	analysis, err := Analyze(context.Background(), root)
	if err != nil {
		t.Fatalf("Analyze failed: %v", err)
	}
	if !analysis.WorkflowsDirExists || len(analysis.Workflows) != 1 {
		t.Fatalf("expected 1 workflow, got %#v (exists=%v)", analysis.Workflows, analysis.WorkflowsDirExists)
	}

	found := map[string]bool{}
	for _, s := range analysis.Stacks {
		found[s.Name] = true
	}
	for _, want := range []string{"Go", "C / C++", "Qt"} {
		if !found[want] {
			t.Errorf("expected detected stack %q, got %#v", want, analysis.Stacks)
		}
	}

	if !hasWorkflowEntry(analysis.Tree, ".github/workflows/ci.yml") {
		t.Fatalf("expected .github/workflows/ci.yml in tree with IsWorkflow=true, got %#v", analysis.Tree)
	}
}

func TestParseGitHubOwnerRepo(t *testing.T) {
	cases := map[string]string{
		"git@github.com:BM/BM-GitHub-yml-GUI.git":       "BM/BM-GitHub-yml-GUI",
		"https://github.com/BM/BM-GitHub-yml-GUI.git":   "BM/BM-GitHub-yml-GUI",
		"https://github.com/BM/BM-GitHub-yml-GUI":       "BM/BM-GitHub-yml-GUI",
		"https://gitlab.com/someone/repo.git":           "",
	}
	for input, want := range cases {
		if got := parseGitHubOwnerRepo(input); got != want {
			t.Errorf("parseGitHubOwnerRepo(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestParseGHAuthStatus(t *testing.T) {
	t.Run("modern account wording", func(t *testing.T) {
		var s GHStatus
		out := "github.com\n  ✓ Logged in to github.com account dabzse (keyring)\n  - Git operations protocol: https\n"
		parseGHAuthStatus(out, nil, &s)
		if !s.Authenticated || s.Account != "dabzse" {
			t.Fatalf("expected authenticated account dabzse, got auth=%v acc=%q summary=%q", s.Authenticated, s.Account, s.Summary)
		}
	})

	t.Run("legacy as wording", func(t *testing.T) {
		var s GHStatus
		out := "github.com\n  ✓ Logged in to github.com as legacyuser (/home/u/.config/gh/hosts.yml)\n"
		parseGHAuthStatus(out, nil, &s)
		if !s.Authenticated || s.Account != "legacyuser" {
			t.Fatalf("expected authenticated account legacyuser, got auth=%v acc=%q", s.Authenticated, s.Account)
		}
	})

	t.Run("not logged in error", func(t *testing.T) {
		var s GHStatus
		parseGHAuthStatus("You are not logged into any GitHub hosts.", errors.New("exit status 1"), &s)
		if s.Authenticated || s.Account != "" || s.Summary == "" {
			t.Fatalf("expected unauthenticated status with summary, got %+v", s)
		}
	})

	t.Run("multiple accounts selects active true even when listed first", func(t *testing.T) {
		var s GHStatus
		out := "github.com\n" +
			"  ✓ Logged in to github.com account primary-work (keyring)\n" +
			"  - Active account: true\n" +
			"  - Git operations protocol: https\n\n" +
			"  ✓ Logged in to github.com account personal-oss (keyring)\n" +
			"  - Active account: false\n" +
			"  - Git operations protocol: https\n"
		parseGHAuthStatus(out, nil, &s)
		if !s.Authenticated || s.Account != "primary-work" {
			t.Fatalf("expected active account primary-work, got %+v", s)
		}
		if len(s.Accounts) != 2 || s.Accounts[0] != "primary-work" || s.Accounts[1] != "personal-oss" {
			t.Fatalf("expected both accounts collected, got %#v", s.Accounts)
		}
	})
}
