package gitops

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strings"
	"time"
)

// GitOpResult summarizes the outcome of a git command invoked by the GUI.
type GitOpResult struct {
	Success bool   `json:"success"`
	Command string `json:"command"`
	Output  string `json:"output"`
}

// GitWorkflowStatus describes repository readiness for committing/pushing workflows and tags.
type GitWorkflowStatus struct {
	IsRepo             bool     `json:"isRepo"`
	Branch             string   `json:"branch"`
	Remote             string   `json:"remote"`
	HasUpstream        bool     `json:"hasUpstream"`
	WorkflowDirtyFiles []string `json:"workflowDirtyFiles"`
	AllDirtyCount      int      `json:"allDirtyCount"`
	LatestTag          string   `json:"latestTag"`
}

const (
	gitCmdRevParse  = "rev-parse"
	workflowsRelDir = ".github/workflows"
)

var validTagRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$`)

func runGit(ctx context.Context, root string, timeout time.Duration, args ...string) (string, error) {
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, "git", args...)
	cmd.Dir = root
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	combined := strings.TrimSpace(stdout.String() + "\n" + stderr.String())
	return combined, err
}

// GetStatus inspects git branch, upstream, dirty `.github/workflows/` files, and latest tag.
func GetStatus(ctx context.Context, root string) (*GitWorkflowStatus, error) {
	st := &GitWorkflowStatus{}
	inside, err := runGit(ctx, root, 3*time.Second, gitCmdRevParse, "--is-inside-work-tree")
	if err != nil || inside != "true" {
		return st, nil
	}
	st.IsRepo = true
	populateGitMetadata(ctx, root, st)
	inspectDirtyStatus(ctx, root, st)
	return st, nil
}

func populateGitMetadata(ctx context.Context, root string, st *GitWorkflowStatus) {
	if b, err := runGit(ctx, root, 2*time.Second, gitCmdRevParse, "--abbrev-ref", "HEAD"); err == nil {
		st.Branch = b
	}
	if _, err := runGit(ctx, root, 2*time.Second, gitCmdRevParse, "--abbrev-ref", "--symbolic-full-name", "@{u}"); err == nil {
		st.HasUpstream = true
	}
	if remotes, err := runGit(ctx, root, 2*time.Second, "remote"); err == nil {
		st.Remote = pickPreferredRemote(remotes)
	}
	if tags, err := runGit(ctx, root, 2*time.Second, "tag", "--sort=-creatordate"); err == nil && tags != "" {
		st.LatestTag = strings.Split(tags, "\n")[0]
	}
}

func pickPreferredRemote(remotes string) string {
	fields := strings.Fields(remotes)
	if len(fields) == 0 {
		return ""
	}
	for _, r := range fields {
		if r == "origin" {
			return "origin"
		}
	}
	return fields[0]
}

func inspectDirtyStatus(ctx context.Context, root string, st *GitWorkflowStatus) {
	porcelain, err := runGit(ctx, root, 3*time.Second, "status", "--porcelain")
	if err != nil || porcelain == "" {
		return
	}
	for _, line := range strings.Split(porcelain, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		st.AllDirtyCount++
		if len(line) <= 3 {
			continue
		}
		path := strings.TrimSpace(line[3:])
		if strings.Contains(path, workflowsRelDir) || strings.Contains(path, ".github/") {
			st.WorkflowDirtyFiles = append(st.WorkflowDirtyFiles, path)
		}
	}
}

// CommitWorkflows stages `.github/workflows` and creates a commit with message.
func CommitWorkflows(ctx context.Context, root, message string) (*GitOpResult, error) {
	msg := strings.TrimSpace(message)
	if msg == "" {
		return nil, errors.New("commit message cannot be empty")
	}

	if out, err := runGit(ctx, root, 5*time.Second, "add", workflowsRelDir); err != nil {
		return &GitOpResult{Success: false, Command: "git add .github/workflows", Output: out}, err
	}

	// Check whether anything is staged under .github/workflows.
	if diffOut, err := runGit(ctx, root, 3*time.Second, "diff", "--cached", "--name-only", "--", workflowsRelDir); err == nil && strings.TrimSpace(diffOut) == "" {
		return &GitOpResult{
			Success: true,
			Command: "git diff --cached --name-only -- .github/workflows",
			Output:  "No uncommitted workflow changes to commit.",
		}, nil
	}

	out, err := runGit(ctx, root, 8*time.Second, "commit", "-m", msg, "--", workflowsRelDir)
	return &GitOpResult{
		Success: err == nil,
		Command: fmt.Sprintf("git commit -m %q -- .github/workflows", msg),
		Output:  out,
	}, err
}

func requireRepoWithRemote(ctx context.Context, root string) (*GitWorkflowStatus, error) {
	st, err := GetStatus(ctx, root)
	if err != nil {
		return nil, err
	}
	if !st.IsRepo {
		return nil, errors.New("opened directory is not a git repository")
	}
	if st.Remote == "" {
		return nil, errors.New("no git remote configured")
	}
	return st, nil
}

// PushBranch pushes the current branch to its upstream or remote origin.
func PushBranch(ctx context.Context, root string) (*GitOpResult, error) {
	st, err := requireRepoWithRemote(ctx, root)
	if err != nil {
		return nil, err
	}

	args := []string{"push"}
	if !st.HasUpstream && st.Branch != "" && st.Branch != "HEAD" {
		args = []string{"push", "-u", st.Remote, st.Branch}
	}

	out, pushErr := runGit(ctx, root, 25*time.Second, args...)
	return &GitOpResult{
		Success: pushErr == nil,
		Command: "git " + strings.Join(args, " "),
		Output:  out,
	}, pushErr
}

// PushTags runs `git push <remote> --tags` for the opened repository.
func PushTags(ctx context.Context, root string) (*GitOpResult, error) {
	st, err := requireRepoWithRemote(ctx, root)
	if err != nil {
		return nil, err
	}

	args := []string{"push", st.Remote, "--tags"}
	out, pushErr := runGit(ctx, root, 25*time.Second, args...)
	if out == "" && pushErr != nil {
		out = pushErr.Error()
	}
	return &GitOpResult{
		Success: pushErr == nil,
		Command: "git " + strings.Join(args, " "),
		Output:  out,
	}, nil
}

// CreateAndPushTag creates a tag and pushes it to the repository remote.
func CreateAndPushTag(ctx context.Context, root, tag, message string) (*GitOpResult, error) {
	cleanTag := strings.TrimSpace(tag)
	if !validTagRe.MatchString(cleanTag) {
		return nil, fmt.Errorf("invalid tag name %q (e.g. v1.0.0)", tag)
	}

	st, err := requireRepoWithRemote(ctx, root)
	if err != nil {
		return nil, err
	}

	cleanMsg := strings.TrimSpace(message)
	tagArgs := []string{"tag", cleanTag}
	if cleanMsg != "" {
		tagArgs = []string{"tag", "-a", cleanTag, "-m", cleanMsg}
	}
	if out, err := runGit(ctx, root, 5*time.Second, tagArgs...); err != nil {
		return &GitOpResult{
			Success: false,
			Command: "git " + strings.Join(tagArgs, " "),
			Output:  out,
		}, err
	}

	pushArgs := []string{"push", st.Remote, cleanTag}
	out, pushErr := runGit(ctx, root, 25*time.Second, pushArgs...)
	return &GitOpResult{
		Success: pushErr == nil,
		Command: "git " + strings.Join(pushArgs, " "),
		Output:  out,
	}, pushErr
}

// RunProjectCommand executes a shell command inside projectRoot for the embedded terminal panel.
func RunProjectCommand(ctx context.Context, root, command string) (*GitOpResult, error) {
	trimmed := strings.TrimSpace(command)
	if trimmed == "" {
		return nil, errors.New("command cannot be empty")
	}
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() {
		return nil, fmt.Errorf("project directory is not accessible: %q", root)
	}

	cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	var cmd *exec.Cmd
	if runtime.GOOS == "windows" {
		cmd = exec.CommandContext(cctx, "cmd", "/C", trimmed)
	} else {
		cmd = exec.CommandContext(cctx, "sh", "-c", trimmed)
	}
	cmd.Dir = root

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	runErr := cmd.Run()

	combined := strings.TrimSpace(strings.TrimSpace(stdout.String()) + "\n" + strings.TrimSpace(stderr.String()))
	if combined == "" && runErr != nil {
		combined = runErr.Error()
	}
	return &GitOpResult{
		Success: runErr == nil,
		Command: trimmed,
		Output:  combined,
	}, nil
}
