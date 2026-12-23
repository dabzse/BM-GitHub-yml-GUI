package workflow

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

const (
	githubDirName    = ".github"
	workflowsDirName = "workflows"
)

// WorkflowSummary summarizes a single .github/workflows/*.yml file.
type WorkflowSummary struct {
	FileName     string   `json:"fileName"`
	RelativePath string   `json:"relativePath"`
	WorkflowName string   `json:"workflowName"`
	Triggers     []string `json:"triggers"`
	JobCount     int      `json:"jobCount"`
	UsesCount    int      `json:"usesCount"`
	ParseError   string   `json:"parseError"`
}

// WorkflowDocument holds the editable YAML content and its parsed metadata.
type WorkflowDocument struct {
	FileName     string         `json:"fileName"`
	RelativePath string         `json:"relativePath"`
	Content      string         `json:"content"`
	Parsed       WorkflowParsed `json:"parsed"`
}

// WorkflowParsed contains structured information extracted from a workflow YAML file.
type WorkflowParsed struct {
	Name        string          `json:"name"`
	Triggers    []string        `json:"triggers"`
	Permissions string          `json:"permissions"`
	Jobs        []JobSummary    `json:"jobs"`
	UsesRefs    []UsesReference `json:"usesRefs"`
	ParseError  string          `json:"parseError"`
}

// JobSummary describes one job inside `jobs:`.
type JobSummary struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	RunsOn    string   `json:"runsOn"`
	Needs     []string `json:"needs"`
	StepCount int      `json:"stepCount"`
}

// UsesReference captures a `uses:` entry inside a job or step along with source line info.
type UsesReference struct {
	Line      int      `json:"line"`
	Column    int      `json:"column"`
	JobID     string   `json:"jobId"`
	StepName  string   `json:"stepName"`
	Raw       string   `json:"raw"`
	OwnerRepo string   `json:"ownerRepo"`
	Ref       string   `json:"ref"`
	IsLocal   bool     `json:"isLocal"`
	WithKeys  []string `json:"withKeys"`
}

// ResolveWorkflowPath validates that fileName is a direct .yml/.yaml filename inside <projectRoot>/.github/workflows.
func ResolveWorkflowPath(projectRoot, fileName string) (string, string, error) {
	if strings.TrimSpace(projectRoot) == "" {
		return "", "", errors.New("project root is empty")
	}
	cleanName := filepath.Base(strings.TrimSpace(fileName))
	if cleanName == "." || cleanName == ".." || cleanName == "" || cleanName != strings.TrimSpace(fileName) {
		return "", "", fmt.Errorf("invalid workflow filename: %q", fileName)
	}
	lower := strings.ToLower(cleanName)
	if !strings.HasSuffix(lower, ".yml") && !strings.HasSuffix(lower, ".yaml") {
		return "", "", fmt.Errorf("workflow file must end with .yml or .yaml: %q", cleanName)
	}

	workflowsDir := filepath.Join(projectRoot, githubDirName, workflowsDirName)
	fullPath := filepath.Join(workflowsDir, cleanName)
	relPath := filepath.ToSlash(filepath.Join(githubDirName, workflowsDirName, cleanName))
	return fullPath, relPath, nil
}

// ListWorkflows scans <projectRoot>/.github/workflows for .yml/.yaml files.
func ListWorkflows(projectRoot string) ([]WorkflowSummary, bool) {
	workflowsDir := filepath.Join(projectRoot, githubDirName, workflowsDirName)
	info, err := os.Stat(workflowsDir)
	if err != nil || !info.IsDir() {
		return nil, false
	}

	entries, err := os.ReadDir(workflowsDir)
	if err != nil {
		return nil, true
	}

	var list []WorkflowSummary
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		lower := strings.ToLower(name)
		if !strings.HasSuffix(lower, ".yml") && !strings.HasSuffix(lower, ".yaml") {
			continue
		}
		rel := filepath.ToSlash(filepath.Join(githubDirName, workflowsDirName, name))
		data, err := os.ReadFile(filepath.Join(workflowsDir, name))
		if err != nil {
			list = append(list, WorkflowSummary{
				FileName:     name,
				RelativePath: rel,
				ParseError:   err.Error(),
			})
			continue
		}
		parsed := Parse(string(data))
		list = append(list, WorkflowSummary{
			FileName:     name,
			RelativePath: rel,
			WorkflowName: parsed.Name,
			Triggers:     parsed.Triggers,
			JobCount:     len(parsed.Jobs),
			UsesCount:    len(parsed.UsesRefs),
			ParseError:   parsed.ParseError,
		})
	}

	sort.Slice(list, func(i, j int) bool {
		// Prioritize ci.yml and release.yml at the top of the list.
		pi := workflowSortRank(list[i].FileName)
		pj := workflowSortRank(list[j].FileName)
		if pi != pj {
			return pi < pj
		}
		return strings.ToLower(list[i].FileName) < strings.ToLower(list[j].FileName)
	})

	return list, true
}

func workflowSortRank(name string) int {
	switch strings.ToLower(name) {
	case "ci.yml", "ci.yaml":
		return 0
	case "release.yml", "release.yaml":
		return 1
	default:
		return 2
	}
}

// Load reads and parses a workflow file from <projectRoot>/.github/workflows/<fileName>.
func Load(projectRoot, fileName string) (*WorkflowDocument, error) {
	fullPath, relPath, err := ResolveWorkflowPath(projectRoot, fileName)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(fullPath)
	if err != nil {
		return nil, err
	}
	content := string(data)
	return &WorkflowDocument{
		FileName:     filepath.Base(fullPath),
		RelativePath: relPath,
		Content:      content,
		Parsed:       Parse(content),
	}, nil
}

// Save writes content to <projectRoot>/.github/workflows/<fileName>, creating the directory if needed.
func Save(projectRoot, fileName, content string) (*WorkflowDocument, error) {
	fullPath, relPath, err := ResolveWorkflowPath(projectRoot, fileName)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(fullPath), 0o755); err != nil {
		return nil, err
	}
	if err := os.WriteFile(fullPath, []byte(content), 0o644); err != nil {
		return nil, err
	}
	return &WorkflowDocument{
		FileName:     filepath.Base(fullPath),
		RelativePath: relPath,
		Content:      content,
		Parsed:       Parse(content),
	}, nil
}

// CreateStarter creates a minimal starter workflow file (e.g., ci.yml or release.yml) if it does not already exist.
func CreateStarter(projectRoot, fileName string) (*WorkflowDocument, error) {
	fullPath, _, err := ResolveWorkflowPath(projectRoot, fileName)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(fullPath); err == nil {
		return nil, fmt.Errorf("workflow %q already exists", filepath.Base(fullPath))
	}

	content := starterContent(filepath.Base(fullPath))
	return Save(projectRoot, filepath.Base(fullPath), content)
}

func starterContent(fileName string) string {
	lower := strings.ToLower(fileName)
	if strings.HasPrefix(lower, "release") {
		return `name: Release

on:
  push:
    tags:
      - "v*.*.*"

permissions:
  contents: write

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Create GitHub Release
        uses: softprops/action-gh-release@v2
        with:
          generate_release_notes: true
`
	}

	return `name: CI

on:
  push:
    branches: [main, master]
  pull_request:
    branches: [main, master]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Verify workspace
        run: echo "CI workflow ready"
`
}

// Parse extracts triggers, jobs, and `uses:` references (with line numbers) from workflow YAML.
func Parse(content string) WorkflowParsed {
	var parsed WorkflowParsed
	var doc yaml.Node
	if err := yaml.Unmarshal([]byte(content), &doc); err != nil {
		parsed.ParseError = err.Error()
		return parsed
	}
	if len(doc.Content) == 0 {
		return parsed
	}
	root := doc.Content[0]
	if root.Kind != yaml.MappingNode {
		parsed.ParseError = "workflow root must be a YAML mapping"
		return parsed
	}

	for i := 0; i+1 < len(root.Content); i += 2 {
		key := root.Content[i].Value
		val := root.Content[i+1]
		switch key {
		case "name":
			parsed.Name = val.Value
		case "on":
			parsed.Triggers = parseTriggers(val)
		case "permissions":
			parsed.Permissions = summarizePermissions(val)
		case "jobs":
			parseJobs(val, &parsed)
		}
	}

	return parsed
}

func parseTriggers(node *yaml.Node) []string {
	switch node.Kind {
	case yaml.ScalarNode:
		if node.Value != "" {
			return []string{node.Value}
		}
	case yaml.SequenceNode:
		var out []string
		for _, item := range node.Content {
			if item.Value != "" {
				out = append(out, item.Value)
			}
		}
		return out
	case yaml.MappingNode:
		var out []string
		for i := 0; i+1 < len(node.Content); i += 2 {
			out = append(out, node.Content[i].Value)
		}
		return out
	}
	return nil
}

func summarizePermissions(node *yaml.Node) string {
	if node.Kind == yaml.ScalarNode {
		return node.Value
	}
	if node.Kind == yaml.MappingNode {
		var parts []string
		for i := 0; i+1 < len(node.Content); i += 2 {
			parts = append(parts, fmt.Sprintf("%s: %s", node.Content[i].Value, node.Content[i+1].Value))
		}
		return strings.Join(parts, ", ")
	}
	return ""
}

func parseJobs(jobsNode *yaml.Node, parsed *WorkflowParsed) {
	if jobsNode.Kind != yaml.MappingNode {
		return
	}
	for i := 0; i+1 < len(jobsNode.Content); i += 2 {
		jobID := jobsNode.Content[i].Value
		jobVal := jobsNode.Content[i+1]
		if jobVal.Kind != yaml.MappingNode {
			continue
		}
		parsed.Jobs = append(parsed.Jobs, parseSingleJob(jobID, jobVal, parsed))
	}
}

func parseSingleJob(jobID string, jobVal *yaml.Node, parsed *WorkflowParsed) JobSummary {
	job := JobSummary{ID: jobID}
	for j := 0; j+1 < len(jobVal.Content); j += 2 {
		jk := jobVal.Content[j].Value
		jv := jobVal.Content[j+1]
		switch jk {
		case "name":
			job.Name = jv.Value
		case "runs-on":
			job.RunsOn = summarizeRunsOn(jv)
		case "needs":
			job.Needs = parseStringOrList(jv)
		case "uses":
			parsed.UsesRefs = append(parsed.UsesRefs, buildUsesRef(jv, jobID, "(reusable workflow)", nil))
		case "steps":
			job.StepCount = parseJobSteps(jv, jobID, parsed)
		}
	}
	return job
}

func parseJobSteps(stepsNode *yaml.Node, jobID string, parsed *WorkflowParsed) int {
	if stepsNode.Kind != yaml.SequenceNode {
		return 0
	}
	for idx, stepNode := range stepsNode.Content {
		extractStepUses(stepNode, jobID, idx+1, parsed)
	}
	return len(stepsNode.Content)
}

func summarizeRunsOn(node *yaml.Node) string {
	if node.Kind == yaml.ScalarNode {
		return node.Value
	}
	if node.Kind == yaml.SequenceNode {
		var vals []string
		for _, item := range node.Content {
			vals = append(vals, item.Value)
		}
		return strings.Join(vals, ", ")
	}
	return ""
}

func parseStringOrList(node *yaml.Node) []string {
	if node.Kind == yaml.ScalarNode && node.Value != "" {
		return []string{node.Value}
	}
	if node.Kind == yaml.SequenceNode {
		var out []string
		for _, item := range node.Content {
			if item.Value != "" {
				out = append(out, item.Value)
			}
		}
		return out
	}
	return nil
}

func extractStepUses(stepNode *yaml.Node, jobID string, stepIdx int, parsed *WorkflowParsed) {
	if stepNode.Kind != yaml.MappingNode {
		return
	}
	stepName := fmt.Sprintf("Step %d", stepIdx)
	var usesNode *yaml.Node
	var withKeys []string

	for i := 0; i+1 < len(stepNode.Content); i += 2 {
		k := stepNode.Content[i].Value
		v := stepNode.Content[i+1]
		switch k {
		case "name":
			if v.Value != "" {
				stepName = v.Value
			}
		case "uses":
			usesNode = v
		case "with":
			withKeys = extractWithKeys(v)
		}
	}

	if usesNode != nil && usesNode.Value != "" {
		parsed.UsesRefs = append(parsed.UsesRefs, buildUsesRef(usesNode, jobID, stepName, withKeys))
	}
}

func extractWithKeys(withNode *yaml.Node) []string {
	if withNode.Kind != yaml.MappingNode {
		return nil
	}
	keys := make([]string, 0, len(withNode.Content)/2)
	for wi := 0; wi+1 < len(withNode.Content); wi += 2 {
		keys = append(keys, withNode.Content[wi].Value)
	}
	return keys
}

func buildUsesRef(node *yaml.Node, jobID, stepName string, withKeys []string) UsesReference {
	raw := strings.TrimSpace(node.Value)
	isLocal := strings.HasPrefix(raw, "./") || strings.HasPrefix(raw, ".\\") || strings.HasPrefix(raw, "docker://")
	ownerRepo := raw
	ref := ""
	if !isLocal {
		if at := strings.LastIndex(raw, "@"); at > 0 {
			ownerRepo = raw[:at]
			ref = raw[at+1:]
		}
	}
	return UsesReference{
		Line:      node.Line,
		Column:    node.Column,
		JobID:     jobID,
		StepName:  stepName,
		Raw:       raw,
		OwnerRepo: ownerRepo,
		Ref:       ref,
		IsLocal:   isLocal,
		WithKeys:  withKeys,
	}
}
