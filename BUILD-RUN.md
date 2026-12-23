# BM GitHub YML GUI — Build & Run Guide

**English** | [Magyar](BUILD-RUN_hu.md) | [README](README.md)

Detailed instructions for building, testing, and running **BM GitHub YML GUI** in development and production modes.

## 1. Prerequisites

| Tool / Package                                  | Version / Notes                                                                                |
| :---------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| **Go**                                          | `1.26+` (`go.mod`: `go 1.26.0`)                                                                |
| **Node.js & npm**                               | `Node.js 20+` (CI uses `24`)                                                                   |
| **Git**                                         | Required for local repo status, branch, tag, and commit actions                                |
| **GitHub CLI (`gh`)**                           | Optional, recommended (`gh auth login` for workflow runs, secrets checks, and private actions) |
| **Linux (GTK3 / WebKit2GTK 4.1 — recommended)** | `gtk3` + `webkit2gtk-4.1` development headers, `pkg-config`, `gcc`                             |
| **Linux (GTK4 / WebKitGTK 6.0 — optional)**     | Default Wails v3 Linux target when building without `-tags gtk3`                               |
| **Wails v3 CLI (`wails3`) & Task**              | Optional (`task dev`, `task build`, `task package` helpers)                                    |

### Linux System Packages (GTK3 / WebKit2GTK 4.1)

#### Fedora

```bash
sudo dnf install gcc pkg-config gtk3-devel webkit2gtk4.1-devel
```

#### Debian / Linux Mint / Ubuntu

```bash
sudo apt-get update
sudo apt-get install -y pkg-config gcc libgtk-3-dev libwebkit2gtk-4.1-dev
```

#### Arch Linux

```bash
sudo pacman -S base-devel gtk3 webkit2gtk-4.1
```

*(For default GTK4 builds without `-tags gtk3`, install `gtk4-devel webkitgtk6.0-devel` on Fedora, `libgtk-4-dev libwebkitgtk-6.0-dev` on Debian / Linux Mint / Ubuntu, or `gtk4 webkitgtk-6.0` on Arch Linux.)*

---

## 2. Install & Build the Frontend

Because the Go binary embeds the built web UI via `//go:embed all:frontend/dist`, `frontend/dist` **must exist before** running `go build` or root-package `go test .`.

```bash
cd frontend
npm ci
npx tsc --noEmit
npm run build
cd ..
```

For an unminified development build:

```bash
cd frontend
npm run build:dev
cd ..
```

---

## 3. Tests & Static Checks

```bash
# Run all Go unit tests (Linux GTK3)
go test -tags gtk3 -count=1 -v ./...

# Run internal Go package tests only (works even before frontend build)
go test -v ./internal/...

# Run Go static analysis
go vet -tags gtk3 ./...
```

---

## 4. Build Native Binary (Production)

### Linux (GTK3 + WebKit2GTK 4.1)

```bash
mkdir -p bin
go build -tags production,gtk3 -trimpath -ldflags="-w -s" -o bin/bm-github-yml-gui .
```

*(If GTK4 + WebKitGTK 6.0 headers are installed on your host, you can omit `gtk3` and use `-tags production`.)*

### Windows (amd64)

```powershell
mkdir -Force bin
go build -tags production -trimpath -ldflags="-w -s -H windowsgui" -o bin/bm-github-yml-gui.exe .
```

### macOS

```bash
mkdir -p bin
go build -tags production -trimpath -ldflags="-w -s" -o bin/bm-github-yml-gui .
```

---

## 5. Running the Application

```bash
# Launch and automatically inspect the current directory (or parent of bin/)
./bin/bm-github-yml-gui

# Launch directly on a specific repository folder
./bin/bm-github-yml-gui /path/to/project

# Enable verbose Wails & asset debug logging
BM_DEBUG=1 ./bin/bm-github-yml-gui /path/to/project
```

---

## 6. Development Mode (Wails v3 dev / Taskfile)

If `wails3` and `task` are installed:

```bash
# Start hot-reload dev mode (default Vite port: 9245)
wails3 dev -config ./build/config.yml -port 9245

# Or via Taskfile
task dev
task build
task run
```

*(Note: on Linux hosts that only provide GTK3 / WebKit2GTK 4.1 rather than GTK4, use the `-tags gtk3` `go build` command above.)*
