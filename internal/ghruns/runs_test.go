package ghruns

import "testing"

func TestAnalyzeFailureLogMatchesKnownSignatures(t *testing.T) {
	cases := []struct {
		name      string
		log       string
		wantTitle string
	}{
		{
			name:      "403 release permission",
			log:       "Error: Resource not accessible by integration (403) while creating release",
			wantTitle: "Insufficient GITHUB_TOKEN permissions (HTTP 403)",
		},
		{
			name:      "missing required input",
			log:       "Error: Input required and not supplied: token",
			wantTitle: "Invalid or missing `with:` action input",
		},
		{
			name:      "missing webkit2gtk",
			log:       "Package 'webkit2gtk-4.1' not found in pkg-config",
			wantTitle: "Missing Linux GTK / WebKit2GTK development packages",
		},
		{
			name:      "artifact path missing",
			log:       "Warning: No files were found with the provided path: dist/*.tar.gz",
			wantTitle: "Artifact or release file path not found",
		},
	}

	for _, tc := range cases {
		hints := AnalyzeFailureLog(tc.log)
		found := false
		for _, h := range hints {
			if h.Title == tc.wantTitle {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("%s: expected hint %q, got %#v", tc.name, tc.wantTitle, hints)
		}
	}
}
