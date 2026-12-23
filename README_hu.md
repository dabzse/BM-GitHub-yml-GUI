# BM GitHub YML GUI

[English](README.md) | **Magyar**

Könnyűsúlyú, Electron-mentes, multiplatformos desktop alkalmazás (**Go + Wails v3 + Monaco Editor**) `.github/workflows/*.yml` (elsősorban `ci.yml` és `release.yml`) fájlok létrehozásához, szerkesztéséhez, commit/push előtti ellenőrzéséhez és a `gh` CLI alapú futáskövetéshez.

## Főbb funkciók

- **Teljes projekt megnyitása és elemzése:**
  - Felismeri a projekt technológiai stackjét (`Go`, `Wails`, `C / C++`, `Qt`, `Rust`, `Node.js / TypeScript`, `Python`, `.NET`, `Java / Maven`, `JVM / Gradle`, `Docker`, `Make`, `Task`).
  - Kiolvassa a `git` állapotot (branch, remote / GitHub `owner/repo`, tagek, módosított fájlok) és a `gh` CLI állapotát (`gh --version`, `gh auth status`).
  - A projekt fájljait megmutatja kontextusnak (read-only előnézet), miközben a `.github/workflows/*.yml` fájlokat nyitja meg szerkesztésre.
- **Proaktív workflow-felajánlás és stack-függő sablonok:**
  - Ha egy megnyitott projektből hiányzik a `ci.yml` vagy a `release.yml`, az alkalmazás felajánlja egyik vagy mindkettő létrehozását a felismert technológiához igazított sablonból.
- **Monaco Editor + kétpaneles nézet:**
  - Teljes értékű YAML-szintaxis, kódösszecsukás, keresés/csere, automatikus világos/sötét téma és inline hiba-aláhúzás.
  - **`Left`** (`Ctrl+B`) és **`Right`** (`Alt+I`) oldalsáv-elrejtés, valamint **`Split 2x`** kétpaneles szerkesztés (pl. `ci.yml` és `release.yml` egymás mellett).
  - Mentetlen módosítás elleni figyelmeztetés fül bezárásakor és projektváltáskor.
- **Pre-push ellenőrző (`Check` fül — „`uses:` checker before commit and push”):**
  - Beépített **`actionlint`** (`github.com/rhysd/actionlint`) a YAML-szintaxis, `${{ }}` kifejezések, `needs`, runner nevek és `run:` szkriptek ellenőrzésére.
  - **Dinamikus `uses:` / `action.yml` ellenőrzés:** helyi (`.github/actions/...`) és távoli (`owner/repo@ref`) actionök `action.yml` fájljának lekérése (24 órás gyorsítótárral, `raw.githubusercontent.com` + `gh api` támogatással), elírt vagy hiányzó kötelező `with:` inputok, elavult inputok és újabb major kiadások jelzése.
  - **`secrets.*` ellenőrzés:** `gh secret list` segítségével figyelmeztet a repón nem található titkos kulcsokra.
  - **`Apply Fix`:** egykattintásos javítás elírt `with:` kulcsokhoz, major verziófrissítéshez, hiányzó `permissions: contents: write`-hoz és `actions/checkout` `fetch-depth: 0`-hoz.
- **Git műveletek és `gh` Actions monitor (`Git & Runs` fül):**
  - **`Check & Commit`:** csak sikeres workflow-ellenőrzés után commitolja a `.github/workflows/` változásait.
  - **`Push Branch`** és **`Push Tag`** (`v*.*.*` kiadási tag push előtt szintén lefuttatja a workflow-ellenőrzést).
  - **`gh run list` + `Watch`:** futások élő követése, job/step bontás (`Steps`), sikertelen futások újraindítása (`Rerun`), és **`Diagnose`** gomb, amely a `gh run view --log-failed` kimenete alapján dokumentáció-alapú javítási javaslatokat ad.
  - **`gh` CLI fiók kijelzés és váltás:** a `Git & Runs` panelen jól láthatóan jelzi az aktív `@felhasználónevet` (`gh auth status`), figyelmeztet hiányzó belépés esetén, több bejelentkezett fiók között egy kattintással vált (**`Csere`** / `gh auth switch --user`), illetve támogatja új fiók hozzáadását PAT tokennel (`gh auth login --with-token`) vagy böngészős `gh auth login` parancs másolásával.

## Tag push és futáskövetési tudnivalók

Kiadási tag feltöltése előtt (az alsó terminál **`git push --tags`** gombjával vagy a **`Git és futások`** panel **`Tag Push`** műveletével) ellenőrizd az alábbiakat:

1. **Valódi távoli `origin` repó:** a GitHub Actions workflow-k csak GitHub távoli repóra (`origin`) történő push / tag push után indulnak el.
2. **Kiadási tag formátum (`v*.*.*`):** a `.github/workflows/release.yml` minden platform build jobját (Linux `.tar.xz`, `.deb`, `.rpm`, `.pkg.tar.zst`, Windows `.exe`, macOS `.app` `.zip`) és a GitHub Release létrehozását a `v*.*.*` mintájú tagek (pl. `v0.1.0`) indítják el.
3. **`gh` CLI bejelentkezés:** az aktív `gh auth login` fióknak el kell érnie a célrepót (a bejelentkezett `@fiók` vagy a figyelmeztetés a **`Projektelemzés`** és a **`Git & Futások`** sávon is megjelenik).
4. **Élő követés (`Git & Futások`):** tag push után 1–3 másodperc kell, mire a GitHub API regisztrálja az új futást. Kapcsold be a **`Figyelés`** módot (5 mp-es automatikus frissítés) vagy kattints a **`Frissítés`** gombra, majd a **`Steps`** nézetben nyisd le a jobokat és lépéseket; hiba esetén használd a **`Diagnose`** vagy **`Rerun`** gombot.

## Előfeltételek

- **Go** `1.26+`
- **Node.js** `20+` és **npm**
- **Git** és **GitHub CLI (`gh`)** (`gh auth login` a távoli futások, secret-ek és privát actionök eléréséhez)
- **Linux (GTK3 + WebKit2GTK 4.1):**
  - Fedora: `gtk3-devel`, `webkit2gtk4.1-devel`
  - Debian / Linux Mint / Ubuntu: `libgtk-3-dev`, `libwebkit2gtk-4.1-dev`
  - Arch Linux: `gtk3`, `webkit2gtk-4.1`
  - *(Vagy GTK4 + WebKitGTK 6.0 alapértelmezett `-tags gtk3` nélküli fordításhoz)*

## Build és futtatás

Részletes útmutató (Fedora, Debian / Linux Mint / Ubuntu, Arch Linux, GTK3/GTK4, Windows/macOS, debug naplózás): [BUILD-RUN_hu.md](BUILD-RUN_hu.md).

```bash
# 1. Frontend függőségek telepítése és fordítása
cd frontend
npm ci
npm run build
cd ..

# 2. Go tesztek futtatása
go test -tags gtk3 ./...

# 3. Natív bináris fordítása (Linux GTK3 / WebKit2GTK 4.1)
go build -tags gtk3 -trimpath -ldflags="-w -s" -o bin/bm-github-yml-gui .

# Windows / macOS esetén:
# go build -tags production -trimpath -ldflags="-w -s -H windowsgui" -o bin/bm-github-yml-gui.exe .
# go build -tags production -trimpath -ldflags="-w -s" -o bin/bm-github-yml-gui .

# 4. Indítás (opcionálisan projekt útvonallal)
./bin/bm-github-yml-gui /utvonal/a/projekthez
```

## Gyorsbillentyűk

- `Ctrl+S` / `Cmd+S`: Aktív workflow mentése
- `Ctrl+B` / `Cmd+B`: Bal oldali projektpanel elrejtése / megjelenítése
- `Alt+I`: Jobb oldali Inspector / Check / Runs panel elrejtése / megjelenítése
- `Ctrl+F` / `Ctrl+H`: Keresés és csere a Monaco Editorban

## Licenc

Kettős licencelés alatt áll (**GNU AGPL-3.0-or-later** + **kereskedelmi licenc**):

- Nyílt forráskód: [LICENSE](LICENSE) (`AGPL-3.0-or-later`)
- Kereskedelmi / kettős licencelési feltételek: [LICENSE-COMMERCIAL_hu.md](LICENSE-COMMERCIAL_hu.md)
