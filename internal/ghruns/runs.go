package ghruns

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

// WorkflowRun summarizes one GitHub Actions workflow run from `gh run list`.
type WorkflowRun struct {
	DatabaseID   int64  `json:"databaseId"`
	DisplayTitle string `json:"displayTitle"`
	WorkflowName string `json:"workflowName"`
	HeadBranch   string `json:"headBranch"`
	Event        string `json:"event"`
	Status       string `json:"status"`
	Conclusion   string `json:"conclusion"`
	CreatedAt    string `json:"createdAt"`
	URL          string `json:"url"`
}

// RunStep represents a single step inside a GitHub Actions job.
type RunStep struct {
	Number     int    `json:"number"`
	Name       string `json:"name"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion"`
}

// RunJob represents one job inside a workflow run.
type RunJob struct {
	DatabaseID int64     `json:"databaseId"`
	Name       string    `json:"name"`
	Status     string    `json:"status"`
	Conclusion string    `json:"conclusion"`
	Steps      []RunStep `json:"steps"`
}

// RunDetail provides full job/step breakdown for a workflow run.
type RunDetail struct {
	DatabaseID   int64    `json:"databaseId"`
	DisplayTitle string   `json:"displayTitle"`
	WorkflowName string   `json:"workflowName"`
	HeadBranch   string   `json:"headBranch"`
	Event        string   `json:"event"`
	Status       string   `json:"status"`
	Conclusion   string   `json:"conclusion"`
	URL          string   `json:"url"`
	Jobs         []RunJob `json:"jobs"`
}

// DiagnosisHint links a detected failure pattern to documentation and a fix.
type DiagnosisHint struct {
	Title      string `json:"title"`
	Cause      string `json:"cause"`
	Suggestion string `json:"suggestion"`
	DocURL     string `json:"docUrl"`
}

// FailureDiagnosis contains the failed log excerpt and matched documentation-backed hints.
type FailureDiagnosis struct {
	RunID      int64           `json:"runId"`
	FailedLog  string          `json:"failedLog"`
	Hints      []DiagnosisHint `json:"hints"`
	Summary    string          `json:"summary"`
	FetchedErr string          `json:"fetchedErr,omitempty"`
}

func runGH(ctx context.Context, root string, timeout time.Duration, args ...string) (string, error) {
	if _, err := exec.LookPath("gh"); err != nil {
		return "", errors.New("gh CLI not found in PATH")
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, "gh", args...)
	cmd.Dir = root
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if err != nil {
		errMsg := strings.TrimSpace(stderr.String())
		if errMsg == "" {
			errMsg = strings.TrimSpace(stdout.String())
		}
		if errMsg != "" {
			return stdout.String(), errors.New(errMsg)
		}
		return stdout.String(), err
	}
	return stdout.String(), nil
}

// ListRuns returns recent GitHub Actions runs for the repository.
func ListRuns(ctx context.Context, root string, limit int) ([]WorkflowRun, error) {
	if limit <= 0 || limit > 50 {
		limit = 15
	}
	out, err := runGH(ctx, root, 12*time.Second,
		"run", "list",
		"--limit", fmt.Sprintf("%d", limit),
		"--json", "databaseId,displayTitle,workflowName,headBranch,event,status,conclusion,createdAt,url",
	)
	if err != nil {
		return nil, err
	}
	var runs []WorkflowRun
	if err := json.Unmarshal([]byte(out), &runs); err != nil {
		return nil, err
	}
	return runs, nil
}

// GetRunDetail returns job and step statuses for a specific run ID.
func GetRunDetail(ctx context.Context, root string, runID int64) (*RunDetail, error) {
	if runID <= 0 {
		return nil, errors.New("invalid run ID")
	}
	out, err := runGH(ctx, root, 12*time.Second,
		"run", "view", fmt.Sprintf("%d", runID),
		"--json", "databaseId,displayTitle,workflowName,headBranch,event,status,conclusion,url,jobs",
	)
	if err != nil {
		return nil, err
	}
	var detail RunDetail
	if err := json.Unmarshal([]byte(out), &detail); err != nil {
		return nil, err
	}
	return &detail, nil
}

// RerunFailed triggers `gh run rerun <id> --failed`.
func RerunFailed(ctx context.Context, root string, runID int64) (string, error) {
	if runID <= 0 {
		return "", errors.New("invalid run ID")
	}
	out, err := runGH(ctx, root, 15*time.Second, "run", "rerun", fmt.Sprintf("%d", runID), "--failed")
	if err != nil {
		return "", err
	}
	msg := strings.TrimSpace(out)
	if msg == "" {
		msg = fmt.Sprintf("Requested rerun of failed jobs for run #%d", runID)
	}
	return msg, nil
}

// DiagnoseRunFailure fetches failed logs via `gh run view --log-failed` and produces documentation hints.
func DiagnoseRunFailure(ctx context.Context, root string, runID int64) (*FailureDiagnosis, error) {
	if runID <= 0 {
		return nil, errors.New("invalid run ID")
	}
	out, err := runGH(ctx, root, 20*time.Second, "run", "view", fmt.Sprintf("%d", runID), "--log-failed")
	diag := &FailureDiagnosis{RunID: runID}
	if err != nil {
		diag.FetchedErr = err.Error()
		return diag, err
	}

	const maxLogBytes = 32 * 1024
	trimmed := strings.TrimSpace(out)
	if len(trimmed) > maxLogBytes {
		trimmed = "... (truncated) ...\n" + trimmed[len(trimmed)-maxLogBytes:]
	}
	diag.FailedLog = trimmed
	diag.Hints = AnalyzeFailureLog(trimmed)
	if len(diag.Hints) > 0 {
		diag.Summary = fmt.Sprintf("Matched %d known failure pattern(s).", len(diag.Hints))
	} else {
		diag.Summary = "No known signature matched; inspect the failed log excerpt below."
	}
	return diag, nil
}

type failureRule struct {
	match func(lower string) bool
	hint  DiagnosisHint
}

var failureRules = []failureRule{
	{
		match: func(l string) bool {
			return strings.Contains(l, "resource not accessible by integration") ||
				(strings.Contains(l, "403") && strings.Contains(l, "release"))
		},
		hint: DiagnosisHint{
			Title:      "Insufficient GITHUB_TOKEN permissions (HTTP 403)",
			Cause:      "The workflow token lacks write access to repository contents or releases.",
			Suggestion: "Add `permissions: { contents: write }` at the workflow or job level in release.yml.",
			DocURL:     "https://docs.github.com/en/actions/security-for-github-actions/security-guides/automatic-token-authentication",
		},
	},
	{
		match: func(l string) bool {
			return strings.Contains(l, "unable to resolve action") ||
				(strings.Contains(l, "could not find") && strings.Contains(l, "action.yml"))
		},
		hint: DiagnosisHint{
			Title:      "Unresolved `uses:` action or tag",
			Cause:      "The referenced action repository, subpath, or tag/branch does not exist.",
			Suggestion: "Run the built-in Check tab before pushing to verify every `uses: owner/repo@ref` against GitHub.",
			DocURL:     "https://docs.github.com/en/actions/using-workflows/workflow-syntax-for-github-actions#jobsjob_idstepsuses",
		},
	},
	{
		match: func(l string) bool {
			return strings.Contains(l, "input required and not supplied") ||
				strings.Contains(l, "unexpected input")
		},
		hint: DiagnosisHint{
			Title:      "Invalid or missing `with:` action input",
			Cause:      "An action received an unknown input name or missed a required input.",
			Suggestion: "Run Check (`uses:` validator) to validate all `with:` keys against the action's action.yml.",
			DocURL:     "https://docs.github.com/en/actions/sharing-automations/creating-actions/metadata-syntax-for-github-actions#inputs",
		},
	},
	{
		match: func(l string) bool {
			return strings.Contains(l, "no tag") ||
				(strings.Contains(l, "shallow") && strings.Contains(l, "git")) ||
				strings.Contains(l, "describe --tags")
		},
		hint: DiagnosisHint{
			Title:      "Shallow git clone missing tags or commit history",
			Cause:      "`actions/checkout` defaults to `fetch-depth: 1`, which omits full git history and tags.",
			Suggestion: "Add `with: { fetch-depth: 0 }` under `uses: actions/checkout@v4`.",
			DocURL:     "https://github.com/actions/checkout#fetch-all-history-for-all-tags-and-branches",
		},
	},
	{
		match: func(l string) bool {
			return strings.Contains(l, "webkit2gtk") || strings.Contains(l, "gtk+-3.0") || strings.Contains(l, "gtk4")
		},
		hint: DiagnosisHint{
			Title:      "Missing Linux GTK / WebKit2GTK development packages",
			Cause:      "Ubuntu runners do not preinstall GTK3/WebKit2GTK dev headers needed by Wails/GTK apps.",
			Suggestion: "Add `sudo apt-get update && sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev` (and build with `-tags gtk3`).",
			DocURL:     "https://v3.wails.io/getting-started/installation/",
		},
	},
	{
		match: func(l string) bool {
			return strings.Contains(l, "npm ci") && (strings.Contains(l, "package-lock.json") || strings.Contains(l, "in sync"))
		},
		hint: DiagnosisHint{
			Title:      "npm lockfile out of sync or missing",
			Cause:      "`npm ci` requires a committed `package-lock.json` that matches `package.json`.",
			Suggestion: "Run `npm install` locally and commit the updated `package-lock.json`.",
			DocURL:     "https://docs.npmjs.com/cli/commands/npm-ci",
		},
	},
	{
		match: func(l string) bool {
			return strings.Contains(l, "no files were found with the provided path") ||
				strings.Contains(l, "path does not exist")
		},
		hint: DiagnosisHint{
			Title:      "Artifact or release file path not found",
			Cause:      "The build output path passed to `upload-artifact` or `action-gh-release` does not match what the build created.",
			Suggestion: "Verify the working directory, output filename, and `path:` / `files:` glob.",
			DocURL:     "https://github.com/actions/upload-artifact#usage",
		},
	},
	{
		match: func(l string) bool {
			return strings.Contains(l, "permission denied") && !strings.Contains(l, "403")
		},
		hint: DiagnosisHint{
			Title:      "Executable permission denied on script",
			Cause:      "A shell script checked into git may lack the executable bit (+x).",
			Suggestion: "Run `git update-index --chmod=+x <script>` or invoke it via `bash <script>`.",
			DocURL:     "https://docs.github.com/en/actions/using-workflows/workflow-syntax-for-github-actions#jobsjob_idstepsrun",
		},
	},
}

// AnalyzeFailureLog inspects failed step output and returns documentation-backed fix suggestions.
func AnalyzeFailureLog(logText string) []DiagnosisHint {
	lower := strings.ToLower(logText)
	var hints []DiagnosisHint
	for _, rule := range failureRules {
		if rule.match(lower) {
			hints = append(hints, rule.hint)
		}
	}
	return hints
}
