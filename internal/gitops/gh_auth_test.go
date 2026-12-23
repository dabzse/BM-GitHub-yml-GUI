package gitops

import (
	"context"
	"testing"
)

func TestSwitchGHAccountRejectsInvalidUsername(t *testing.T) {
	for _, bad := range []string{"", " ", "../evil", "user;rm", "-flag"} {
		if _, err := SwitchGHAccount(context.Background(), "", bad); err == nil {
			t.Errorf("expected invalid username error for %q", bad)
		}
	}
}

func TestLoginGHWithTokenRejectsEmptyToken(t *testing.T) {
	if _, err := LoginGHWithToken(context.Background(), "", "   "); err == nil {
		t.Fatal("expected error for empty token")
	}
}
