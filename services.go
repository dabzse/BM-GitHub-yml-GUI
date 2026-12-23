package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"bm-github-yml-gui/internal/checker"
	"bm-github-yml-gui/internal/ghruns"
	"bm-github-yml-gui/internal/gitops"
	"bm-github-yml-gui/internal/project"
	"bm-github-yml-gui/internal/workflow"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const maxPreviewBytes = 64 * 1024

// InitialState is returned when the GUI boots so it can open a CLI-supplied
// directory or the current working directory right away.
type InitialState struct {
	Project        *project.ProjectAnalysis `json:"project,omitempty"`
	RecentProjects []string                 `json:"recentProjects"`
	InitialError   string                   `json:"initialError,omitempty"`
}

// FilePreview holds a read-only snippet of a non-workflow project file for context.
type FilePreview struct {
	RelativePath string `json:"relativePath"`
	Content      string `json:"content"`
	Truncated    bool   `json:"truncated"`
}

// ProjectService exposes directory selection, project analysis, and file inspection to the frontend.
type ProjectService struct {
	app         *application.App
	win         application.Window
	initialPath string
}

func (s *ProjectService) setRuntime(app *application.App, win application.Window, initialPath string) {
	s.app = app
	s.win = win
	s.initialPath = initialPath
}

// GetInitialState loads recent projects and opens the initial directory (CLI argument or CWD).
func (s *ProjectService) GetInitialState() (*InitialState, error) {
	recent := loadRecentProjects()
	state := &InitialState{
		RecentProjects: recent,
	}

	target := strings.TrimSpace(s.initialPath)
	if target == "" {
		if cwd, err := os.Getwd(); err == nil {
			target = resolveInitialWorkingDir(cwd)
		}
	}

	if target != "" {
		analysis, err := s.OpenProject(target)
		if err != nil {
			state.InitialError = err.Error()
		} else {
			state.Project = analysis
			state.RecentProjects = loadRecentProjects()
		}
	}
	return state, nil
}

// PickProjectDirectory opens a native OS folder chooser and analyzes the chosen project.
func (s *ProjectService) PickProjectDirectory() (*project.ProjectAnalysis, error) {
	if s.app == nil {
		return nil, errors.New("application runtime not initialized")
	}
	dialog := s.app.Dialog.OpenFile().
		SetTitle("Open Project Folder").
		CanChooseDirectories(true).
		CanChooseFiles(false).
		ShowHiddenFiles(true)
	if s.win != nil {
		dialog.AttachToWindow(s.win)
	}

	selected, err := dialog.PromptForSingleSelection()
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(selected) == "" {
		return nil, nil
	}
	return s.OpenProject(selected)
}

// OpenProject analyzes a project root directory and records it in the recent list.
func (s *ProjectService) OpenProject(path string) (*project.ProjectAnalysis, error) {
	clean := strings.TrimSpace(path)
	if clean == "" {
		return nil, errors.New("project path cannot be empty")
	}
	analysis, err := project.Analyze(context.Background(), clean)
	if err != nil {
		return nil, err
	}
	saveRecentProject(analysis.RootPath)
	return analysis, nil
}

// GetRecentProjects returns the list of recently opened project paths.
func (s *ProjectService) GetRecentProjects() []string {
	return loadRecentProjects()
}

// ReadProjectFile returns a safe, size-bounded read-only view of a file inside the opened project.
func (s *ProjectService) ReadProjectFile(projectRoot, relPath string) (*FilePreview, error) {
	absRoot, err := filepath.Abs(projectRoot)
	if err != nil {
		return nil, err
	}
	cleanRel := filepath.Clean(relPath)
	if filepath.IsAbs(cleanRel) || strings.HasPrefix(cleanRel, "..") {
		return nil, errors.New("invalid relative file path")
	}
	target := filepath.Join(absRoot, cleanRel)
	relCheck, err := filepath.Rel(absRoot, target)
	if err != nil || strings.HasPrefix(relCheck, "..") {
		return nil, errors.New("access outside project root denied")
	}

	info, err := os.Stat(target)
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		return nil, errors.New("cannot preview a directory")
	}

	raw, err := os.ReadFile(target)
	if err != nil {
		return nil, err
	}
	truncated := false
	if len(raw) > maxPreviewBytes {
		raw = raw[:maxPreviewBytes]
		truncated = true
	}
	if !utf8.Valid(raw) {
		return nil, errors.New("binary file preview is not supported")
	}

	return &FilePreview{
		RelativePath: filepath.ToSlash(cleanRel),
		Content:      string(raw),
		Truncated:    truncated,
	}, nil
}

// WorkflowService exposes loading, saving, creating, live-parsing, and linting .github/workflows/*.yml files.
type WorkflowService struct {
	checker *checker.Checker
}

func (s *WorkflowService) getChecker() *checker.Checker {
	if s.checker == nil {
		s.checker = checker.NewChecker()
	}
	return s.checker
}

// LoadWorkflow loads and parses a workflow file from .github/workflows/.
func (s *WorkflowService) LoadWorkflow(projectRoot, fileName string) (*workflow.WorkflowDocument, error) {
	return workflow.Load(projectRoot, fileName)
}

// SaveWorkflow writes a workflow file to .github/workflows/ and returns updated parsed metadata.
func (s *WorkflowService) SaveWorkflow(projectRoot, fileName, content string) (*workflow.WorkflowDocument, error) {
	return workflow.Save(projectRoot, fileName, content)
}

// CreateWorkflow creates a minimal starter workflow file (e.g. ci.yml or release.yml).
func (s *WorkflowService) CreateWorkflow(projectRoot, fileName string) (*workflow.WorkflowDocument, error) {
	return workflow.CreateStarter(projectRoot, fileName)
}

// CreateWorkflowForStacks creates a starter workflow tailored to the detected project stacks.
func (s *WorkflowService) CreateWorkflowForStacks(projectRoot, fileName string, stackNames []string) (*workflow.WorkflowDocument, error) {
	return workflow.CreateStarterForStacks(projectRoot, fileName, stackNames)
}

// ParseWorkflowPreview parses in-memory YAML content for instant inspector feedback while editing.
func (s *WorkflowService) ParseWorkflowPreview(content string) workflow.WorkflowParsed {
	return workflow.Parse(content)
}

// CheckWorkflow runs actionlint, dynamic uses:/action.yml verification, and best-practice checks.
func (s *WorkflowService) CheckWorkflow(projectRoot, fileName, content string, fetchRemote bool) (*checker.CheckReport, error) {
	return s.getChecker().CheckWorkflow(context.Background(), projectRoot, fileName, content, fetchRemote)
}

// CheckAllWorkflows checks every workflow file in .github/workflows/ (pre-commit / pre-push gate).
func (s *WorkflowService) CheckAllWorkflows(projectRoot string, fetchRemote bool) ([]*checker.CheckReport, error) {
	summaries, exists := workflow.ListWorkflows(projectRoot)
	if !exists || len(summaries) == 0 {
		return nil, nil
	}
	reports := make([]*checker.CheckReport, 0, len(summaries))
	for _, sum := range summaries {
		doc, err := workflow.Load(projectRoot, sum.FileName)
		if err != nil {
			continue
		}
		rep, err := s.getChecker().CheckWorkflow(context.Background(), projectRoot, doc.FileName, doc.Content, fetchRemote)
		if err != nil {
			return nil, err
		}
		reports = append(reports, rep)
	}
	return reports, nil
}

// GitActionsService exposes git commit/push/tag operations and `gh` workflow run monitoring.
type GitActionsService struct{}

// GetGitWorkflowStatus inspects git branch, upstream, dirty workflow files, and latest tag.
func (s *GitActionsService) GetGitWorkflowStatus(projectRoot string) (*gitops.GitWorkflowStatus, error) {
	return gitops.GetStatus(context.Background(), projectRoot)
}

// CommitWorkflows stages and commits changes under .github/workflows/.
func (s *GitActionsService) CommitWorkflows(projectRoot, message string) (*gitops.GitOpResult, error) {
	return gitops.CommitWorkflows(context.Background(), projectRoot, message)
}

// PushBranch pushes the current branch to its remote.
func (s *GitActionsService) PushBranch(projectRoot string) (*gitops.GitOpResult, error) {
	return gitops.PushBranch(context.Background(), projectRoot)
}

// PushTags pushes local tags to the repository remote (`git push <remote> --tags`).
func (s *GitActionsService) PushTags(projectRoot string) (*gitops.GitOpResult, error) {
	return gitops.PushTags(context.Background(), projectRoot)
}

// RunProjectCommand executes a shell command inside projectRoot for the bottom terminal panel.
func (s *GitActionsService) RunProjectCommand(projectRoot, command string) (*gitops.GitOpResult, error) {
	return gitops.RunProjectCommand(context.Background(), projectRoot, command)
}

// GetGHStatus inspects active and logged-in GitHub CLI accounts.
func (s *GitActionsService) GetGHStatus(projectRoot string) project.GHStatus {
	return project.InspectGH(context.Background(), projectRoot)
}

// SwitchGHAccount switches the active `gh` CLI account via `gh auth switch --user`.
func (s *GitActionsService) SwitchGHAccount(projectRoot, account string) (*gitops.GitOpResult, error) {
	return gitops.SwitchGHAccount(context.Background(), projectRoot, account)
}

// LoginGHWithToken logs into a GitHub account via `gh auth login --with-token`.
func (s *GitActionsService) LoginGHWithToken(projectRoot, token string) (*gitops.GitOpResult, error) {
	return gitops.LoginGHWithToken(context.Background(), projectRoot, token)
}

// CreateAndPushTag creates a git tag and pushes it to origin.
func (s *GitActionsService) CreateAndPushTag(projectRoot, tag, message string) (*gitops.GitOpResult, error) {
	return gitops.CreateAndPushTag(context.Background(), projectRoot, tag, message)
}

// ListRuns returns recent GitHub Actions workflow runs via `gh run list`.
func (s *GitActionsService) ListRuns(projectRoot string, limit int) ([]ghruns.WorkflowRun, error) {
	return ghruns.ListRuns(context.Background(), projectRoot, limit)
}

// GetRunDetail returns job and step status breakdown for a workflow run.
func (s *GitActionsService) GetRunDetail(projectRoot string, runID int64) (*ghruns.RunDetail, error) {
	return ghruns.GetRunDetail(context.Background(), projectRoot, runID)
}

// DiagnoseRunFailure fetches failed logs and returns documentation-backed hints.
func (s *GitActionsService) DiagnoseRunFailure(projectRoot string, runID int64) (*ghruns.FailureDiagnosis, error) {
	return ghruns.DiagnoseRunFailure(context.Background(), projectRoot, runID)
}

// RerunFailed triggers `gh run rerun --failed` for a run.
func (s *GitActionsService) RerunFailed(projectRoot string, runID int64) (string, error) {
	return ghruns.RerunFailed(context.Background(), projectRoot, runID)
}

func resolveInitialWorkingDir(cwd string) string {
	if filepath.Base(cwd) != "bin" {
		return cwd
	}
	parent := filepath.Dir(cwd)
	for _, marker := range []string{".git", ".github", "go.mod"} {
		if _, err := os.Stat(filepath.Join(parent, marker)); err == nil {
			return parent
		}
	}
	return cwd
}

func recentConfigPath() string {
	dir, err := os.UserConfigDir()
	if err != nil || dir == "" {
		return filepath.Join(os.TempDir(), "bm-github-yml-gui-recent.json")
	}
	return filepath.Join(dir, "bm-github-yml-gui", "recent.json")
}

func loadRecentProjects() []string {
	data, err := os.ReadFile(recentConfigPath())
	if err != nil {
		return nil
	}
	var list []string
	if err := json.Unmarshal(data, &list); err != nil {
		return nil
	}
	var valid []string
	for _, p := range list {
		if st, err := os.Stat(p); err == nil && st.IsDir() {
			valid = append(valid, p)
		}
	}
	return valid
}

func saveRecentProject(path string) {
	existing := loadRecentProjects()
	updated := []string{path}
	for _, p := range existing {
		if p != path {
			updated = append(updated, p)
		}
		if len(updated) >= 8 {
			break
		}
	}
	cfgPath := recentConfigPath()
	if err := os.MkdirAll(filepath.Dir(cfgPath), 0o755); err != nil {
		return
	}
	data, err := json.MarshalIndent(updated, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(cfgPath, data, 0o644)
}
