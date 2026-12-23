package main

import (
	"hash/fnv"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

func TestResolveInitialWorkingDirStepsUpFromBin(t *testing.T) {
	root := t.TempDir()
	binDir := filepath.Join(root, "bin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, ".github"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := resolveInitialWorkingDir(binDir); got != root {
		t.Fatalf("expected %q, got %q", root, got)
	}
}

func TestProjectServiceInitialStateReadsCurrentProjectWorkflows(t *testing.T) {
	svc := &ProjectService{}
	state, err := svc.GetInitialState()
	if err != nil {
		t.Fatalf("GetInitialState error: %v", err)
	}
	if state.InitialError != "" {
		t.Fatalf("InitialError: %s", state.InitialError)
	}
	if state.Project == nil {
		t.Fatalf("expected state.Project != nil")
	}
	if len(state.Project.Workflows) < 2 {
		cwd, _ := os.Getwd()
		t.Fatalf("expected >= 2 workflows in %s, got %#v", cwd, state.Project.Workflows)
	}
	doc, err := (&WorkflowService{}).LoadWorkflow(state.Project.RootPath, state.Project.Workflows[0].FileName)
	if err != nil {
		t.Fatalf("LoadWorkflow error: %v", err)
	}
	if doc.Content == "" {
		t.Fatalf("expected non-empty workflow content")
	}
}

func TestOwnWorkflowsPassStaticCheck(t *testing.T) {
	svc := &WorkflowService{}
	reports, err := svc.CheckAllWorkflows(".", false)
	if err != nil {
		t.Fatalf("CheckAllWorkflows failed: %v", err)
	}
	if len(reports) < 2 {
		t.Fatalf("expected >= 2 workflow reports, got %d", len(reports))
	}
	for _, rep := range reports {
		if !rep.Passed {
			t.Errorf("%s failed static check: %#v", rep.FileName, rep.Diagnostics)
		}
	}
}

func fnv32a(s string) uint32 {
	h := fnv.New32a()
	_, _ = h.Write([]byte(s))
	return h.Sum32()
}

var tsBindingCallRe = regexp.MustCompile(`export function (\w+)\([\s\S]*?\$Call\.ByID\((\d+)`)

func TestFrontendBindingsMatchMainServiceIDs(t *testing.T) {
	services := []struct {
		file string
		name string
		typ  reflect.Type
	}{
		{"projectservice.ts", "ProjectService", reflect.TypeOf(&ProjectService{})},
		{"workflowservice.ts", "WorkflowService", reflect.TypeOf(&WorkflowService{})},
		{"gitactionsservice.ts", "GitActionsService", reflect.TypeOf(&GitActionsService{})},
	}

	for _, svc := range services {
		verifyServiceBindingsFile(t, svc.file, svc.name, svc.typ)
	}
}

func verifyServiceBindingsFile(t *testing.T, file, svcName string, svcType reflect.Type) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("frontend", "bindings", "bm-github-yml-gui", file))
	if err != nil {
		t.Fatalf("read %s: %v", file, err)
	}
	text := string(raw)
	if strings.Contains(text, `$Call.ByName("bm-github-yml-gui.`) {
		t.Fatalf("%s uses Go-test-only module prefix instead of package main ID", file)
	}
	matches := tsBindingCallRe.FindAllStringSubmatch(text, -1)
	if len(matches) == 0 {
		t.Fatalf("no bindings found in %s", file)
	}
	for _, m := range matches {
		assertBindingMatch(t, svcName, svcType, m[1], m[2])
	}
}

func assertBindingMatch(t *testing.T, svcName string, svcType reflect.Type, methodName, rawID string) {
	t.Helper()
	gotID, err := strconv.ParseUint(rawID, 10, 32)
	if err != nil {
		t.Fatalf("%s.%s invalid ByID %q: %v", svcName, methodName, rawID, err)
	}
	if _, ok := svcType.MethodByName(methodName); !ok {
		t.Errorf("%s.%s missing on Go service", svcName, methodName)
	}
	wantID := fnv32a("main." + svcName + "." + methodName)
	if uint32(gotID) != wantID {
		t.Errorf("%s.%s ByID = %d, want %d (main.%s.%s)", svcName, methodName, gotID, wantID, svcName, methodName)
	}
}
