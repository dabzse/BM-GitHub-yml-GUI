package gitops

import (
	"context"
	"strings"
	"testing"
)

func TestGetStatusNonGitDir(t *testing.T) {
	dir := t.TempDir()
	st, err := GetStatus(context.Background(), dir)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if st.IsRepo {
		t.Fatalf("expected IsRepo == false for empty temp dir")
	}
}

func TestCreateAndPushTagRejectsInvalidTagNames(t *testing.T) {
	dir := t.TempDir()
	for _, bad := range []string{"", "v1.0.0 bad", "../tag", "tag with spaces"} {
		if _, err := CreateAndPushTag(context.Background(), dir, bad, ""); err == nil {
			t.Errorf("expected error for invalid tag %q", bad)
		}
	}
}

func TestPushTagsNonGitDirReturnsError(t *testing.T) {
	dir := t.TempDir()
	if _, err := PushTags(context.Background(), dir); err == nil {
		t.Fatal("expected error for non-git directory")
	}
}

func TestRunProjectCommandExecutesInRoot(t *testing.T) {
	dir := t.TempDir()
	if _, err := RunProjectCommand(context.Background(), dir, "   "); err == nil {
		t.Fatal("expected error for empty command")
	}
	res, err := RunProjectCommand(context.Background(), dir, "echo hello-terminal")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !res.Success || !strings.Contains(res.Output, "hello-terminal") {
		t.Fatalf("unexpected command result: %#v", res)
	}
}
