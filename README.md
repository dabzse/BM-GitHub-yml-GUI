# BM GitHub YML GUI

**English** | [Magyar](README_hu.md)

A lightweight, non-Electron, cross-platform desktop application (**Go + Wails v3 + Monaco Editor**) for authoring, validating (before commit and push), committing/tagging, and monitoring `.github/workflows/*.yml` workflows via the GitHub CLI (`gh`).

## Key Features

- **Full Project Context & Stack Analysis:**
  - Detects project stacks (`Go`, `Wails`, `C / C++`, `Qt`, `Rust`, `Node.js / TypeScript`, `Python`, `.NET`, `Java / Maven`, `JVM / Gradle`, `Docker`, `Make`, `Task`).
  - Reads `git` status (branch, remote / GitHub `owner/repo`, tags, dirty files) and `gh` CLI auth status (`gh --version`, `gh auth status`).
  - Provides a shallow project explorer with read-only previews of context files while focusing editing on `.github/workflows/*.yml`.
- **Proactive Workflow Setup & Stack-Aware Templates:**
  - Automatically offers to create missing `ci.yml` and/or `release.yml` files using starter templates tailored to the detected project stack.
- **Monaco Editor & Side-by-Side Split View:**
  - Full YAML syntax highlighting, folding, find/replace, automatic light/dark theme switching, and inline diagnostic markers.
  - Toggleable **`Left`** (`Ctrl+B`) and **`Right`** (`Alt+I`) panels plus **`Split 2x`** side-by-side editing (e.g., `ci.yml` and `release.yml` next to each other).
  - Unsaved changes confirmation dialog on tab close and project switching.
- **Pre-Push Gate (`Check` tab — "`uses:` checker before commit and push"):**
  - Embedded **`actionlint`** (`github.com/rhysd/actionlint`) for workflow syntax, `${{ }}` expression typing, `needs`, runner labels, and inline script checks.
  - **Dynamic `uses:` / `action.yml` validation:** resolves both local (`.github/actions/...`) and remote (`owner/repo@ref`) `action.yml` files (with a 24h local cache via `raw.githubusercontent.com` + `gh api`), catching unknown/typoed `with:` inputs, missing required inputs, deprecation notices, and newer major releases.
  - **`secrets.*` validation:** checks referenced `${{ secrets.* }}` names against `gh secret list` (excluding `GITHUB_TOKEN`).
  - **One-click `Apply Fix`:** fixes `with:` key typos, updates major `@vX` tags, inserts `permissions: contents: write`, and adds `fetch-depth: 0` to `actions/checkout`.
- **Git Operations & `gh` Actions Monitor (`Git & Runs` tab):**
  - **`Check & Commit`:** validates all `.github/workflows/*.yml` files before committing workflow changes.
  - **`Push Branch`** and **`Push Tag`** (tag pushes also enforce the pre-push workflow check).
  - **`gh run list` + `Watch`** (5s auto-refresh), expandable job/step breakdown (`Steps`), **`Rerun`** (`--failed`), and **`Diagnose`** (`gh run view --log-failed` paired with documentation-backed troubleshooting hints).
  - **`gh` CLI Account Indicator & Switcher:** visibly displays the active `@account` (from `gh auth status`) or warns when unauthenticated, lets multi-account users switch active accounts directly via **`Switch`** (`gh auth switch --user`), and offers adding/switching via PAT (`gh auth login --with-token`) or browser OAuth (`gh auth login`).

## Release Tag Push & Run Monitoring Checklist

Before pushing a release tag (`git push --tags` from the bottom terminal, or **`Push Tag`** in the **`Git & Runs`** tab), verify these prerequisites:

1. **Remote `origin` configured:** pushing a tag to a real GitHub remote (`origin`) is what triggers GitHub Actions remotely.
2. **Release tag pattern (`v*.*.*`):** `.github/workflows/release.yml` runs all platform build jobs (Linux `.tar.xz`, `.deb`, `.rpm`, `.pkg.tar.zst`, Windows `.exe`, macOS `.app` `.zip`) and creates the GitHub Release when a tag matching `v*.*.*` (for example `v0.1.0`) is pushed.
3. **`gh` CLI authenticated:** ensure `gh auth login` is active for the account owning or having access to the repository (the active `@account` or warning is shown in **`Project Analysis`** and **`Git & Runs`**).
4. **Live monitoring (`Git & Runs`):** GitHub Actions usually takes 1–3 seconds after tag push to register the run. Toggle **`Watch`** (5s polling) or click **`Refresh`**, then expand **`Steps`** to inspect each job and step, **`Diagnose`** on failures, or **`Rerun`** (`--failed`).

## Prerequisites

- **Go** `1.26+`
- **Node.js** `20+` and **npm**
- **Git** and **GitHub CLI (`gh`)** (`gh auth login` for remote runs, secrets checks, and private actions)
- **Linux (GTK3 + WebKit2GTK 4.1):**
  - Fedora: `gtk3-devel`, `webkit2gtk4.1-devel`
  - Debian / Linux Mint / Ubuntu: `libgtk-3-dev`, `libwebkit2gtk-4.1-dev`
  - Arch Linux: `gtk3`, `webkit2gtk-4.1`
  - *(Or GTK4 + WebKitGTK 6.0 when building without `-tags gtk3`)*

## Building & Running

Full guide (Fedora, Debian / Linux Mint / Ubuntu, Arch Linux, GTK3/GTK4, Windows/macOS, debug logging): [BUILD-RUN.md](BUILD-RUN.md).

```bash
# 1. Install and build the frontend
cd frontend
npm ci
npm run build
cd ..

# 2. Run Go unit tests
go test -tags gtk3 ./...

# 3. Build native binary (Linux GTK3 / WebKit2GTK 4.1)
go build -tags gtk3 -trimpath -ldflags="-w -s" -o bin/bm-github-yml-gui .

# Windows / macOS:
# go build -tags production -trimpath -ldflags="-w -s -H windowsgui" -o bin/bm-github-yml-gui.exe .
# go build -tags production -trimpath -ldflags="-w -s" -o bin/bm-github-yml-gui .

# 4. Launch (optionally pass a project path)
./bin/bm-github-yml-gui /path/to/project
```

## Keyboard Shortcuts

- `Ctrl+S` / `Cmd+S`: Save focused workflow
- `Ctrl+B` / `Cmd+B`: Toggle left project sidebar
- `Alt+I`: Toggle right Inspector / Check / Runs panel
- `Ctrl+F` / `Ctrl+H`: Find & replace inside Monaco Editor

## License

Dual-licensed under **GNU AGPL-3.0-or-later** and a **Commercial License**:

- Open source: [LICENSE](LICENSE) (`AGPL-3.0-or-later`)
- Commercial / dual-licensing terms: [LICENSE-COMMERCIAL.md](LICENSE-COMMERCIAL.md)
