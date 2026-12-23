package project

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"bm-github-yml-gui/internal/workflow"
)

const (
	manifestGoMod          = "go.mod"
	manifestTaskfile       = "Taskfile.yml"
	manifestWailsJSON      = "wails.json"
	manifestCMakeLists     = "CMakeLists.txt"
	manifestBuildGradleKts = "build.gradle.kts"
)

// ProjectAnalysis holds the full snapshot of an opened repository/directory.
type ProjectAnalysis struct {
	RootPath           string                     `json:"rootPath"`
	Name               string                     `json:"name"`
	OpenedAt           string                     `json:"openedAt"`
	Git                GitInfo                    `json:"git"`
	GH                 GHStatus                   `json:"gh"`
	Stacks             []DetectedStack            `json:"stacks"`
	WorkflowsDirExists bool                       `json:"workflowsDirExists"`
	Workflows          []workflow.WorkflowSummary `json:"workflows"`
	Tree               []ProjectEntry             `json:"tree"`
}

// GitInfo summarizes local git state for the opened directory.
type GitInfo struct {
	Installed       bool     `json:"installed"`
	IsRepo          bool     `json:"isRepo"`
	Branch          string   `json:"branch"`
	RemoteName      string   `json:"remoteName"`
	RemoteURL       string   `json:"remoteUrl"`
	GitHubOwnerRepo string   `json:"githubOwnerRepo"`
	DirtyCount      int      `json:"dirtyCount"`
	LatestTag       string   `json:"latestTag"`
	RecentTags      []string `json:"recentTags"`
}

// GHStatus reports whether GitHub CLI is installed and authenticated.
type GHStatus struct {
	Installed     bool     `json:"installed"`
	Version       string   `json:"version"`
	Authenticated bool     `json:"authenticated"`
	Account       string   `json:"account"`
	Accounts      []string `json:"accounts"`
	Summary       string   `json:"summary"`
}

// DetectedStack represents a language, framework, or build tool inferred from project files.
type DetectedStack struct {
	Name     string   `json:"name"`
	Category string   `json:"category"`
	Evidence []string `json:"evidence"`
}

// ProjectEntry represents a file or directory in the shallow project explorer.
type ProjectEntry struct {
	Name         string         `json:"name"`
	RelativePath string         `json:"relativePath"`
	IsDir        bool           `json:"isDir"`
	IsWorkflow   bool           `json:"isWorkflow"`
	Children     []ProjectEntry `json:"children,omitempty"`
}

// Analyze inspects rootDir, extracts git/gh state, detects stacks, lists workflows,
// and builds a shallow explorer tree.
func Analyze(ctx context.Context, rootDir string) (*ProjectAnalysis, error) {
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(absRoot)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		absRoot = filepath.Dir(absRoot)
	}

	workflows, workflowsDirExists := workflow.ListWorkflows(absRoot)

	analysis := &ProjectAnalysis{
		RootPath:           absRoot,
		Name:               filepath.Base(absRoot),
		OpenedAt:           time.Now().Format(time.RFC3339),
		Git:                inspectGit(ctx, absRoot),
		GH:                 InspectGH(ctx, absRoot),
		Stacks:             detectStacks(absRoot),
		WorkflowsDirExists: workflowsDirExists,
		Workflows:          workflows,
		Tree:               buildProjectTree(absRoot, "", 0, 2),
	}

	return analysis, nil
}

func runQuickCmd(ctx context.Context, dir string, timeout time.Duration, name string, args ...string) (string, error) {
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, name, args...)
	if dir != "" {
		cmd.Dir = dir
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	out := strings.TrimSpace(stdout.String())
	if out == "" {
		out = strings.TrimSpace(stderr.String())
	}
	return out, err
}

func inspectGit(ctx context.Context, root string) GitInfo {
	var g GitInfo
	if _, err := exec.LookPath("git"); err != nil {
		return g
	}
	g.Installed = true

	inside, err := runQuickCmd(ctx, root, 2*time.Second, "git", "rev-parse", "--is-inside-work-tree")
	if err != nil || inside != "true" {
		return g
	}
	g.IsRepo = true

	if branch, err := runQuickCmd(ctx, root, 2*time.Second, "git", "rev-parse", "--abbrev-ref", "HEAD"); err == nil {
		g.Branch = branch
	}

	if remoteURL, err := runQuickCmd(ctx, root, 2*time.Second, "git", "remote", "get-url", "origin"); err == nil && remoteURL != "" {
		g.RemoteName = "origin"
		g.RemoteURL = remoteURL
		g.GitHubOwnerRepo = parseGitHubOwnerRepo(remoteURL)
	} else if remotes, err := runQuickCmd(ctx, root, 2*time.Second, "git", "remote"); err == nil && remotes != "" {
		first := strings.Fields(remotes)[0]
		if url, err := runQuickCmd(ctx, root, 2*time.Second, "git", "remote", "get-url", first); err == nil {
			g.RemoteName = first
			g.RemoteURL = url
			g.GitHubOwnerRepo = parseGitHubOwnerRepo(url)
		}
	}

	if statusOut, err := runQuickCmd(ctx, root, 2*time.Second, "git", "status", "--porcelain"); err == nil && statusOut != "" {
		lines := strings.Split(statusOut, "\n")
		g.DirtyCount = len(lines)
	}

	if tagsOut, err := runQuickCmd(ctx, root, 2*time.Second, "git", "tag", "--sort=-creatordate"); err == nil && tagsOut != "" {
		lines := strings.Split(tagsOut, "\n")
		if len(lines) > 5 {
			lines = lines[:5]
		}
		g.RecentTags = lines
		g.LatestTag = lines[0]
	}

	return g
}

var githubRepoPattern = regexp.MustCompile(`github\.com[:/]([^/]+/[^/]+?)(?:\.git)?$`)

func parseGitHubOwnerRepo(remoteURL string) string {
	trimmed := strings.TrimSpace(remoteURL)
	trimmed = strings.TrimSuffix(trimmed, "/")
	matches := githubRepoPattern.FindStringSubmatch(trimmed)
	if len(matches) == 2 {
		return matches[1]
	}
	return ""
}

// InspectGH inspects GitHub CLI (`gh`) installation, active account, and all logged-in accounts.
func InspectGH(ctx context.Context, root string) GHStatus {
	var s GHStatus
	if _, err := exec.LookPath("gh"); err != nil {
		s.Summary = "gh CLI not found in PATH"
		return s
	}
	s.Installed = true

	if verOut, err := runQuickCmd(ctx, root, 2*time.Second, "gh", "--version"); err == nil {
		firstLine := strings.Split(verOut, "\n")[0]
		s.Version = strings.TrimSpace(strings.TrimPrefix(firstLine, "gh version "))
	}

	authOut, err := runQuickCmd(ctx, root, 3*time.Second, "gh", "auth", "status")
	parseGHAuthStatus(authOut, err, &s)
	return s
}

func parseGHAuthStatus(authOut string, err error, s *GHStatus) {
	if err != nil {
		s.Authenticated = false
		s.Summary = firstLineOrDefault(authOut, "Not logged in (run gh auth login)")
		return
	}

	s.Authenticated = true
	currentAcc := ""
	activeFound := false
	for _, line := range strings.Split(authOut, "\n") {
		currentAcc, activeFound = parseGHAuthLine(line, currentAcc, activeFound, s)
	}
	if s.Summary == "" {
		s.Summary = "Authenticated"
	}
}

func firstLineOrDefault(text, fallback string) string {
	if text == "" {
		return fallback
	}
	return strings.Split(text, "\n")[0]
}

func parseGHAuthLine(line, currentAcc string, activeFound bool, s *GHStatus) (string, bool) {
	if isGHLoggedInLine(line) {
		acc := extractGHAccount(line)
		s.Accounts = appendUniqueAccount(s.Accounts, acc)
		applyFallbackAccountAndSummary(line, acc, activeFound, s)
		return acc, activeFound
	}
	if currentAcc != "" && strings.Contains(strings.ToLower(line), "active account: true") {
		s.Account = currentAcc
		return currentAcc, true
	}
	return currentAcc, activeFound
}

func isGHLoggedInLine(line string) bool {
	return strings.Contains(line, "Logged in to") && !strings.Contains(line, "Failed to log in")
}

func applyFallbackAccountAndSummary(line, acc string, activeFound bool, s *GHStatus) {
	if activeFound {
		return
	}
	if s.Account == "" {
		s.Account = acc
	}
	s.Summary = strings.TrimSpace(line)
}

func appendUniqueAccount(list []string, acc string) []string {
	if acc == "" {
		return list
	}
	for _, existing := range list {
		if existing == acc {
			return list
		}
	}
	return append(list, acc)
}

func extractGHAccount(line string) string {
	for _, marker := range []string{"account "} {
		if acc := extractWordAfter(line, marker); acc != "" {
			return acc
		}
	}
	if strings.Contains(line, "Logged in") {
		if acc := extractWordAfter(line, " as "); acc != "" {
			return acc
		}
	}
	return ""
}

func extractWordAfter(line, marker string) string {
	idx := strings.Index(line, marker)
	if idx < 0 {
		return ""
	}
	fields := strings.Fields(line[idx+len(marker):])
	if len(fields) == 0 {
		return ""
	}
	return strings.Trim(fields[0], "(),:")
}

func fileExists(root, rel string) bool {
	_, err := os.Stat(filepath.Join(root, rel))
	return err == nil
}

func existingFiles(root string, candidates ...string) []string {
	var found []string
	for _, f := range candidates {
		if fileExists(root, f) {
			found = append(found, f)
		}
	}
	return found
}

func findExtFile(root, ext string) (string, bool) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return "", false
	}
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(strings.ToLower(e.Name()), ext) {
			return e.Name(), true
		}
	}
	return "", false
}

func detectStacks(root string) []DetectedStack {
	var stacks []DetectedStack
	stacks = append(stacks, detectGoAndWails(root)...)
	stacks = append(stacks, detectCppAndQt(root)...)
	stacks = append(stacks, detectNodeAndPython(root)...)
	stacks = append(stacks, detectDotNetAndJVM(root)...)
	stacks = append(stacks, detectBuildTooling(root)...)
	return stacks
}

func detectGoAndWails(root string) []DetectedStack {
	var stacks []DetectedStack
	if fileExists(root, manifestGoMod) {
		ev := existingFiles(root, manifestGoMod, "go.work")
		stacks = append(stacks, DetectedStack{Name: "Go", Category: "Language", Evidence: ev})
	}
	if isWailsProject(root) {
		ev := existingFiles(root, manifestGoMod, manifestTaskfile, manifestWailsJSON)
		stacks = append(stacks, DetectedStack{Name: "Wails", Category: "Framework", Evidence: ev})
	}
	return stacks
}

func isWailsProject(root string) bool {
	if !fileExists(root, manifestGoMod) {
		return false
	}
	if !fileExists(root, manifestTaskfile) && !fileExists(root, manifestWailsJSON) {
		return false
	}
	data, err := os.ReadFile(filepath.Join(root, manifestGoMod))
	return err == nil && strings.Contains(string(data), "github.com/wailsapp/wails")
}

func detectCppAndQt(root string) []DetectedStack {
	var stacks []DetectedStack
	cppEv := existingFiles(root, manifestCMakeLists, "meson.build", "conanfile.txt", "conanfile.py", "vcpkg.json")
	if len(cppEv) > 0 {
		stacks = append(stacks, DetectedStack{Name: "C / C++", Category: "Language", Evidence: cppEv})
		if isQtCMakeProject(root) {
			stacks = append(stacks, DetectedStack{Name: "Qt", Category: "Framework", Evidence: []string{manifestCMakeLists}})
		}
		return stacks
	}
	if proFile, ok := findExtFile(root, ".pro"); ok {
		stacks = append(stacks, DetectedStack{Name: "Qt / qmake", Category: "Framework", Evidence: []string{proFile}})
	}
	return stacks
}

func isQtCMakeProject(root string) bool {
	data, err := os.ReadFile(filepath.Join(root, manifestCMakeLists))
	if err != nil {
		return false
	}
	lower := strings.ToLower(string(data))
	return strings.Contains(lower, "find_package(qt") || strings.Contains(lower, "qt6") || strings.Contains(lower, "qt5")
}

func detectNodeAndPython(root string) []DetectedStack {
	var stacks []DetectedStack
	if fileExists(root, "Cargo.toml") {
		ev := existingFiles(root, "Cargo.toml", "Cargo.lock")
		stacks = append(stacks, DetectedStack{Name: "Rust", Category: "Language", Evidence: ev})
	}
	if nodeEv := existingFiles(root, "package.json", "frontend/package.json"); len(nodeEv) > 0 {
		name := "Node.js"
		if fileExists(root, "tsconfig.json") || fileExists(root, "frontend/tsconfig.json") {
			nodeEv = append(nodeEv, "tsconfig.json")
			name = "Node.js / TypeScript"
		}
		stacks = append(stacks, DetectedStack{Name: name, Category: "Language", Evidence: nodeEv})
	}
	if pyEv := existingFiles(root, "pyproject.toml", "setup.py", "requirements.txt", "Pipfile"); len(pyEv) > 0 {
		stacks = append(stacks, DetectedStack{Name: "Python", Category: "Language", Evidence: pyEv})
	}
	return stacks
}

func detectDotNetAndJVM(root string) []DetectedStack {
	var stacks []DetectedStack
	if sln, ok := findExtFile(root, ".sln"); ok {
		stacks = append(stacks, DetectedStack{Name: ".NET", Category: "Language", Evidence: []string{sln}})
	} else if csproj, ok := findExtFile(root, ".csproj"); ok {
		stacks = append(stacks, DetectedStack{Name: ".NET", Category: "Language", Evidence: []string{csproj}})
	}

	if fileExists(root, "pom.xml") {
		stacks = append(stacks, DetectedStack{Name: "Java / Maven", Category: "Language", Evidence: []string{"pom.xml"}})
	} else if gradleEv := detectGradleEvidence(root); gradleEv != "" {
		stacks = append(stacks, DetectedStack{Name: "JVM / Gradle", Category: "Language", Evidence: []string{gradleEv}})
	}
	return stacks
}

func detectGradleEvidence(root string) string {
	if fileExists(root, manifestBuildGradleKts) {
		return manifestBuildGradleKts
	}
	if fileExists(root, "build.gradle") {
		return "build.gradle"
	}
	return ""
}

func detectBuildTooling(root string) []DetectedStack {
	var stacks []DetectedStack
	if dEv := existingFiles(root, "Dockerfile", "compose.yml", "docker-compose.yml"); len(dEv) > 0 {
		stacks = append(stacks, DetectedStack{Name: "Docker", Category: "Tooling", Evidence: dEv})
	}
	if fileExists(root, "Makefile") {
		stacks = append(stacks, DetectedStack{Name: "Make", Category: "Build", Evidence: []string{"Makefile"}})
	}
	if fileExists(root, manifestTaskfile) {
		stacks = append(stacks, DetectedStack{Name: "Task", Category: "Build", Evidence: []string{manifestTaskfile}})
	}
	return stacks
}

var ignoredDirs = map[string]bool{
	".git":         true,
	"node_modules": true,
	"dist":         true,
	"target":       true,
	".venv":        true,
	"venv":         true,
	"__pycache__":  true,
	"bin":          true,
}

func buildProjectTree(dir, relPrefix string, depth, maxDepth int) []ProjectEntry {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	dirs, files := partitionAndSortEntries(entries)

	result := make([]ProjectEntry, 0, len(dirs)+len(files))
	for _, d := range dirs {
		rel := joinRelPath(relPrefix, d.Name())
		entry := ProjectEntry{
			Name:         d.Name(),
			RelativePath: rel,
			IsDir:        true,
		}
		if depth < maxDepth {
			entry.Children = buildProjectTree(filepath.Join(dir, d.Name()), rel, depth+1, maxDepth)
		}
		result = append(result, entry)
	}

	for _, f := range files {
		rel := joinRelPath(relPrefix, f.Name())
		result = append(result, ProjectEntry{
			Name:         f.Name(),
			RelativePath: rel,
			IsDir:        false,
			IsWorkflow:   isWorkflowYAMLFile(rel, f.Name()),
		})
	}
	return result
}

func partitionAndSortEntries(entries []os.DirEntry) (dirs, files []os.DirEntry) {
	for _, e := range entries {
		if e.IsDir() {
			if !ignoredDirs[e.Name()] {
				dirs = append(dirs, e)
			}
		} else {
			files = append(files, e)
		}
	}
	sortByNameLower(dirs)
	sortByNameLower(files)
	return dirs, files
}

func sortByNameLower(entries []os.DirEntry) {
	sort.Slice(entries, func(i, j int) bool {
		return strings.ToLower(entries[i].Name()) < strings.ToLower(entries[j].Name())
	})
}

func joinRelPath(relPrefix, name string) string {
	if relPrefix == "" {
		return name
	}
	return filepath.ToSlash(filepath.Join(relPrefix, name))
}

func isWorkflowYAMLFile(rel, name string) bool {
	if !strings.HasPrefix(rel, ".github/workflows/") {
		return false
	}
	lower := strings.ToLower(name)
	return strings.HasSuffix(lower, ".yml") || strings.HasSuffix(lower, ".yaml")
}
