package checker

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"bm-github-yml-gui/internal/workflow"
	"github.com/rhysd/actionlint"
	"gopkg.in/yaml.v3"
)

const (
	cacheTTL          = 24 * time.Hour
	sourceUsesChecker = "uses-checker"
)

// QuickFix describes an automated 1-click YAML fix that the frontend can apply in Monaco.
type QuickFix struct {
	Title   string `json:"title"`
	Kind    string `json:"kind"` // "replace-line-token" | "insert-before-jobs" | "add-checkout-fetch-depth"
	Line    int    `json:"line"`
	OldText string `json:"oldText,omitempty"`
	NewText string `json:"newText"`
}

// Diagnostic represents a single issue found by actionlint, dynamic uses checking, or best-practice rules.
type Diagnostic struct {
	FileName   string    `json:"fileName"`
	Severity   string    `json:"severity"` // "error" | "warning" | "info"
	Source     string    `json:"source"`   // "actionlint" | "uses-checker" | "best-practice"
	Kind       string    `json:"kind"`
	Line       int       `json:"line"`
	Column     int       `json:"column"`
	EndColumn  int       `json:"endColumn"`
	Message    string    `json:"message"`
	Suggestion string    `json:"suggestion,omitempty"`
	DocURL     string    `json:"docUrl,omitempty"`
	Fix        *QuickFix `json:"fix,omitempty"`
}

// UsesCheckResult summarizes the verification outcome of one `uses:` step.
type UsesCheckResult struct {
	Line             int      `json:"line"`
	Raw              string   `json:"raw"`
	OwnerRepo        string   `json:"ownerRepo"`
	Ref              string   `json:"ref"`
	IsLocal          bool     `json:"isLocal"`
	Status           string   `json:"status"` // "ok" | "warning" | "error" | "skipped"
	Summary          string   `json:"summary"`
	LatestRef        string   `json:"latestRef,omitempty"`
	DocURL           string   `json:"docUrl,omitempty"`
	UnknownInputs    []string `json:"unknownInputs,omitempty"`
	MissingInputs    []string `json:"missingInputs,omitempty"`
	DeprecatedInputs []string `json:"deprecatedInputs,omitempty"`
}

// CheckReport is the complete verification result for a workflow file.
type CheckReport struct {
	FileName     string            `json:"fileName"`
	Passed       bool              `json:"passed"`
	ErrorCount   int               `json:"errorCount"`
	WarningCount int               `json:"warningCount"`
	InfoCount    int               `json:"infoCount"`
	Diagnostics  []Diagnostic      `json:"diagnostics"`
	UsesResults  []UsesCheckResult `json:"usesResults"`
	CheckedAt    string            `json:"checkedAt"`
}

// ActionMeta captures inputs parsed from an action.yml / action.yaml file.
type ActionMeta struct {
	Name   string                 `yaml:"name"`
	Inputs map[string]ActionInput `yaml:"inputs"`
}

// ActionInput describes one declared input in action.yml.
type ActionInput struct {
	Description        string `yaml:"description"`
	Required           bool   `yaml:"required"`
	Default            string `yaml:"default"`
	DeprecationMessage string `yaml:"deprecationMessage"`
}

// ActionResolver fetches action.yml metadata and latest release tags for remote actions.
type ActionResolver interface {
	FetchActionYAML(ctx context.Context, repoSlug, subpath, ref string) ([]byte, string, error)
	FetchLatestTag(ctx context.Context, repoSlug string) (string, error)
}

// SecretsLister optionally lists configured repository secrets (e.g. via `gh secret list`).
type SecretsLister interface {
	ListRepoSecrets(ctx context.Context, projectRoot string) ([]string, error)
}

type cachedActionEntry struct {
	FetchedAt time.Time `json:"fetchedAt"`
	ActionYML string    `json:"actionYml"`
	DocURL    string    `json:"docUrl"`
	LatestTag string    `json:"latestTag"`
	NotFound  bool      `json:"notFound"`
}

// GitHubActionResolver resolves remote action.yml files using local cache, gh CLI, and raw GitHub HTTP.
type GitHubActionResolver struct {
	httpClient *http.Client
	mu         sync.Mutex
	memCache   map[string]cachedActionEntry
	cacheDir   string
}

// NewGitHubActionResolver creates a resolver backed by memory + disk cache.
func NewGitHubActionResolver() *GitHubActionResolver {
	cacheDir := ""
	if dir, err := os.UserCacheDir(); err == nil && dir != "" {
		cacheDir = filepath.Join(dir, "bm-github-yml-gui", "actions")
	}
	return &GitHubActionResolver{
		httpClient: &http.Client{Timeout: 8 * time.Second},
		memCache:   make(map[string]cachedActionEntry),
		cacheDir:   cacheDir,
	}
}

func (r *GitHubActionResolver) cacheKey(repoSlug, subpath, ref string) string {
	sum := sha256.Sum256([]byte(repoSlug + "|" + subpath + "|" + ref))
	return hex.EncodeToString(sum[:16])
}

func (r *GitHubActionResolver) getCached(key string) (cachedActionEntry, bool) {
	r.mu.Lock()
	entry, ok := r.memCache[key]
	r.mu.Unlock()
	if ok && time.Since(entry.FetchedAt) < cacheTTL {
		return entry, true
	}
	if r.cacheDir != "" {
		data, err := os.ReadFile(filepath.Join(r.cacheDir, key+".json"))
		if err == nil {
			var disk cachedActionEntry
			if json.Unmarshal(data, &disk) == nil && time.Since(disk.FetchedAt) < cacheTTL {
				r.mu.Lock()
				r.memCache[key] = disk
				r.mu.Unlock()
				return disk, true
			}
		}
	}
	return cachedActionEntry{}, false
}

func (r *GitHubActionResolver) putCached(key string, entry cachedActionEntry) {
	r.mu.Lock()
	r.memCache[key] = entry
	r.mu.Unlock()
	if r.cacheDir != "" {
		_ = os.MkdirAll(r.cacheDir, 0o755)
		if data, err := json.Marshal(entry); err == nil {
			_ = os.WriteFile(filepath.Join(r.cacheDir, key+".json"), data, 0o644)
		}
	}
}

// FetchActionYAML retrieves action.yml or action.yaml for repoSlug@ref.
func (r *GitHubActionResolver) FetchActionYAML(ctx context.Context, repoSlug, subpath, ref string) ([]byte, string, error) {
	key := r.cacheKey(repoSlug, subpath, ref)
	if data, docURL, ok, err := r.lookupCachedActionYAML(key, repoSlug, ref); ok {
		return data, docURL, err
	}

	docURL := buildActionDocURL(repoSlug, subpath, ref)
	var lastErr error
	for _, relFile := range actionManifestCandidates(subpath) {
		data, err := r.fetchRemoteActionCandidate(ctx, repoSlug, relFile, ref)
		if err == nil && len(data) > 0 {
			r.putCached(key, cachedActionEntry{
				FetchedAt: time.Now(),
				ActionYML: string(data),
				DocURL:    docURL,
			})
			return data, docURL, nil
		}
		if lastErr == nil {
			lastErr = err
		}
	}

	if lastErr == nil {
		lastErr = fmt.Errorf("could not resolve action.yml for %s@%s", repoSlug, ref)
	}
	return nil, docURL, lastErr
}

func (r *GitHubActionResolver) lookupCachedActionYAML(key, repoSlug, ref string) ([]byte, string, bool, error) {
	cached, ok := r.getCached(key)
	if !ok {
		return nil, "", false, nil
	}
	if cached.NotFound {
		return nil, cached.DocURL, true, fmt.Errorf("action.yml not found at %s@%s", repoSlug, ref)
	}
	if cached.ActionYML != "" {
		return []byte(cached.ActionYML), cached.DocURL, true, nil
	}
	return nil, "", false, nil
}

func buildActionDocURL(repoSlug, subpath, ref string) string {
	if subpath != "" {
		return fmt.Sprintf("https://github.com/%s/tree/%s/%s", repoSlug, ref, subpath)
	}
	return fmt.Sprintf("https://github.com/%s/tree/%s", repoSlug, ref)
}

func actionManifestCandidates(subpath string) []string {
	if subpath != "" {
		return []string{subpath + "/action.yml", subpath + "/action.yaml"}
	}
	return []string{"action.yml", "action.yaml"}
}

func (r *GitHubActionResolver) fetchRemoteActionCandidate(ctx context.Context, repoSlug, relFile, ref string) ([]byte, error) {
	// 1. Prefer raw.githubusercontent.com (fast, no auth rate limit for public actions).
	rawURL := fmt.Sprintf("https://raw.githubusercontent.com/%s/%s/%s", repoSlug, ref, relFile)
	data, rawErr := r.httpGet(ctx, rawURL)
	if rawErr == nil && len(data) > 0 {
		return data, nil
	}
	// 2. Fallback to gh api (supports private org/enterprise actions when authenticated).
	data, ghErr := fetchViaGHAPI(ctx, repoSlug, relFile, ref)
	if ghErr == nil && len(data) > 0 {
		return data, nil
	}
	if rawErr != nil {
		return nil, rawErr
	}
	return nil, ghErr
}

// FetchLatestTag returns the latest release tag for repoSlug if available.
func (r *GitHubActionResolver) FetchLatestTag(ctx context.Context, repoSlug string) (string, error) {
	key := r.cacheKey(repoSlug, "__latest__", "")
	if cached, ok := r.getCached(key); ok {
		return cached.LatestTag, nil
	}

	type releaseResp struct {
		TagName string `json:"tag_name"`
	}

	// Try gh api first if installed, then public GitHub API.
	if _, err := exec.LookPath("gh"); err == nil {
		cctx, cancel := context.WithTimeout(ctx, 4*time.Second)
		cmd := exec.CommandContext(cctx, "gh", "api", fmt.Sprintf("repos/%s/releases/latest", repoSlug), "--jq", ".tag_name")
		out, err := cmd.Output()
		cancel()
		if err == nil {
			tag := strings.TrimSpace(string(out))
			if tag != "" {
				r.putCached(key, cachedActionEntry{FetchedAt: time.Now(), LatestTag: tag})
				return tag, nil
			}
		}
	}

	apiURL := fmt.Sprintf("https://api.github.com/repos/%s/releases/latest", repoSlug)
	data, err := r.httpGet(ctx, apiURL)
	if err != nil {
		return "", err
	}
	var rel releaseResp
	if err := json.Unmarshal(data, &rel); err != nil {
		return "", err
	}
	if rel.TagName != "" {
		r.putCached(key, cachedActionEntry{FetchedAt: time.Now(), LatestTag: rel.TagName})
	}
	return rel.TagName, nil
}

func (r *GitHubActionResolver) httpGet(ctx context.Context, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "bm-github-yml-gui")
	resp, err := r.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d from %s", resp.StatusCode, url)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 512*1024))
}

func fetchViaGHAPI(ctx context.Context, repoSlug, relFile, ref string) ([]byte, error) {
	if _, err := exec.LookPath("gh"); err != nil {
		return nil, err
	}
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	endpoint := fmt.Sprintf("repos/%s/contents/%s?ref=%s", repoSlug, relFile, ref)
	cmd := exec.CommandContext(cctx, "gh", "api", endpoint, "-H", "Accept: application/vnd.github.raw+json")
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("gh api failed: %s", strings.TrimSpace(stderr.String()))
	}
	return stdout.Bytes(), nil
}

// ListRepoSecrets returns configured repository secret names via `gh secret list --json name`.
func (r *GitHubActionResolver) ListRepoSecrets(ctx context.Context, projectRoot string) ([]string, error) {
	if _, err := exec.LookPath("gh"); err != nil {
		return nil, err
	}
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cctx, "gh", "secret", "list", "--json", "name")
	cmd.Dir = projectRoot
	out, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	var items []struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(out, &items); err != nil {
		return nil, err
	}
	names := make([]string, 0, len(items))
	for _, it := range items {
		if it.Name != "" {
			names = append(names, it.Name)
		}
	}
	return names, nil
}

// Checker runs actionlint, dynamic uses/action.yml checks, and workflow best-practice checks.
type Checker struct {
	resolver ActionResolver
}

// NewChecker creates a Checker with the default GitHubActionResolver.
func NewChecker() *Checker {
	return &Checker{resolver: NewGitHubActionResolver()}
}

// NewCheckerWithResolver creates a Checker using a custom ActionResolver (for tests).
func NewCheckerWithResolver(resolver ActionResolver) *Checker {
	return &Checker{resolver: resolver}
}

// CheckWorkflow runs all static and (optionally) remote `uses:` checks on workflow content.
func (c *Checker) CheckWorkflow(ctx context.Context, projectRoot, fileName, content string, fetchRemote bool) (*CheckReport, error) {
	report := &CheckReport{
		FileName:  fileName,
		CheckedAt: time.Now().Format(time.RFC3339),
	}

	// 1. Run embedded actionlint.
	alDiags := runActionlint(projectRoot, fileName, content)
	report.Diagnostics = append(report.Diagnostics, alDiags...)

	// 2. Parse workflow for uses: references and best-practice heuristics.
	parsed := workflow.Parse(content)
	if parsed.ParseError == "" {
		usesResults, usesDiags := c.checkUsesRefs(ctx, projectRoot, fileName, parsed.UsesRefs, fetchRemote)
		report.UsesResults = usesResults
		report.Diagnostics = append(report.Diagnostics, usesDiags...)

		bpDiags := checkBestPractices(fileName, content, parsed)
		report.Diagnostics = append(report.Diagnostics, bpDiags...)

		if fetchRemote {
			secDiags := c.checkSecrets(ctx, projectRoot, fileName, content)
			report.Diagnostics = append(report.Diagnostics, secDiags...)
		}
	}

	// Deduplicate identical line+message diagnostics if both actionlint and dynamic checker flagged the same input.
	report.Diagnostics = deduplicateDiagnostics(report.Diagnostics)
	sort.Slice(report.Diagnostics, func(i, j int) bool {
		if report.Diagnostics[i].Line != report.Diagnostics[j].Line {
			return report.Diagnostics[i].Line < report.Diagnostics[j].Line
		}
		return severityRank(report.Diagnostics[i].Severity) < severityRank(report.Diagnostics[j].Severity)
	})

	for _, d := range report.Diagnostics {
		switch d.Severity {
		case "error":
			report.ErrorCount++
		case "warning":
			report.WarningCount++
		default:
			report.InfoCount++
		}
	}
	report.Passed = report.ErrorCount == 0
	return report, nil
}

func severityRank(sev string) int {
	switch sev {
	case "error":
		return 0
	case "warning":
		return 1
	default:
		return 2
	}
}

func runActionlint(projectRoot, fileName, content string) []Diagnostic {
	opts := &actionlint.LinterOptions{
		Color:      actionlint.ColorOptionKindNever,
		WorkingDir: projectRoot,
	}
	if sc, err := exec.LookPath("shellcheck"); err == nil {
		opts.Shellcheck = sc
	}
	if pf, err := exec.LookPath("pyflakes"); err == nil {
		opts.Pyflakes = pf
	}

	linter, err := actionlint.NewLinter(io.Discard, opts)
	if err != nil {
		return []Diagnostic{{
			FileName: fileName,
			Severity: "warning",
			Source:   "actionlint",
			Kind:     "init-error",
			Line:     1,
			Column:   1,
			Message:  fmt.Sprintf("actionlint initialization warning: %v", err),
		}}
	}

	targetPath := filepath.Join(projectRoot, ".github", "workflows", fileName)
	var errs []*actionlint.Error
	if _, statErr := os.Stat(filepath.Join(projectRoot, ".github")); statErr == nil {
		errs, err = linter.Lint(targetPath, []byte(content), nil)
	} else {
		errs, err = linter.Lint("<stdin>", []byte(content), nil)
	}
	if err != nil {
		return []Diagnostic{{
			FileName: fileName,
			Severity: "error",
			Source:   "actionlint",
			Kind:     "lint-fatal",
			Line:     1,
			Column:   1,
			Message:  err.Error(),
		}}
	}

	lines := strings.Split(content, "\n")
	var diags []Diagnostic
	for _, e := range errs {
		endCol := e.Column + 1
		if e.Line > 0 && e.Line <= len(lines) {
			lineLen := len(lines[e.Line-1]) + 1
			if lineLen > endCol {
				endCol = lineLen
			}
		}
		diags = append(diags, Diagnostic{
			FileName:  fileName,
			Severity:  "error",
			Source:    "actionlint",
			Kind:      e.Kind,
			Line:      max(1, e.Line),
			Column:    max(1, e.Column),
			EndColumn: endCol,
			Message:   e.Message,
			DocURL:    "https://github.com/rhysd/actionlint/blob/main/docs/checks.md",
		})
	}
	return diags
}

func (c *Checker) checkUsesRefs(ctx context.Context, projectRoot, fileName string, refs []workflow.UsesReference, fetchRemote bool) ([]UsesCheckResult, []Diagnostic) {
	results := make([]UsesCheckResult, len(refs))
	var diags []Diagnostic
	var mu sync.Mutex
	var wg sync.WaitGroup

	for idx, ref := range refs {
		wg.Add(1)
		go func(i int, u workflow.UsesReference) {
			defer wg.Done()
			res, d := c.verifySingleUses(ctx, projectRoot, fileName, u, fetchRemote)
			mu.Lock()
			results[i] = res
			diags = append(diags, d...)
			mu.Unlock()
		}(idx, ref)
	}
	wg.Wait()
	return results, diags
}

func (c *Checker) verifySingleUses(ctx context.Context, projectRoot, fileName string, u workflow.UsesReference, fetchRemote bool) (UsesCheckResult, []Diagnostic) {
	res := UsesCheckResult{
		Line:      u.Line,
		Raw:       u.Raw,
		OwnerRepo: u.OwnerRepo,
		Ref:       u.Ref,
		IsLocal:   u.IsLocal,
		Status:    "ok",
	}

	if strings.HasPrefix(u.Raw, "docker://") {
		res.Status = "skipped"
		res.Summary = "Docker image reference"
		return res, nil
	}

	if u.IsLocal {
		return verifyLocalAction(projectRoot, fileName, u)
	}

	// Remote action must include @ref
	if u.Ref == "" {
		res.Status = "error"
		res.Summary = "Missing version/ref (expected owner/repo@vX)"
		return res, []Diagnostic{{
			FileName:   fileName,
			Severity:   "error",
			Source:     sourceUsesChecker,
			Kind:       "missing-ref",
			Line:       u.Line,
			Column:     u.Column,
			EndColumn:  u.Column + len(u.Raw),
			Message:    fmt.Sprintf("Action %q is missing a version tag or commit SHA (@vX).", u.Raw),
			Suggestion: fmt.Sprintf("Pin a version tag, e.g. %s@v4", u.OwnerRepo),
		}}
	}

	repoSlug, subpath, err := splitOwnerRepo(u.OwnerRepo)
	if err != nil {
		res.Status = "error"
		res.Summary = err.Error()
		return res, []Diagnostic{{
			FileName:  fileName,
			Severity:  "error",
			Source:    sourceUsesChecker,
			Kind:      "invalid-uses",
			Line:      u.Line,
			Column:    u.Column,
			EndColumn: u.Column + len(u.Raw),
			Message:   err.Error(),
		}}
	}

	res.DocURL = fmt.Sprintf("https://github.com/%s/tree/%s", repoSlug, u.Ref)
	if subpath != "" {
		res.DocURL = fmt.Sprintf("https://github.com/%s/tree/%s/%s", repoSlug, u.Ref, subpath)
	}

	// Reusable workflow call (owner/repo/.github/workflows/file.yml@ref)
	if strings.Contains(subpath, ".github/workflows/") {
		res.Status = "ok"
		res.Summary = "Reusable workflow reference"
		return res, nil
	}

	if !fetchRemote {
		// Try cache-only lookup when live-typing.
		if ghRes, ok := c.resolver.(*GitHubActionResolver); ok {
			key := ghRes.cacheKey(repoSlug, subpath, u.Ref)
			if cached, hit := ghRes.getCached(key); hit && cached.ActionYML != "" {
				return validateActionMeta(fileName, u, []byte(cached.ActionYML), res.DocURL, "")
			}
		}
		res.Status = "skipped"
		res.Summary = "Click 'Run Check' to verify remote action.yml"
		return res, nil
	}

	data, docURL, fetchErr := c.resolver.FetchActionYAML(ctx, repoSlug, subpath, u.Ref)
	if docURL != "" {
		res.DocURL = docURL
	}
	if fetchErr != nil {
		res.Status = "error"
		res.Summary = fmt.Sprintf("Could not resolve %s@%s (%v)", u.OwnerRepo, u.Ref, fetchErr)
		return res, []Diagnostic{{
			FileName:   fileName,
			Severity:   "error",
			Source:     sourceUsesChecker,
			Kind:       "unresolved-action",
			Line:       u.Line,
			Column:     u.Column,
			EndColumn:  u.Column + len(u.Raw),
			Message:    fmt.Sprintf("Could not fetch action.yml for %s@%s: %v", u.OwnerRepo, u.Ref, fetchErr),
			Suggestion: "Verify the owner/repo spelling and that tag/branch/SHA exists on GitHub.",
			DocURL:     fmt.Sprintf("https://github.com/%s", repoSlug),
		}}
	}

	latestTag, _ := c.resolver.FetchLatestTag(ctx, repoSlug)
	return validateActionMeta(fileName, u, data, res.DocURL, latestTag)
}

func verifyLocalAction(projectRoot, fileName string, u workflow.UsesReference) (UsesCheckResult, []Diagnostic) {
	res := UsesCheckResult{
		Line:      u.Line,
		Raw:       u.Raw,
		OwnerRepo: u.OwnerRepo,
		IsLocal:   true,
	}
	cleanRel := filepath.Clean(strings.TrimPrefix(u.Raw, "./"))
	actionDir := filepath.Join(projectRoot, cleanRel)

	var data []byte
	var readErr error
	for _, candidate := range []string{"action.yml", "action.yaml"} {
		data, readErr = os.ReadFile(filepath.Join(actionDir, candidate))
		if readErr == nil {
			break
		}
	}
	if readErr != nil {
		res.Status = "error"
		res.Summary = "Local action.yml not found"
		return res, []Diagnostic{{
			FileName:   fileName,
			Severity:   "error",
			Source:     sourceUsesChecker,
			Kind:       "missing-local-action",
			Line:       u.Line,
			Column:     u.Column,
			EndColumn:  u.Column + len(u.Raw),
			Message:    fmt.Sprintf("Local action directory %q does not contain action.yml or action.yaml", u.Raw),
			Suggestion: "Check the relative path or create action.yml inside that directory.",
		}}
	}
	return validateActionMeta(fileName, u, data, "", "")
}

func validateActionMeta(fileName string, u workflow.UsesReference, actionYAML []byte, docURL, latestTag string) (UsesCheckResult, []Diagnostic) {
	res := UsesCheckResult{
		Line:      u.Line,
		Raw:       u.Raw,
		OwnerRepo: u.OwnerRepo,
		Ref:       u.Ref,
		IsLocal:   u.IsLocal,
		Status:    "ok",
		DocURL:    docURL,
		LatestRef: latestTag,
	}

	var meta ActionMeta
	if err := yaml.Unmarshal(actionYAML, &meta); err != nil {
		res.Status = "warning"
		res.Summary = "Fetched action.yml, but could not parse inputs"
		return res, nil
	}

	diags, provided := checkProvidedInputs(fileName, docURL, u, meta, &res)
	diags = append(diags, checkMissingRequiredInputs(fileName, docURL, u, meta, provided, &res)...)
	if upgradeDiag := checkNewerMajorVersionDiag(fileName, docURL, u, latestTag); upgradeDiag != nil {
		diags = append(diags, *upgradeDiag)
	}
	finalizeUsesCheckStatus(u, meta, latestTag, &res)

	return res, diags
}

func checkProvidedInputs(fileName, docURL string, u workflow.UsesReference, meta ActionMeta, res *UsesCheckResult) ([]Diagnostic, map[string]bool) {
	var diags []Diagnostic
	provided := make(map[string]bool, len(u.WithKeys))
	for _, k := range u.WithKeys {
		provided[k] = true
		spec, exists := meta.Inputs[k]
		if !exists {
			res.UnknownInputs = append(res.UnknownInputs, k)
			diags = append(diags, buildUnknownInputDiag(fileName, docURL, u, k, meta.Inputs))
		} else if spec.DeprecationMessage != "" {
			res.DeprecatedInputs = append(res.DeprecatedInputs, k)
			diags = append(diags, Diagnostic{
				FileName:  fileName,
				Severity:  "warning",
				Source:    sourceUsesChecker,
				Kind:      "deprecated-input",
				Line:      u.Line,
				Column:    u.Column,
				EndColumn: u.Column + len(u.Raw),
				Message:   fmt.Sprintf("Input %q on %s is deprecated: %s", k, u.Raw, spec.DeprecationMessage),
				DocURL:    docURL,
			})
		}
	}
	return diags, provided
}

func buildUnknownInputDiag(fileName, docURL string, u workflow.UsesReference, key string, inputs map[string]ActionInput) Diagnostic {
	closest, suggestion := suggestClosestInput(key, inputs)
	var fix *QuickFix
	if closest != "" {
		fix = &QuickFix{
			Title:   fmt.Sprintf("Replace %q with %q", key, closest),
			Kind:    "replace-line-token",
			Line:    u.Line,
			OldText: key,
			NewText: closest,
		}
	}
	return Diagnostic{
		FileName:   fileName,
		Severity:   "error",
		Source:     sourceUsesChecker,
		Kind:       "unknown-input",
		Line:       u.Line,
		Column:     u.Column,
		EndColumn:  u.Column + len(u.Raw),
		Message:    fmt.Sprintf("Unknown input %q for %s (not declared in action.yml).", key, u.Raw),
		Suggestion: suggestion,
		DocURL:     docURL,
		Fix:        fix,
	}
}

func checkMissingRequiredInputs(fileName, docURL string, u workflow.UsesReference, meta ActionMeta, provided map[string]bool, res *UsesCheckResult) []Diagnostic {
	var diags []Diagnostic
	for inputName, spec := range meta.Inputs {
		if spec.Required && spec.Default == "" && !provided[inputName] {
			res.MissingInputs = append(res.MissingInputs, inputName)
			diags = append(diags, Diagnostic{
				FileName:   fileName,
				Severity:   "error",
				Source:     sourceUsesChecker,
				Kind:       "missing-required-input",
				Line:       u.Line,
				Column:     u.Column,
				EndColumn:  u.Column + len(u.Raw),
				Message:    fmt.Sprintf("Missing required input %q for %s.", inputName, u.Raw),
				Suggestion: fmt.Sprintf("Add `%s:` under `with:` (%s)", inputName, spec.Description),
				DocURL:     docURL,
			})
		}
	}
	return diags
}

func checkNewerMajorVersionDiag(fileName, docURL string, u workflow.UsesReference, latestTag string) *Diagnostic {
	if latestTag == "" || u.Ref == "" || !isNewerMajorVersion(u.Ref, latestTag) {
		return nil
	}
	targetRef := majorTag(latestTag)
	return &Diagnostic{
		FileName:   fileName,
		Severity:   "info",
		Source:     sourceUsesChecker,
		Kind:       "newer-major-version",
		Line:       u.Line,
		Column:     u.Column,
		EndColumn:  u.Column + len(u.Raw),
		Message:    fmt.Sprintf("%s uses %s, while latest release is %s.", u.OwnerRepo, u.Ref, latestTag),
		Suggestion: fmt.Sprintf("Review changelog before upgrading to %s@%s.", u.OwnerRepo, targetRef),
		DocURL:     docURL,
		Fix: &QuickFix{
			Title:   fmt.Sprintf("Update %s to @%s", u.OwnerRepo, targetRef),
			Kind:    "replace-line-token",
			Line:    u.Line,
			OldText: "@" + u.Ref,
			NewText: "@" + targetRef,
		},
	}
}

func finalizeUsesCheckStatus(u workflow.UsesReference, meta ActionMeta, latestTag string, res *UsesCheckResult) {
	if len(res.UnknownInputs) > 0 || len(res.MissingInputs) > 0 {
		res.Status = "error"
		res.Summary = fmt.Sprintf("Invalid inputs (unknown: %d, missing: %d)", len(res.UnknownInputs), len(res.MissingInputs))
		return
	}
	if len(res.DeprecatedInputs) > 0 {
		res.Status = "warning"
		res.Summary = fmt.Sprintf("Deprecated input(s): %s", strings.Join(res.DeprecatedInputs, ", "))
		return
	}
	if latestTag != "" && isNewerMajorVersion(u.Ref, latestTag) {
		res.Status = "warning"
		res.Summary = fmt.Sprintf("Verified (%s available)", latestTag)
		return
	}
	res.Status = "ok"
	res.Summary = fmt.Sprintf("Verified (%d declared inputs)", len(meta.Inputs))
}

var majorVersionRe = regexp.MustCompile(`^v?(\d+)`)

func majorVersionNum(ref string) (int, bool) {
	m := majorVersionRe.FindStringSubmatch(strings.TrimSpace(ref))
	if len(m) < 2 {
		return 0, false
	}
	var n int
	fmt.Sscanf(m[1], "%d", &n)
	return n, true
}

func isNewerMajorVersion(currentRef, latestTag string) bool {
	// Skip SHA pins (40 hex chars) — SHA pins are intentional.
	if len(currentRef) >= 32 && !strings.HasPrefix(currentRef, "v") {
		return false
	}
	curMaj, ok1 := majorVersionNum(currentRef)
	latMaj, ok2 := majorVersionNum(latestTag)
	return ok1 && ok2 && latMaj > curMaj
}

func majorTag(tag string) string {
	n, ok := majorVersionNum(tag)
	if !ok {
		return tag
	}
	return fmt.Sprintf("v%d", n)
}

func splitOwnerRepo(ownerRepo string) (string, string, error) {
	parts := strings.Split(strings.Trim(ownerRepo, "/"), "/")
	if len(parts) < 2 || parts[0] == "" || parts[1] == "" {
		return "", "", fmt.Errorf("invalid action reference %q (expected owner/repo)", ownerRepo)
	}
	repoSlug := parts[0] + "/" + parts[1]
	subpath := ""
	if len(parts) > 2 {
		subpath = strings.Join(parts[2:], "/")
	}
	return repoSlug, subpath, nil
}

func suggestClosestInput(typo string, inputs map[string]ActionInput) (string, string) {
	if len(inputs) == 0 {
		return "", "This action declares no inputs."
	}
	normalized := strings.ReplaceAll(strings.ToLower(typo), "_", "-")
	var names []string
	for k := range inputs {
		names = append(names, k)
		if strings.ReplaceAll(strings.ToLower(k), "_", "-") == normalized {
			return k, fmt.Sprintf("Did you mean %q?", k)
		}
	}
	sort.Strings(names)
	if len(names) > 6 {
		names = names[:6]
	}
	return "", fmt.Sprintf("Valid inputs include: %s", strings.Join(names, ", "))
}

var secretExprRe = regexp.MustCompile(`\$\{\{[^}]*\bsecrets\.([A-Za-z_][A-Za-z0-9_]*)\b`)

type secretUse struct {
	name string
	line int
}

func (c *Checker) checkSecrets(ctx context.Context, projectRoot, fileName, content string) []Diagnostic {
	lister, ok := c.resolver.(SecretsLister)
	if !ok {
		return nil
	}
	lines := strings.Split(content, "\n")
	refs := extractSecretRefs(lines)
	if len(refs) == 0 {
		return nil
	}

	configured, err := lister.ListRepoSecrets(ctx, projectRoot)
	if err != nil {
		// Skip silently if gh is unauthenticated or project is not yet a GitHub repo.
		return nil
	}
	return buildMissingSecretDiags(fileName, lines, refs, configured)
}

func extractSecretRefs(lines []string) []secretUse {
	var refs []secretUse
	seen := make(map[string]bool)
	for i, line := range lines {
		refs = append(refs, collectLineSecretRefs(line, i+1, seen)...)
	}
	return refs
}

func collectLineSecretRefs(line string, lineNo int, seen map[string]bool) []secretUse {
	var refs []secretUse
	for _, m := range secretExprRe.FindAllStringSubmatch(line, -1) {
		if len(m) < 2 {
			continue
		}
		name := m[1]
		if name == "GITHUB_TOKEN" || seen[name] {
			continue
		}
		seen[name] = true
		refs = append(refs, secretUse{name: name, line: lineNo})
	}
	return refs
}

func buildMissingSecretDiags(fileName string, lines []string, refs []secretUse, configured []string) []Diagnostic {
	hasSecret := make(map[string]bool, len(configured))
	for _, s := range configured {
		hasSecret[s] = true
	}

	var diags []Diagnostic
	for _, r := range refs {
		if hasSecret[r.name] {
			continue
		}
		diags = append(diags, Diagnostic{
			FileName:   fileName,
			Severity:   "warning",
			Source:     sourceUsesChecker,
			Kind:       "missing-secret",
			Line:       r.line,
			Column:     1,
			EndColumn:  len(lines[r.line-1]) + 1,
			Message:    fmt.Sprintf("Repository secret %q was not returned by `gh secret list`.", r.name),
			Suggestion: fmt.Sprintf("Set it via `gh secret set %s` or GitHub Settings → Secrets and variables → Actions (ignore if configured at environment/org level).", r.name),
			DocURL:     "https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions",
		})
	}
	return diags
}

type bestPracticeSignals struct {
	hasReleaseAction      bool
	releaseLine           int
	hasCheckout           bool
	checkoutLine          int
	checkoutHasFetchDepth bool
}

func scanBestPracticeSignals(parsed workflow.WorkflowParsed) bestPracticeSignals {
	sig := bestPracticeSignals{releaseLine: 1, checkoutLine: 1}
	for _, u := range parsed.UsesRefs {
		if strings.Contains(u.OwnerRepo, "action-gh-release") || strings.Contains(u.OwnerRepo, "gh-release") {
			sig.hasReleaseAction = true
			sig.releaseLine = u.Line
		}
		if strings.HasPrefix(u.OwnerRepo, "actions/checkout") {
			sig.hasCheckout = true
			sig.checkoutLine = u.Line
			sig.checkoutHasFetchDepth = hasWithKey(u.WithKeys, "fetch-depth")
		}
	}
	return sig
}

func hasWithKey(keys []string, target string) bool {
	for _, k := range keys {
		if k == target {
			return true
		}
	}
	return false
}

func checkBestPractices(fileName, content string, parsed workflow.WorkflowParsed) []Diagnostic {
	var diags []Diagnostic
	sig := scanBestPracticeSignals(parsed)

	if (sig.hasReleaseAction || strings.Contains(content, "gh release create")) && !strings.Contains(parsed.Permissions, "contents: write") {
		diags = append(diags, Diagnostic{
			FileName:   fileName,
			Severity:   "warning",
			Source:     "best-practice",
			Kind:       "release-permissions",
			Line:       sig.releaseLine,
			Column:     1,
			EndColumn:  40,
			Message:    "Release step detected without `permissions: contents: write`. Default GITHUB_TOKEN may fail with HTTP 403.",
			Suggestion: "Add `permissions: { contents: write }` at workflow or job level.",
			DocURL:     "https://docs.github.com/en/actions/security-for-github-actions/security-guides/automatic-token-authentication",
			Fix: &QuickFix{
				Title:   "Add permissions: contents: write",
				Kind:    "insert-before-jobs",
				Line:    1,
				NewText: "permissions:\n  contents: write\n\n",
			},
		})
	}

	if sig.hasReleaseAction && sig.hasCheckout && !sig.checkoutHasFetchDepth {
		diags = append(diags, Diagnostic{
			FileName:   fileName,
			Severity:   "info",
			Source:     "best-practice",
			Kind:       "checkout-fetch-depth",
			Line:       sig.checkoutLine,
			Column:     1,
			EndColumn:  40,
			Message:    "Release workflow uses actions/checkout without `fetch-depth: 0` (release note / git tag history may be incomplete).",
			Suggestion: "Consider adding `with: fetch-depth: 0` to actions/checkout.",
			DocURL:     "https://github.com/actions/checkout#fetch-all-history-for-all-tags-and-branches",
			Fix: &QuickFix{
				Title:   "Add fetch-depth: 0 to checkout",
				Kind:    "add-checkout-fetch-depth",
				Line:    sig.checkoutLine,
				NewText: "fetch-depth: 0",
			},
		})
	}

	return diags
}

func deduplicateDiagnostics(in []Diagnostic) []Diagnostic {
	seen := make(map[string]bool, len(in))
	out := make([]Diagnostic, 0, len(in))
	for _, d := range in {
		key := fmt.Sprintf("%d|%s|%s", d.Line, d.Severity, d.Message)
		if !seen[key] {
			seen[key] = true
			out = append(out, d)
		}
	}
	return out
}
