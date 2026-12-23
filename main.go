package main

import (
	"embed"
	"log"
	"log/slog"
	"net/http"
	"os"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var appIcon []byte

func main() {
	initialPath := ""
	if len(os.Args) > 1 {
		initialPath = os.Args[1]
	}

	projectService := &ProjectService{}
	workflowService := &WorkflowService{}
	gitActionsService := &GitActionsService{}

	logLevel := slog.LevelWarn
	if os.Getenv("BM_DEBUG") == "1" {
		logLevel = slog.LevelDebug
	}

	assetHandler := application.AssetFileServerFS(assets)
	if os.Getenv("BM_DEBUG") == "1" {
		inner := assetHandler
		assetHandler = http.HandlerFunc(func(rw http.ResponseWriter, req *http.Request) {
			log.Printf("[asset] %s %s (Origin=%q)", req.Method, req.URL.Path, req.Header.Get("Origin"))
			inner.ServeHTTP(rw, req)
		})
	}

	app := application.New(application.Options{
		Name:        "bm-github-yml-gui",
		Description: "Universal GitHub Actions workflow analyzer, editor, and gh CLI GUI",
		Icon:        appIcon,
		LogLevel:    logLevel,
		Services: []application.Service{
			application.NewService(projectService),
			application.NewService(workflowService),
			application.NewService(gitActionsService),
		},
		Assets: application.AssetOptions{
			Handler: assetHandler,
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:  "BM GitHub YML GUI",
		Width:  1320,
		Height: 840,
		Linux: application.LinuxWindow{
			Icon: appIcon,
		},
		Mac: application.MacWindow{
			InvisibleTitleBarHeight: 40,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                application.MacTitleBarHiddenInset,
		},
		BackgroundColour: application.NewRGB(18, 20, 26),
		URL:              "/",
	})

	projectService.setRuntime(app, win, initialPath)

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
