# BM GitHub YML GUI — Build és futtatási útmutató

[English](BUILD-RUN.md) | **Magyar** | [README](README_hu.md)

Részletes útmutató a **BM GitHub YML GUI** fordításához, teszteléséhez, fejlesztői módú és production futtatásához.

## 1. Előfeltételek

| Eszköz / Csomag                               | Verzió / Megjegyzés                                                                           |
| :-------------------------------------------- | :-------------------------------------------------------------------------------------------- |
| **Go**                                        | `1.26+` (`go.mod`: `go 1.26.0`)                                                               |
| **Node.js & npm**                             | `Node.js 20+` (CI-ban `24` használt)                                                          |
| **Git**                                       | Helyi repó státusz, branch, tag és commit műveletekhez                                        |
| **GitHub CLI (`gh`)**                         | Opcionális, ajánlott (`gh auth login` a futások, secret-ek és privát actionök ellenőrzéséhez) |
| **Linux (GTK3 / WebKit2GTK 4.1 — ajánlott)**  | `gtk3` + `webkit2gtk-4.1` fejlesztői csomagok, `pkg-config`, `gcc`                            |
| **Linux (GTK4 / WebKitGTK 6.0 — opcionális)** | Alapértelmezett Wails v3 Linux cél, ha `-tags gtk3` nélkül fordítasz                          |
| **Wails v3 CLI (`wails3`) & Task**            | Opcionális (`task dev`, `task build`, `task package` munkafolyamatokhoz)                      |

### Linux rendszercsomagok telepítése (GTK3 / WebKit2GTK 4.1)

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

*(Ha `-tags gtk3` nélkül, alapértelmezett GTK4-gyel fordítasz: Fedorán `gtk4-devel webkitgtk6.0-devel`, Debian / Linux Mint / Ubuntu alatt `libgtk-4-dev libwebkitgtk-6.0-dev`, Arch Linuxon `gtk4 webkitgtk-6.0` szükséges.)*

---

## 2. Frontend telepítése és fordítása

A Go alkalmazás a `//go:embed all:frontend/dist` direktívával beágyazza a frontendet, ezért **Go build vagy gyökérszintű `go test .` előtt** a `frontend/dist` mappának léteznie kell.

```bash
cd frontend
npm ci
npx tsc --noEmit
npm run build
cd ..
```

Fejlesztés közbeni gyors (nem minifikált) buildhez:

```bash
cd frontend
npm run build:dev
cd ..
```

---

## 3. Tesztelés és statikus ellenőrzés

```bash
# Minden Go egységteszt futtatása (Linux GTK3)
go test -tags gtk3 -count=1 -v ./...

# Csak a belső Go csomagok tesztelése (frontend/dist nélkül is futtatható)
go test -v ./internal/...

# Statikus Go ellenőrzés
go vet -tags gtk3 ./...
```

---

## 4. Natív bináris fordítása (Production)

### Linux (GTK3 + WebKit2GTK 4.1)

```bash
mkdir -p bin
go build -tags production,gtk3 -trimpath -ldflags="-w -s" -o bin/bm-github-yml-gui .
```

*(Ha a rendszereden GTK4 + WebKitGTK 6.0 is telepítve van, a `-tags production` is használható `gtk3` nélkül.)*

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

## 5. Alkalmazás indítása

```bash
# Indítás az aktuális munkakönyvtár (vagy a bin/ szülőkönyvtára) megnyitásával
./bin/bm-github-yml-gui

# Indítás konkrét projektmappa megnyitásával
./bin/bm-github-yml-gui /utvonal/a/projekthez

# Részletes Wails / asset debug naplózással
BM_DEBUG=1 ./bin/bm-github-yml-gui /utvonal/a/projekthez
```

---

## 6. Fejlesztői mód (Wails v3 dev / Taskfile)

Ha telepítve van a `wails3` és a `task` CLI:

```bash
# Hot-reload fejlesztői szerver indítása (alapértelmezett Vite port: 9245)
wails3 dev -config ./build/config.yml -port 9245

# Vagy Taskfile használatával
task dev
task build
task run
```

*(Megjegyzés: ha Linuxon csak GTK3 / WebKit2GTK 4.1 érhető el GTK4 helyett, használd a fenti `-tags gtk3` `go build` parancsot.)*
