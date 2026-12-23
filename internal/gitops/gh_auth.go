package gitops

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

var validGHAccountRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

// SwitchGHAccount switches the active GitHub CLI (`gh`) account for github.com.
func SwitchGHAccount(ctx context.Context, root, account string) (*GitOpResult, error) {
	cleanUser := strings.TrimSpace(account)
	if !validGHAccountRe.MatchString(cleanUser) {
		return nil, fmt.Errorf("invalid GitHub account name: %q", account)
	}

	cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	args := []string{"auth", "switch", "--hostname", "github.com", "--user", cleanUser}
	cmd := exec.CommandContext(cctx, "gh", args...)
	if strings.TrimSpace(root) != "" {
		cmd.Dir = root
	}

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()

	combined := strings.TrimSpace(strings.TrimSpace(stdout.String()) + "\n" + strings.TrimSpace(stderr.String()))
	if combined == "" && err != nil {
		combined = err.Error()
	}
	return &GitOpResult{
		Success: err == nil,
		Command: "gh " + strings.Join(args, " "),
		Output:  combined,
	}, nil
}

// LoginGHWithToken authenticates a GitHub account via `gh auth login --with-token` using stdin.
func LoginGHWithToken(ctx context.Context, root, token string) (*GitOpResult, error) {
	cleanToken := strings.TrimSpace(token)
	if cleanToken == "" {
		return nil, errors.New("token cannot be empty")
	}

	cctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	args := []string{"auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--with-token"}
	cmd := exec.CommandContext(cctx, "gh", args...)
	if strings.TrimSpace(root) != "" {
		cmd.Dir = root
	}
	cmd.Stdin = strings.NewReader(cleanToken + "\n")

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()

	combined := strings.TrimSpace(strings.TrimSpace(stdout.String()) + "\n" + strings.TrimSpace(stderr.String()))
	if combined == "" {
		if err != nil {
			combined = err.Error()
		} else {
			combined = "Authenticated via token."
		}
	}
	return &GitOpResult{
		Success: err == nil,
		Command: "gh auth login --hostname github.com --git-protocol https --with-token",
		Output:  combined,
	}, nil
}
