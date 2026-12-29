import "./style.css";
import { Browser } from "@wailsio/runtime";
import { GitActionsService, ProjectService, WorkflowService } from "../bindings/bm-github-yml-gui";
import type { CheckReport } from "../bindings/bm-github-yml-gui/internal/checker/models";
import type { FailureDiagnosis, RunDetail, WorkflowRun } from "../bindings/bm-github-yml-gui/internal/ghruns/models";
import type { ProjectAnalysis, ProjectEntry } from "../bindings/bm-github-yml-gui/internal/project/models";
import type { WorkflowDocument, WorkflowParsed } from "../bindings/bm-github-yml-gui/internal/workflow/models";
import {
  applyQuickFixToKey,
  applyMonacoAppearance,
  createMonacoHost,
  detectLanguageForPath,
  disposeSharedModel,
  type MonacoHost,
} from "./monaco";
import {
  applyCssAppearance,
  DEFAULT_SETTINGS,
  getPresetPalette,
  loadSettings,
  resolvePalette,
  saveSettings,
  THEME_PRESETS,
  type AppSettings,
  type ThemePresetId,
} from "./settings";
import { enhanceAllSelects } from "./themed-select";
import { applyStaticTranslations, AVAILABLE_LANGUAGES, setCurrentLanguage, t } from "./i18n";

interface OpenTab {
  key: string;
  title: string;
  relativePath: string;
  isWorkflow: boolean;
  fileName: string;
  content: string;
  savedContent: string;
  readOnly: boolean;
  parsed?: WorkflowParsed;
  checkReport?: CheckReport | null;
}

type RightTabName = "inspector" | "check" | "runs";

let currentProject: ProjectAnalysis | null = null;
const openTabs: OpenTab[] = [];
let activeTabKey = "";
let secondaryTabKey = "";
let splitMode = false;
let focusedPane: "primary" | "secondary" = "primary";
let hideLeft = localStorage.getItem("bm.hideLeft") === "true";
let hideRight = localStorage.getItem("bm.hideRight") === "true";
let showTerminal = localStorage.getItem("bm.showTerminal") === "true";
let activeRightTab: RightTabName = (localStorage.getItem("bm.rightTab") as RightTabName) || "inspector";
let dismissedOfferRoot = "";
let parseTimer: ReturnType<typeof setTimeout> | null = null;
let watchTimer: ReturnType<typeof setInterval> | null = null;
let watchingRuns = false;
let expandedRunDetail: RunDetail | null = null;
let loadingRunDetailId: number | null = null;
let activeDiagnosis: FailureDiagnosis | null = null;
let loadingDiagnoseId: number | null = null;

// DOM elements
const btnPickFolder = document.getElementById("btn-pick-folder") as HTMLButtonElement;
const openPathForm = document.getElementById("open-path-form") as HTMLFormElement;
const pathInput = document.getElementById("path-input") as HTMLInputElement;
const recentList = document.getElementById("recent-projects-list") as HTMLDataListElement;
const btnRefresh = document.getElementById("btn-refresh") as HTMLButtonElement;
const btnSave = document.getElementById("btn-save") as HTMLButtonElement;
const btnCheckUses = document.getElementById("btn-check-uses") as HTMLButtonElement;
const btnToggleLeft = document.getElementById("btn-toggle-left") as HTMLButtonElement;
const btnToggleTerminal = document.getElementById("btn-toggle-terminal") as HTMLButtonElement;
const btnToggleSplit = document.getElementById("btn-toggle-split") as HTMLButtonElement;
const btnToggleRight = document.getElementById("btn-toggle-right") as HTMLButtonElement;
const btnSettings = document.getElementById("btn-settings") as HTMLButtonElement;
const btnAbout = document.getElementById("btn-about") as HTMLButtonElement;
const statusPill = document.getElementById("status-pill") as HTMLOutputElement;

const bottomTerminalEl = document.getElementById("bottom-terminal") as HTMLElement;
const terminalCwdEl = document.getElementById("terminal-cwd") as HTMLSpanElement;
const terminalOutputEl = document.getElementById("terminal-output") as HTMLPreElement;
const terminalFormEl = document.getElementById("terminal-form") as HTMLFormElement;
const terminalInputEl = document.getElementById("terminal-input") as HTMLInputElement;
const btnTermPushTags = document.getElementById("btn-term-push-tags") as HTMLButtonElement;
const btnTermClear = document.getElementById("btn-term-clear") as HTMLButtonElement;
const btnTermClose = document.getElementById("btn-term-close") as HTMLButtonElement;
const btnBottomTerminal = document.getElementById("btn-bottom-terminal") as HTMLButtonElement;
const btnBottomPushTags = document.getElementById("btn-bottom-push-tags") as HTMLButtonElement;

const workspaceEl = document.getElementById("workspace") as HTMLDivElement;
const leftSidebarEl = document.getElementById("left-sidebar") as HTMLElement;
const rightInspectorEl = document.getElementById("right-inspector") as HTMLElement;
const resizerLeftEl = document.getElementById("resizer-left") as HTMLButtonElement;
const resizerRightEl = document.getElementById("resizer-right") as HTMLButtonElement;

const projectNameBadge = document.getElementById("project-name-badge") as HTMLSpanElement;
const projectAnalysisEl = document.getElementById("project-analysis") as HTMLDivElement;
const workflowsCountEl = document.getElementById("workflows-count") as HTMLSpanElement;
const workflowsListEl = document.getElementById("workflows-list") as HTMLUListElement;
const projectTreeEl = document.getElementById("project-tree") as HTMLDivElement;

const btnCreateCI = document.getElementById("btn-create-ci") as HTMLButtonElement;
const btnCreateRelease = document.getElementById("btn-create-release") as HTMLButtonElement;
const btnCreateBoth = document.getElementById("btn-create-both") as HTMLButtonElement;
const btnCreateCustom = document.getElementById("btn-create-custom") as HTMLButtonElement;
const btnEmptyBoth = document.getElementById("btn-empty-both") as HTMLButtonElement;
const btnEmptyCI = document.getElementById("btn-empty-ci") as HTMLButtonElement;
const btnEmptyRelease = document.getElementById("btn-empty-release") as HTMLButtonElement;

const tablistEl = document.getElementById("editor-tablist") as HTMLDivElement;
const activeFilePathEl = document.getElementById("active-file-path") as HTMLSpanElement;
const activeFileKindEl = document.getElementById("active-file-kind") as HTMLSpanElement;
const yamlValidBadgeEl = document.getElementById("yaml-valid-badge") as HTMLSpanElement;
const offerBannerEl = document.getElementById("workflow-offer-banner") as HTMLElement;
const offerTitleEl = document.getElementById("offer-title") as HTMLElement;
const offerDescEl = document.getElementById("offer-desc") as HTMLSpanElement;
const btnOfferBoth = document.getElementById("btn-offer-both") as HTMLButtonElement;
const btnOfferCI = document.getElementById("btn-offer-ci") as HTMLButtonElement;
const btnOfferRelease = document.getElementById("btn-offer-release") as HTMLButtonElement;
const btnOfferDismiss = document.getElementById("btn-offer-dismiss") as HTMLButtonElement;
const editorEmptyEl = document.getElementById("editor-empty") as HTMLDivElement;
const editorContainerEl = document.getElementById("editor-container") as HTMLDivElement;
const editorSecondaryPaneEl = document.getElementById("editor-secondary-pane") as HTMLDivElement;
const secondaryFileSelectEl = document.getElementById("secondary-file-select") as HTMLSelectElement;
const secondaryValidBadgeEl = document.getElementById("secondary-valid-badge") as HTMLSpanElement;
const btnCloseSplit = document.getElementById("btn-close-split") as HTMLButtonElement;
const monacoHostEl = document.getElementById("monaco-host") as HTMLDivElement;
const monacoHostSecondaryEl = document.getElementById("monaco-host-secondary") as HTMLDivElement;

const inspectorUsesCountEl = document.getElementById("inspector-uses-count") as HTMLSpanElement;
const inspectorBodyEl = document.getElementById("inspector-body") as HTMLDivElement;

const rtabInspector = document.getElementById("rtab-inspector") as HTMLButtonElement;
const rtabCheck = document.getElementById("rtab-check") as HTMLButtonElement;
const rtabRuns = document.getElementById("rtab-runs") as HTMLButtonElement;
const rpanelInspector = document.getElementById("rpanel-inspector") as HTMLElement;
const rpanelCheck = document.getElementById("rpanel-check") as HTMLElement;
const rpanelRuns = document.getElementById("rpanel-runs") as HTMLElement;

const checkSummaryBadgeEl = document.getElementById("check-summary-badge") as HTMLSpanElement;
const checkBodyEl = document.getElementById("check-body") as HTMLDivElement;
const btnRunCheck = document.getElementById("btn-run-check") as HTMLButtonElement;
const btnCheckAll = document.getElementById("btn-check-all") as HTMLButtonElement;

const gitBranchBadgeEl = document.getElementById("git-branch-badge") as HTMLSpanElement;
const ghAuthBannerEl = document.getElementById("gh-auth-banner") as HTMLDivElement;
const ghAuthBadgeEl = document.getElementById("gh-auth-badge") as HTMLSpanElement;
const ghAuthDetailEl = document.getElementById("gh-auth-detail") as HTMLDivElement;
const btnGhManage = document.getElementById("btn-gh-manage") as HTMLButtonElement;
const ghSwitchRowEl = document.getElementById("gh-switch-row") as HTMLDivElement;
const ghAccountSelectEl = document.getElementById("gh-account-select") as HTMLSelectElement;
const btnGhSwitch = document.getElementById("btn-gh-switch") as HTMLButtonElement;
const ghManagePanelEl = document.getElementById("gh-manage-panel") as HTMLDivElement;
const ghPatInputEl = document.getElementById("gh-pat-input") as HTMLInputElement;
const btnGhPatLogin = document.getElementById("btn-gh-pat-login") as HTMLButtonElement;
const btnGhCopyLogin = document.getElementById("btn-gh-copy-login") as HTMLButtonElement;
const btnGhRefreshAuth = document.getElementById("btn-gh-refresh-auth") as HTMLButtonElement;
const btnGhAuthTerm = document.getElementById("btn-gh-auth-term") as HTMLButtonElement;
const gitOpsStatusEl = document.getElementById("git-ops-status") as HTMLDivElement;
const commitMsgInput = document.getElementById("commit-msg-input") as HTMLInputElement;
const tagNameInput = document.getElementById("tag-name-input") as HTMLInputElement;
const btnCheckCommit = document.getElementById("btn-check-commit") as HTMLButtonElement;
const btnGitPush = document.getElementById("btn-git-push") as HTMLButtonElement;
const btnPushTag = document.getElementById("btn-push-tag") as HTMLButtonElement;
const gitOpOutputEl = document.getElementById("git-op-output") as HTMLPreElement;
const btnWatchRuns = document.getElementById("btn-watch-runs") as HTMLButtonElement;
const btnRefreshRuns = document.getElementById("btn-refresh-runs") as HTMLButtonElement;
const runsBodyEl = document.getElementById("runs-body") as HTMLDivElement;

const newWorkflowDialog = document.getElementById("new-workflow-dialog") as HTMLDialogElement;
const newWorkflowForm = document.getElementById("new-workflow-form") as HTMLFormElement;
const newWorkflowNameInput = document.getElementById("new-wf-name") as HTMLInputElement;
const btnCancelNewWorkflow = document.getElementById("btn-cancel-new-wf") as HTMLButtonElement;

const confirmDirtyDialog = document.getElementById("confirm-dirty-dialog") as HTMLDialogElement;
const confirmDirtyMsgEl = document.getElementById("confirm-dirty-msg") as HTMLParagraphElement;
const btnDirtyCancel = document.getElementById("btn-dirty-cancel") as HTMLButtonElement;
const btnDirtyDiscard = document.getElementById("btn-dirty-discard") as HTMLButtonElement;
const btnDirtySave = document.getElementById("btn-dirty-save") as HTMLButtonElement;

const settingsDialog = document.getElementById("settings-dialog") as HTMLDialogElement;
const settingsForm = document.getElementById("settings-form") as HTMLFormElement;
const setLanguageEl = document.getElementById("set-language") as HTMLSelectElement;
const setThemePresetEl = document.getElementById("set-theme-preset") as HTMLSelectElement;
const setCustomColorsEl = document.getElementById("set-custom-colors") as HTMLInputElement;
const setColCanvasEl = document.getElementById("set-col-canvas") as HTMLInputElement;
const setColSurfaceEl = document.getElementById("set-col-surface") as HTMLInputElement;
const setColEditorEl = document.getElementById("set-col-editor") as HTMLInputElement;
const setColTextEl = document.getElementById("set-col-text") as HTMLInputElement;
const setColBorderEl = document.getElementById("set-col-border") as HTMLInputElement;
const setColAccentEl = document.getElementById("set-col-accent") as HTMLInputElement;
const setUiFontSelectEl = document.getElementById("set-ui-font-select") as HTMLSelectElement;
const setUiFontCustomEl = document.getElementById("set-ui-font-custom") as HTMLInputElement;
const setUiSizeEl = document.getElementById("set-ui-size") as HTMLInputElement;
const setUiSizeOutEl = document.getElementById("set-ui-size-out") as HTMLOutputElement;
const setEditorFontSelectEl = document.getElementById("set-editor-font-select") as HTMLSelectElement;
const setEditorFontCustomEl = document.getElementById("set-editor-font-custom") as HTMLInputElement;
const setEditorSizeEl = document.getElementById("set-editor-size") as HTMLInputElement;
const setEditorSizeOutEl = document.getElementById("set-editor-size-out") as HTMLOutputElement;
const btnSettingsReset = document.getElementById("btn-settings-reset") as HTMLButtonElement;

const aboutDialog = document.getElementById("about-dialog") as HTMLDialogElement;
const btnAboutSource = document.getElementById("btn-about-source") as HTMLButtonElement;
const btnAboutLicense = document.getElementById("btn-about-license") as HTMLButtonElement;
const btnAboutClose = document.getElementById("btn-about-close") as HTMLButtonElement;

let appSettings: AppSettings = loadSettings();

function applyAllAppearance(persist = true) {
  const palette = resolvePalette(appSettings);
  applyCssAppearance(appSettings, palette);
  const useCustomTheme = appSettings.themePreset !== "system" || appSettings.useCustomColors;
  applyMonacoAppearance(
    palette,
    useCustomTheme,
    appSettings.editorFontSize,
    appSettings.editorFontFamily,
    [monacoHost, secondaryMonacoHost]
  );
  if (persist) {
    saveSettings(appSettings);
  }
}

function syncFontControl(selectEl: HTMLSelectElement, customEl: HTMLInputElement, value: string) {
  const hasPreset = Array.from(selectEl.options).some((o) => o.value === value && o.value !== "__custom__");
  if (hasPreset) {
    selectEl.value = value;
    customEl.hidden = true;
    customEl.value = value;
  } else {
    selectEl.value = "__custom__";
    customEl.hidden = false;
    customEl.value = value;
  }
}

function wireFontControl(
  selectEl: HTMLSelectElement,
  customEl: HTMLInputElement,
  fallbackFont: string,
  onFontChange: (font: string) => void
) {
  selectEl.addEventListener("change", () => {
    if (selectEl.value === "__custom__") {
      customEl.hidden = false;
      customEl.focus();
      onFontChange(customEl.value.trim() || fallbackFont);
    } else {
      customEl.hidden = true;
      customEl.value = selectEl.value;
      onFontChange(selectEl.value);
    }
  });
  customEl.addEventListener("input", () => {
    onFontChange(customEl.value.trim() || fallbackFont);
  });
}

function syncSettingsControls() {
  setLanguageEl.value = appSettings.language;
  setThemePresetEl.value = appSettings.themePreset;
  setCustomColorsEl.checked = appSettings.useCustomColors;
  const displayed = appSettings.useCustomColors
    ? appSettings.customColors
    : getPresetPalette(appSettings.themePreset);
  setColCanvasEl.value = displayed.bgCanvas;
  setColSurfaceEl.value = displayed.bgSurface;
  setColEditorEl.value = displayed.bgEditor;
  setColTextEl.value = displayed.textPrimary;
  setColBorderEl.value = displayed.border;
  setColAccentEl.value = displayed.accent;
  syncFontControl(setUiFontSelectEl, setUiFontCustomEl, appSettings.uiFontFamily);
  setUiSizeEl.value = String(appSettings.uiFontSize);
  setUiSizeOutEl.textContent = String(appSettings.uiFontSize);
  syncFontControl(setEditorFontSelectEl, setEditorFontCustomEl, appSettings.editorFontFamily);
  setEditorSizeEl.value = String(appSettings.editorFontSize);
  setEditorSizeOutEl.textContent = String(appSettings.editorFontSize);
}

function initSettingsUI() {
  setLanguageEl.innerHTML = "";
  for (const lang of AVAILABLE_LANGUAGES) {
    const opt = document.createElement("option");
    opt.value = lang.code;
    opt.textContent = lang.name;
    setLanguageEl.appendChild(opt);
  }

  setThemePresetEl.innerHTML = "";
  for (const preset of THEME_PRESETS) {
    const opt = document.createElement("option");
    opt.value = preset.id;
    opt.textContent = preset.label;
    setThemePresetEl.appendChild(opt);
  }
  syncSettingsControls();

  setLanguageEl.addEventListener("change", () => {
    appSettings.language = setLanguageEl.value;
    setCurrentLanguage(appSettings.language);
    applyStaticTranslations();
    renderGhAuthBanner(currentProject);
    saveSettings(appSettings);
  });

  setThemePresetEl.addEventListener("change", () => {
    const id = setThemePresetEl.value as ThemePresetId;
    appSettings.themePreset = id;
    if (!appSettings.useCustomColors) {
      const pal = getPresetPalette(id);
      appSettings.customColors = {
        bgCanvas: pal.bgCanvas,
        bgSurface: pal.bgSurface,
        bgEditor: pal.bgEditor,
        textPrimary: pal.textPrimary,
        border: pal.border,
        accent: pal.accent,
      };
    }
    syncSettingsControls();
    applyAllAppearance(true);
  });

  setCustomColorsEl.addEventListener("change", () => {
    appSettings.useCustomColors = setCustomColorsEl.checked;
    applyAllAppearance(true);
  });

  const colorPickers: Array<[HTMLInputElement, keyof AppSettings["customColors"]]> = [
    [setColCanvasEl, "bgCanvas"],
    [setColSurfaceEl, "bgSurface"],
    [setColEditorEl, "bgEditor"],
    [setColTextEl, "textPrimary"],
    [setColBorderEl, "border"],
    [setColAccentEl, "accent"],
  ];
  for (const [input, key] of colorPickers) {
    input.addEventListener("input", () => {
      appSettings.customColors[key] = input.value;
      appSettings.useCustomColors = true;
      setCustomColorsEl.checked = true;
      applyAllAppearance(true);
    });
  }

  wireFontControl(setUiFontSelectEl, setUiFontCustomEl, DEFAULT_SETTINGS.uiFontFamily, (font) => {
    appSettings.uiFontFamily = font;
    applyAllAppearance(true);
  });

  setUiSizeEl.addEventListener("input", () => {
    appSettings.uiFontSize = Number(setUiSizeEl.value);
    setUiSizeOutEl.textContent = setUiSizeEl.value;
    applyAllAppearance(true);
  });

  wireFontControl(setEditorFontSelectEl, setEditorFontCustomEl, DEFAULT_SETTINGS.editorFontFamily, (font) => {
    appSettings.editorFontFamily = font;
    applyAllAppearance(true);
  });

  setEditorSizeEl.addEventListener("input", () => {
    appSettings.editorFontSize = Number(setEditorSizeEl.value);
    setEditorSizeOutEl.textContent = setEditorSizeEl.value;
    applyAllAppearance(true);
  });

  btnSettingsReset.addEventListener("click", () => {
    const sysPal = getPresetPalette("system");
    appSettings = {
      ...DEFAULT_SETTINGS,
      customColors: {
        bgCanvas: sysPal.bgCanvas,
        bgSurface: sysPal.bgSurface,
        bgEditor: sysPal.bgEditor,
        textPrimary: sysPal.textPrimary,
        border: sysPal.border,
        accent: sysPal.accent,
      },
    };
    syncSettingsControls();
    applyAllAppearance(true);
  });

  settingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    settingsDialog.close();
  });

  btnSettings.addEventListener("click", () => {
    syncSettingsControls();
    settingsDialog.showModal();
  });

  btnAbout.addEventListener("click", () => {
    aboutDialog.showModal();
  });

  btnAboutClose.addEventListener("click", () => {
    aboutDialog.close();
  });

  btnAboutSource.addEventListener("click", () => {
    void Browser.OpenURL("https://github.com/dabzse/BM-GitHub-yml-GUI");
  });

  btnAboutLicense.addEventListener("click", () => {
    void Browser.OpenURL("https://www.gnu.org/licenses/agpl-3.0.html");
  });

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (appSettings.themePreset === "system" && !appSettings.useCustomColors) {
      applyAllAppearance(false);
      syncSettingsControls();
    }
  });
}

function setStatus(message: string, kind: "normal" | "ok" | "error" = "normal") {
  statusPill.textContent = message;
  statusPill.classList.remove("is-ok", "is-error");
  if (kind === "ok") statusPill.classList.add("is-ok");
  if (kind === "error") statusPill.classList.add("is-error");
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('<', "&lt;")
    .replaceAll('>', "&gt;")
    .replaceAll('"', "&quot;");
}

function getTabByKey(key: string): OpenTab | undefined {
  return openTabs.find((t) => t.key === key);
}

function getActiveTab(): OpenTab | undefined {
  return getTabByKey(activeTabKey);
}

function getSecondaryTab(): OpenTab | undefined {
  return getTabByKey(secondaryTabKey);
}

function getFocusedTab(): OpenTab | undefined {
  if (splitMode && focusedPane === "secondary") {
    return getSecondaryTab() || getActiveTab();
  }
  return getActiveTab();
}

function isTabDirty(tab: OpenTab): boolean {
  return !tab.readOnly && tab.content !== tab.savedContent;
}

function layoutEditors() {
  requestAnimationFrame(() => {
    monacoHost.layout();
    if (splitMode) {
      secondaryMonacoHost.layout();
    }
  });
}

function applyPanelVisibility() {
  leftSidebarEl.hidden = hideLeft;
  rightInspectorEl.hidden = hideRight;
  bottomTerminalEl.hidden = !showTerminal;
  if (hideLeft) {
    workspaceEl.dataset.hideLeft = "true";
  } else {
    delete workspaceEl.dataset.hideLeft;
  }
  if (hideRight) {
    workspaceEl.dataset.hideRight = "true";
  } else {
    delete workspaceEl.dataset.hideRight;
  }
  btnToggleLeft.setAttribute("aria-pressed", hideLeft ? "false" : "true");
  btnToggleTerminal.setAttribute("aria-pressed", showTerminal ? "true" : "false");
  btnBottomTerminal.setAttribute("aria-pressed", showTerminal ? "true" : "false");
  btnToggleRight.setAttribute("aria-pressed", hideRight ? "false" : "true");
  btnToggleSplit.setAttribute("aria-pressed", splitMode ? "true" : "false");
  localStorage.setItem("bm.hideLeft", String(hideLeft));
  localStorage.setItem("bm.hideRight", String(hideRight));
  localStorage.setItem("bm.showTerminal", String(showTerminal));
  layoutEditors();
}

function switchRightTab(name: RightTabName, revealPanel = true) {
  activeRightTab = name;
  localStorage.setItem("bm.rightTab", name);
  if (revealPanel && hideRight) {
    hideRight = false;
    applyPanelVisibility();
  }
  rtabInspector.setAttribute("aria-selected", name === "inspector" ? "true" : "false");
  rtabCheck.setAttribute("aria-selected", name === "check" ? "true" : "false");
  rtabRuns.setAttribute("aria-selected", name === "runs" ? "true" : "false");
  rpanelInspector.hidden = name !== "inspector";
  rpanelCheck.hidden = name !== "check";
  rpanelRuns.hidden = name !== "runs";
}

const monacoHost: MonacoHost = createMonacoHost(
  monacoHostEl,
  (value) => handleEditorChange("primary", value),
  () => void saveFocusedOrDirtyWorkflow(),
  () => {
    if (focusedPane !== "primary") {
      focusedPane = "primary";
      renderInspector(getFocusedTab());
    }
  }
);

const secondaryMonacoHost: MonacoHost = createMonacoHost(
  monacoHostSecondaryEl,
  (value) => handleEditorChange("secondary", value),
  () => void saveFocusedOrDirtyWorkflow(),
  () => {
    if (focusedPane !== "secondary") {
      focusedPane = "secondary";
      renderInspector(getFocusedTab());
    }
  }
);

function handleEditorChange(pane: "primary" | "secondary", value: string) {
  const tab = pane === "secondary" ? getSecondaryTab() : getActiveTab();
  if (!tab || tab.readOnly) return;
  tab.content = value;
  updateSaveButton();
  renderTabs();

  if (tab.isWorkflow) {
    if (parseTimer) clearTimeout(parseTimer);
    parseTimer = setTimeout(async () => {
      try {
        tab.parsed = await WorkflowService.ParseWorkflowPreview(tab.content);
        monacoHost.setYamlDiagnostic(tab.key, tab.parsed.parseError);
        if (currentProject && !tab.parsed.parseError) {
          const rep = await WorkflowService.CheckWorkflow(currentProject.rootPath, tab.fileName, tab.content, false);
          tab.checkReport = rep;
          monacoHost.setCheckDiagnostics(tab.key, rep?.diagnostics || []);
          if (getFocusedTab()?.key === tab.key) {
            renderCheckReport(rep);
          }
        }
        updateSecondaryBadge();
        if (getFocusedTab()?.key === tab.key || getActiveTab()?.key === tab.key) {
          renderInspector(getFocusedTab());
        }
      } catch {
        // Ignore transient preview parse errors.
      }
    }, 260);
  }
}

function updateSaveButton() {
  const primary = getActiveTab();
  const secondary = splitMode ? getSecondaryTab() : undefined;
  const canSave = Boolean((primary && isTabDirty(primary)) || (secondary && isTabDirty(secondary)));
  btnSave.setAttribute("aria-disabled", canSave ? "false" : "true");
}

function renderRecentProjects(paths: string[]) {
  recentList.innerHTML = "";
  for (const p of paths) {
    const opt = document.createElement("option");
    opt.value = p;
    recentList.appendChild(opt);
  }
}

function renderProjectAnalysis(analysis: ProjectAnalysis) {
  projectNameBadge.textContent = analysis.name || "Project";
  pathInput.value = analysis.rootPath;

  const gitBranch = analysis.git.isRepo ? analysis.git.branch || "HEAD" : "Not a git repo";
  const gitRemote = analysis.git.githubOwnerRepo || analysis.git.remoteUrl || "—";
  let ghText = "Not authenticated";
  if (!analysis.gh.installed) {
    ghText = "Not installed";
  } else if (analysis.gh.authenticated) {
    ghText = `@${analysis.gh.account || "authenticated"} (${analysis.gh.version.split(" ")[0]})`;
  }
  const ghClass = analysis.gh.authenticated ? "badge-ok" : "badge-warn";

  const stacksHtml =
    analysis.stacks.length > 0
      ? `<div class="stack-chips">${analysis.stacks
          .map(
            (s) =>
              `<span class="stack-chip" title="Detected from: ${escapeHtml(s.evidence.join(", "))}">${escapeHtml(s.name)} <span>${escapeHtml(s.evidence[0] || "")}</span></span>`
          )
          .join("")}</div>`
      : `<span class="empty-hint">No specific language manifest detected at root.</span>`;

  projectAnalysisEl.innerHTML = `
    <div class="kv-row">
      <span class="kv-label">Git</span>
      <span class="kv-val" title="${escapeHtml(gitRemote)}">${escapeHtml(gitBranch)}${analysis.git.dirtyCount > 0 ? ` (${analysis.git.dirtyCount} dirty)` : ""}</span>
    </div>
    <div class="kv-row">
      <span class="kv-label">GitHub</span>
      <span class="kv-val">${escapeHtml(gitRemote)}</span>
    </div>
    <div class="kv-row">
      <span class="kv-label">gh CLI</span>
      <span class="badge ${ghClass}">${escapeHtml(ghText)}</span>
    </div>
    <div>
      <div class="kv-label" style="margin-block-end:4px;">Detected Stack</div>
      ${stacksHtml}
    </div>
  `;
}

function renderWorkflowsList(analysis: ProjectAnalysis) {
  workflowsCountEl.textContent = String(analysis.workflows.length);
  workflowsListEl.innerHTML = "";

  if (analysis.workflows.length === 0) {
    const li = document.createElement("li");
    li.className = "empty-hint";
    li.textContent = analysis.workflowsDirExists
      ? "No .yml/.yaml files in .github/workflows/"
      : "No .github/workflows/ directory yet.";
    workflowsListEl.appendChild(li);
    return;
  }

  for (const wf of analysis.workflows) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wf-item-btn";
    if (activeTabKey === `wf:${wf.fileName}`) {
      btn.classList.add("is-active");
    }

    const meta = wf.parseError
      ? `<span class="badge badge-err">YAML error</span>`
      : `<span class="badge">${wf.jobCount} jobs · ${wf.usesCount} uses</span>`;

    const sub = wf.parseError
      ? wf.parseError
      : `${wf.workflowName || wf.fileName} (${(wf.triggers || []).join(", ") || "no triggers"})`;

    btn.innerHTML = `
      <span class="wf-item-top">
        <span>${escapeHtml(wf.fileName)}</span>
        ${meta}
      </span>
      <span class="wf-item-sub">${escapeHtml(sub)}</span>
    `;
    btn.addEventListener("click", () => openWorkflowFile(wf.fileName));
    li.appendChild(btn);
    workflowsListEl.appendChild(li);
  }
}

function renderProjectTree(entries: ProjectEntry[], container: HTMLElement) {
  container.innerHTML = "";
  if (!entries || entries.length === 0) {
    container.innerHTML = `<p class="empty-hint">Empty directory</p>`;
    return;
  }
  for (const entry of entries) {
    container.appendChild(buildTreeNode(entry));
  }
}

function buildTreeNode(entry: ProjectEntry): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "tree-node";

  const row = document.createElement("button");
  row.type = "button";
  row.className = "tree-row";
  if (entry.isWorkflow) {
    row.classList.add("is-workflow");
  }
  row.textContent = `${entry.isDir ? "▸" : "•"} ${entry.name}`;
  row.title = entry.relativePath;

  if (entry.isDir) {
    const childrenWrap = document.createElement("div");
    childrenWrap.className = "tree-children";
    // Expand .github and .github/workflows automatically so workflows stay visible.
    const autoExpand = entry.relativePath === ".github" || entry.relativePath === ".github/workflows";
    childrenWrap.hidden = !autoExpand;
    if (autoExpand) {
      row.textContent = `▾ ${entry.name}`;
    }

    if (entry.children && entry.children.length > 0) {
      for (const child of entry.children) {
        childrenWrap.appendChild(buildTreeNode(child));
      }
    }

    row.addEventListener("click", () => {
      childrenWrap.hidden = !childrenWrap.hidden;
      row.textContent = `${childrenWrap.hidden ? "▸" : "▾"} ${entry.name}`;
    });

    wrapper.appendChild(row);
    wrapper.appendChild(childrenWrap);
  } else {
    row.addEventListener("click", () => {
      if (entry.isWorkflow) {
        void openWorkflowFile(entry.name);
      } else {
        void openContextFile(entry.relativePath, entry.name);
      }
    });
    wrapper.appendChild(row);
  }

  return wrapper;
}

function renderTabs() {
  tablistEl.innerHTML = "";
  for (const tab of openTabs) {
    const wrap = document.createElement("div");
    wrap.className = "tab-wrap";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tab-btn";
    btn.setAttribute("role", "tab");
    const selected = tab.key === activeTabKey;
    btn.setAttribute("aria-selected", selected ? "true" : "false");
    btn.textContent = `${tab.title}${isTabDirty(tab) ? " •" : ""}`;
    btn.title = tab.relativePath;
    btn.addEventListener("click", () => activateTab(tab.key));

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "tab-close";
    closeBtn.setAttribute("aria-label", `Close ${tab.title}`);
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => closeTab(tab.key));

    wrap.appendChild(btn);
    wrap.appendChild(closeBtn);
    tablistEl.appendChild(wrap);
  }
}

function updateSecondaryBadge() {
  const sec = getSecondaryTab();
  if (!splitMode || !sec) {
    secondaryValidBadgeEl.textContent = "—";
    secondaryValidBadgeEl.className = "badge badge-muted";
    return;
  }
  if (!sec.isWorkflow) {
    secondaryValidBadgeEl.textContent = "Read-only";
    secondaryValidBadgeEl.className = "badge badge-muted";
    return;
  }
  if (sec.parsed?.parseError) {
    secondaryValidBadgeEl.textContent = "YAML Error";
    secondaryValidBadgeEl.className = "badge badge-err";
  } else {
    secondaryValidBadgeEl.textContent = "Valid YAML";
    secondaryValidBadgeEl.className = "badge badge-ok";
  }
}

function renderSecondarySelect() {
  secondaryFileSelectEl.innerHTML = "";
  const seenKeys = new Set<string>();

  for (const tab of openTabs) {
    seenKeys.add(tab.key);
    const opt = document.createElement("option");
    opt.value = tab.key;
    opt.textContent = `${tab.relativePath}${isTabDirty(tab) ? " •" : ""}`;
    secondaryFileSelectEl.appendChild(opt);
  }

  if (currentProject) {
    for (const wf of currentProject.workflows) {
      const key = `wf:${wf.fileName}`;
      if (seenKeys.has(key)) continue;
      const opt = document.createElement("option");
      opt.value = key;
      opt.textContent = wf.relativePath;
      secondaryFileSelectEl.appendChild(opt);
    }
  }

  if (secondaryTabKey) {
    secondaryFileSelectEl.value = secondaryTabKey;
  }
}

function renderEditorArea() {
  const tab = getActiveTab();
  renderTabs();
  if (currentProject) {
    renderWorkflowsList(currentProject);
  }

  if (!tab) {
    editorEmptyEl.hidden = false;
    editorContainerEl.hidden = true;
    editorSecondaryPaneEl.hidden = true;
    activeFilePathEl.textContent = "No file open";
    activeFileKindEl.textContent = "—";
    yamlValidBadgeEl.textContent = "—";
    yamlValidBadgeEl.className = "badge badge-muted";
    updateSaveButton();
    renderInspector(undefined);
    return;
  }

  editorEmptyEl.hidden = true;
  editorContainerEl.hidden = false;
  activeFilePathEl.textContent = tab.relativePath;
  activeFileKindEl.textContent = tab.isWorkflow ? "Workflow YAML" : "Project File (Read-only)";
  activeFileKindEl.className = tab.isWorkflow ? "badge badge-ok" : "badge badge-muted";

  monacoHost.setDocument(tab.key, tab.content, detectLanguageForPath(tab.relativePath), tab.readOnly);
  monacoHost.setYamlDiagnostic(tab.key, tab.isWorkflow ? tab.parsed?.parseError : undefined);
  monacoHost.setCheckDiagnostics(tab.key, tab.checkReport?.diagnostics || []);

  const secTab = splitMode ? getSecondaryTab() : undefined;
  if (splitMode && secTab) {
    editorSecondaryPaneEl.hidden = false;
    renderSecondarySelect();
    secondaryMonacoHost.setDocument(
      secTab.key,
      secTab.content,
      detectLanguageForPath(secTab.relativePath),
      secTab.readOnly
    );
    secondaryMonacoHost.setYamlDiagnostic(secTab.key, secTab.isWorkflow ? secTab.parsed?.parseError : undefined);
    secondaryMonacoHost.setCheckDiagnostics(secTab.key, secTab.checkReport?.diagnostics || []);
  } else {
    editorSecondaryPaneEl.hidden = true;
  }

  updateSecondaryBadge();
  updateSaveButton();
  renderInspector(getFocusedTab());
  renderCheckReport(getFocusedTab()?.checkReport || null);
  layoutEditors();
}

function renderInspector(tab: OpenTab | undefined) {
  if (!tab?.isWorkflow) {
    inspectorUsesCountEl.textContent = "0 uses";
    yamlValidBadgeEl.textContent = tab ? "Read-only" : "—";
    yamlValidBadgeEl.className = "badge badge-muted";
    inspectorBodyEl.innerHTML = `<p class="empty-hint">Open a <code>.github/workflows/*.yml</code> file to inspect triggers, jobs, and <code>uses:</code> actions.</p>`;
    return;
  }

  const parsed = tab.parsed;
  if (!parsed) {
    return;
  }

  if (parsed.parseError) {
    yamlValidBadgeEl.textContent = "YAML Error";
    yamlValidBadgeEl.className = "badge badge-err";
    inspectorUsesCountEl.textContent = "—";
    inspectorBodyEl.innerHTML = `
      <div class="inspector-card">
        <h3>YAML Syntax Error</h3>
        <p style="margin:0;color:var(--err);font-family:var(--font-mono);font-size:11.5px;">${escapeHtml(parsed.parseError)}</p>
      </div>
    `;
    return;
  }

  yamlValidBadgeEl.textContent = "Valid YAML";
  yamlValidBadgeEl.className = "badge badge-ok";
  inspectorUsesCountEl.textContent = `${parsed.usesRefs.length} uses`;

  const triggersHtml =
    parsed.triggers.length > 0
      ? parsed.triggers.map((t) => `<span class="badge">${escapeHtml(t)}</span>`).join(" ")
      : `<span class="empty-hint">None</span>`;

  const jobsHtml =
    parsed.jobs.length > 0
      ? parsed.jobs
          .map(
            (j) => `
        <div class="kv-row">
          <span class="kv-val" style="text-align:start;">${escapeHtml(j.id)}</span>
          <span class="kv-label">${escapeHtml(j.runsOn || "reusable")} · ${j.stepCount} steps</span>
        </div>`
          )
          .join("")
      : `<span class="empty-hint">No jobs defined</span>`;

  const usesHtml =
    parsed.usesRefs.length > 0
      ? parsed.usesRefs
          .map(
            (u, idx) => `
        <button type="button" class="uses-item" data-line="${u.line}" data-uses-idx="${idx}">
          <span class="uses-top">
            <span>${escapeHtml(u.ownerRepo)}${u.ref ? `@${escapeHtml(u.ref)}` : ""}</span>
            <span class="badge">L${u.line}</span>
          </span>
          <span class="uses-sub">${escapeHtml(u.jobId)} → ${escapeHtml(u.stepName)}${u.withKeys.length ? ` · with: ${escapeHtml(u.withKeys.join(", "))}` : ""}</span>
        </button>`
          )
          .join("")
      : `<span class="empty-hint">No <code>uses:</code> actions found yet.</span>`;

  inspectorBodyEl.innerHTML = `
    <div class="inspector-card">
      <h3>Workflow</h3>
      <div class="kv-row">
        <span class="kv-label">Name</span>
        <span class="kv-val">${escapeHtml(parsed.name || "(unnamed)")}</span>
      </div>
      <div class="kv-row">
        <span class="kv-label">Permissions</span>
        <span class="kv-val">${escapeHtml(parsed.permissions || "default")}</span>
      </div>
      <div>${triggersHtml}</div>
    </div>

    <div class="inspector-card">
      <h3>Jobs (${parsed.jobs.length})</h3>
      ${jobsHtml}
    </div>

    <div class="inspector-card">
      <h3>uses: Actions (${parsed.usesRefs.length})</h3>
      ${usesHtml}
      <p class="empty-hint" style="margin-block-start:4px;">Click any entry to jump to its line, or use the <b>Check</b> tab for <code>actionlint</code> + <code>action.yml</code> validation.</p>
    </div>
  `;

  inspectorBodyEl.querySelectorAll<HTMLButtonElement>(".uses-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const line = Number(btn.dataset.line || "1");
      jumpToEditorLine(line);
    });
  });
}

function jumpToEditorLine(lineNumber: number) {
  if (splitMode && focusedPane === "secondary") {
    secondaryMonacoHost.revealLine(lineNumber);
    return;
  }
  monacoHost.revealLine(lineNumber);
}

function activateTab(key: string) {
  activeTabKey = key;
  focusedPane = "primary";
  renderEditorArea();
}

function promptDirtyChoice(message: string): Promise<"save" | "discard" | "cancel"> {
  return new Promise((resolve) => {
    confirmDirtyMsgEl.textContent = message;
    let settled = false;
    const finish = (choice: "save" | "discard" | "cancel") => {
      if (settled) return;
      settled = true;
      cleanup();
      if (confirmDirtyDialog.open) confirmDirtyDialog.close();
      resolve(choice);
    };
    const onCancel = () => finish("cancel");
    const onDiscard = () => finish("discard");
    const onSave = () => finish("save");
    const onDialogCancel = (e: Event) => {
      e.preventDefault();
      finish("cancel");
    };
    const cleanup = () => {
      btnDirtyCancel.removeEventListener("click", onCancel);
      btnDirtyDiscard.removeEventListener("click", onDiscard);
      btnDirtySave.removeEventListener("click", onSave);
      confirmDirtyDialog.removeEventListener("cancel", onDialogCancel);
    };
    btnDirtyCancel.addEventListener("click", onCancel);
    btnDirtyDiscard.addEventListener("click", onDiscard);
    btnDirtySave.addEventListener("click", onSave);
    confirmDirtyDialog.addEventListener("cancel", onDialogCancel);
    confirmDirtyDialog.showModal();
  });
}

async function ensureDirtyTabsHandled(tabs: OpenTab[], actionLabel: string): Promise<boolean> {
  const dirty = tabs.filter(isTabDirty);
  if (dirty.length === 0) return true;
  const names = dirty.map((t) => t.fileName).join(", ");
  const choice = await promptDirtyChoice(`Save unsaved changes in ${names} before ${actionLabel}?`);
  if (choice === "cancel") return false;
  if (choice === "save") {
    await Promise.all(dirty.map((t) => saveWorkflowTab(t)));
  }
  return true;
}

async function closeTab(key: string) {
  const idx = openTabs.findIndex((t) => t.key === key);
  if (idx < 0) return;
  const target = openTabs[idx];
  const ok = await ensureDirtyTabsHandled([target], `closing ${target.fileName}`);
  if (!ok) return;

  const refreshedIdx = openTabs.findIndex((t) => t.key === key);
  if (refreshedIdx < 0) return;
  openTabs.splice(refreshedIdx, 1);
  monacoHost.detachDocument(key);
  secondaryMonacoHost.detachDocument(key);
  disposeSharedModel(key);
  if (activeTabKey === key) {
    activeTabKey = openTabs[Math.max(0, refreshedIdx - 1)]?.key || "";
  }
  if (secondaryTabKey === key) {
    secondaryTabKey = openTabs.find((t) => t.key !== activeTabKey)?.key || openTabs[0]?.key || "";
    if (!secondaryTabKey) {
      splitMode = false;
      applyPanelVisibility();
    }
  }
  renderEditorArea();
}

function updateWorkflowOfferBanner(analysis: ProjectAnalysis | null) {
  if (!analysis || dismissedOfferRoot === analysis.rootPath) {
    offerBannerEl.hidden = true;
    return;
  }

  const names = new Set(analysis.workflows.map((w) => w.fileName.toLowerCase()));
  const hasCI = names.has("ci.yml") || names.has("ci.yaml");
  const hasRelease = names.has("release.yml") || names.has("release.yaml");

  if (hasCI && hasRelease) {
    offerBannerEl.hidden = true;
    return;
  }

  offerBannerEl.hidden = false;
  if (!hasCI && !hasRelease) {
    offerTitleEl.textContent = "No ci.yml or release.yml found";
    offerDescEl.textContent = "Create starter workflows in .github/workflows/ for this project?";
    btnOfferBoth.hidden = false;
    btnOfferCI.hidden = false;
    btnOfferRelease.hidden = false;
  } else if (!hasCI) {
    offerTitleEl.textContent = "Missing ci.yml";
    offerDescEl.textContent = "release.yml exists, but .github/workflows/ci.yml is not created yet.";
    btnOfferBoth.hidden = true;
    btnOfferCI.hidden = false;
    btnOfferRelease.hidden = true;
  } else {
    offerTitleEl.textContent = "Missing release.yml";
    offerDescEl.textContent = "ci.yml exists, but .github/workflows/release.yml is not created yet.";
    btnOfferBoth.hidden = true;
    btnOfferCI.hidden = true;
    btnOfferRelease.hidden = false;
  }
}

async function applyProjectAnalysis(analysis: ProjectAnalysis, autoOpenPrimary = true) {
  if (currentProject?.rootPath !== analysis.rootPath) {
    dismissedOfferRoot = "";
  }
  currentProject = analysis;
  renderProjectAnalysis(analysis);
  renderWorkflowsList(analysis);
  renderProjectTree(analysis.tree, projectTreeEl);
  updateWorkflowOfferBanner(analysis);
  try {
    renderRecentProjects(await ProjectService.GetRecentProjects());
  } catch {
    // Ignore recent-project refresh failures.
  }

  if (autoOpenPrimary) {
    await resetAndOpenProjectTabs(analysis);
  }
  terminalCwdEl.textContent = analysis.rootPath;
  renderGhAuthBanner(analysis);
  void refreshGitStatusAndRuns(false);
  setStatus(`Opened ${analysis.name} (${analysis.workflows.length} workflow(s))`, "ok");
}

function populateGhAccountSelect(accounts: string[], activeAccount: string) {
  ghAccountSelectEl.innerHTML = "";
  for (const acc of accounts) {
    const opt = document.createElement("option");
    opt.value = acc;
    opt.textContent = `@${acc}`;
    ghAccountSelectEl.appendChild(opt);
  }
  if (activeAccount && accounts.includes(activeAccount)) {
    ghAccountSelectEl.value = activeAccount;
  } else if (accounts.length > 0) {
    ghAccountSelectEl.value = accounts[0];
  }
}

function renderGhAuthBanner(analysis: ProjectAnalysis | null) {
  if (!analysis) {
    ghAuthBannerEl.className = "gh-auth-banner is-unknown";
    ghAuthBadgeEl.className = "badge badge-muted";
    ghAuthBadgeEl.textContent = "—";
    ghAuthDetailEl.textContent = t("runs.ghUnknown");
    btnGhManage.hidden = true;
    ghSwitchRowEl.hidden = true;
    ghManagePanelEl.hidden = true;
    btnGhManage.setAttribute("aria-expanded", "false");
    return;
  }

  const gh = analysis.gh;
  const accounts = gh.accounts || [];
  populateGhAccountSelect(accounts, gh.account);
  btnGhManage.hidden = !gh.installed;

  if (!gh.installed) {
    ghAuthBannerEl.className = "gh-auth-banner is-warn";
    ghAuthBadgeEl.className = "badge badge-warn";
    ghAuthBadgeEl.textContent = t("runs.ghNotInstalledBadge");
    ghAuthDetailEl.textContent = t("runs.ghNotInstalledHint");
    ghSwitchRowEl.hidden = true;
    ghManagePanelEl.hidden = true;
    btnGhManage.setAttribute("aria-expanded", "false");
    return;
  }

  ghSwitchRowEl.hidden = accounts.length < 2;
  if (!gh.authenticated) {
    ghAuthBannerEl.className = "gh-auth-banner is-warn";
    ghAuthBadgeEl.className = "badge badge-warn";
    ghAuthBadgeEl.textContent = t("runs.ghNotLoggedBadge");
    ghAuthDetailEl.textContent = gh.summary || t("runs.ghNotLoggedHint");
    ghManagePanelEl.hidden = false;
    btnGhManage.setAttribute("aria-expanded", "true");
    return;
  }

  const account = gh.account || "authenticated";
  const version = gh.version ? gh.version.split(" ")[0] : "gh";
  ghAuthBannerEl.className = "gh-auth-banner is-ok";
  ghAuthBadgeEl.className = "badge badge-ok";
  ghAuthBadgeEl.textContent = `@${account}`;
  ghAuthDetailEl.textContent = t("runs.ghLoggedHint", { account, version });
}

async function reloadGHStatus(refreshWorkflowRuns = false) {
  const root = currentProject?.rootPath || "";
  try {
    const gh = await GitActionsService.GetGHStatus(root);
    if (currentProject) {
      currentProject.gh = gh;
      renderProjectAnalysis(currentProject);
    }
    renderGhAuthBanner(currentProject);
    if (refreshWorkflowRuns && currentProject) {
      void refreshRuns();
    }
  } catch (err) {
    setStatus(`gh status refresh failed: ${String(err)}`, "error");
  }
}

async function handleSwitchGHAccount() {
  const target = ghAccountSelectEl.value.trim();
  if (!target) return;
  const root = currentProject?.rootPath || "";
  setStatus(`Switching gh account to @${target}...`);
  try {
    const res = await GitActionsService.SwitchGHAccount(root, target);
    if (res) {
      showGitOutput(res.command, res.output, res.success);
      setStatus(res.success ? `Active gh account: @${target}` : `Failed to switch gh account`, res.success ? "ok" : "error");
    }
    await reloadGHStatus(true);
  } catch (err) {
    setStatus(`Switch failed: ${String(err)}`, "error");
  }
}

async function handlePatLogin() {
  const token = ghPatInputEl.value.trim();
  if (!token) {
    setStatus("Enter a GitHub personal access token first.", "error");
    return;
  }
  ghPatInputEl.value = "";
  const root = currentProject?.rootPath || "";
  setStatus("Signing in with gh auth login --with-token...");
  try {
    const res = await GitActionsService.LoginGHWithToken(root, token);
    if (res) {
      showGitOutput(res.command, res.output, res.success);
      if (res.success) {
        ghManagePanelEl.hidden = true;
        btnGhManage.setAttribute("aria-expanded", "false");
        setStatus("Signed in to GitHub CLI.", "ok");
      } else {
        setStatus("gh token login failed.", "error");
      }
    }
    await reloadGHStatus(true);
  } catch (err) {
    setStatus(`gh login error: ${String(err)}`, "error");
  }
}

async function resetAndOpenProjectTabs(analysis: ProjectAnalysis) {
  expandedRunDetail = null;
  loadingRunDetailId = null;
  activeDiagnosis = null;
  loadingDiagnoseId = null;
  for (const tab of openTabs) {
    monacoHost.detachDocument(tab.key);
    secondaryMonacoHost.detachDocument(tab.key);
    disposeSharedModel(tab.key);
  }
  openTabs.length = 0;
  activeTabKey = "";
  secondaryTabKey = "";
  if (analysis.workflows.length === 0) {
    splitMode = false;
    applyPanelVisibility();
    renderEditorArea();
    return;
  }
  await openWorkflowFile(analysis.workflows[0].fileName);
  if (splitMode && analysis.workflows.length > 1) {
    const second = await ensureWorkflowTab(analysis.workflows[1].fileName);
    if (second) {
      secondaryTabKey = second.key;
      renderEditorArea();
    }
  }
}

async function ensureWorkflowTab(fileName: string): Promise<OpenTab | null> {
  if (!currentProject) return null;
  const key = `wf:${fileName}`;
  const existing = getTabByKey(key);
  if (existing) {
    return existing;
  }

  try {
    const doc: WorkflowDocument | null = await WorkflowService.LoadWorkflow(currentProject.rootPath, fileName);
    if (!doc) return null;
    const tab: OpenTab = {
      key,
      title: doc.fileName,
      relativePath: doc.relativePath,
      isWorkflow: true,
      fileName: doc.fileName,
      content: doc.content,
      savedContent: doc.content,
      readOnly: false,
      parsed: doc.parsed,
    };
    openTabs.push(tab);
    return tab;
  } catch (err) {
    setStatus(`Failed to load ${fileName}: ${String(err)}`, "error");
    return null;
  }
}

async function openWorkflowFile(fileName: string) {
  const tab = await ensureWorkflowTab(fileName);
  if (tab) {
    activateTab(tab.key);
  }
}

async function openContextFile(relPath: string, title: string) {
  if (!currentProject) return;
  const key = `file:${relPath}`;
  const existing = openTabs.some((t) => t.key === key);
  if (existing) {
    activateTab(key);
    return;
  }

  try {
    const preview = await ProjectService.ReadProjectFile(currentProject.rootPath, relPath);
    if (!preview) return;
    openTabs.push({
      key,
      title,
      relativePath: preview.relativePath,
      isWorkflow: false,
      fileName: title,
      content: preview.content,
      savedContent: preview.content,
      readOnly: true,
    });
    activateTab(key);
    if (preview.truncated) {
      setStatus(`Preview truncated at 64 KB for ${title}`, "normal");
    }
  } catch (err) {
    setStatus(`Cannot preview ${title}: ${String(err)}`, "error");
  }
}

async function saveWorkflowTab(tab: OpenTab) {
  if (!currentProject || !tab.isWorkflow || tab.readOnly) return;

  try {
    const saved = await WorkflowService.SaveWorkflow(currentProject.rootPath, tab.fileName, tab.content);
    if (!saved) return;
    tab.savedContent = saved.content;
    tab.parsed = saved.parsed;
    const refreshed = await ProjectService.OpenProject(currentProject.rootPath);
    if (refreshed) {
      currentProject = refreshed;
      renderProjectAnalysis(refreshed);
      renderWorkflowsList(refreshed);
    }
    renderEditorArea();
    setStatus(`Saved ${tab.relativePath}`, "ok");
  } catch (err) {
    setStatus(`Save failed: ${String(err)}`, "error");
  }
}

async function saveFocusedOrDirtyWorkflow() {
  const focused = getFocusedTab();
  if (focused && isTabDirty(focused)) {
    await saveWorkflowTab(focused);
    return;
  }
  const primary = getActiveTab();
  if (primary && isTabDirty(primary)) {
    await saveWorkflowTab(primary);
    return;
  }
  const secondary = splitMode ? getSecondaryTab() : undefined;
  if (secondary && isTabDirty(secondary)) {
    await saveWorkflowTab(secondary);
  }
}

async function toggleSplitView() {
  if (splitMode) {
    splitMode = false;
    focusedPane = "primary";
    applyPanelVisibility();
    renderEditorArea();
    return;
  }

  let candidate = openTabs.find((t) => t.key !== activeTabKey)?.key || "";
  if (!candidate && currentProject) {
    const otherWf = currentProject.workflows.find((w) => `wf:${w.fileName}` !== activeTabKey);
    if (otherWf) {
      const loaded = await ensureWorkflowTab(otherWf.fileName);
      if (loaded) candidate = loaded.key;
    }
  }
  if (!candidate) {
    candidate = activeTabKey;
  }
  if (!candidate) {
    setStatus("Open or create a workflow first", "error");
    return;
  }

  secondaryTabKey = candidate;
  splitMode = true;
  applyPanelVisibility();
  renderEditorArea();
}

async function createWorkflow(fileName: string) {
  if (!currentProject) {
    setStatus("Open a project folder first", "error");
    return;
  }
  try {
    const stackNames = (currentProject.stacks || []).map((s) => s.name);
    const doc = await WorkflowService.CreateWorkflowForStacks(currentProject.rootPath, fileName, stackNames);
    if (!doc) return;
    const refreshed = await ProjectService.OpenProject(currentProject.rootPath);
    if (refreshed) {
      currentProject = refreshed;
      renderProjectAnalysis(refreshed);
      renderWorkflowsList(refreshed);
      renderProjectTree(refreshed.tree, projectTreeEl);
      updateWorkflowOfferBanner(refreshed);
    }
    const key = `wf:${doc.fileName}`;
    const existing = openTabs.some((t) => t.key === key);
    if (!existing) {
      openTabs.push({
        key,
        title: doc.fileName,
        relativePath: doc.relativePath,
        isWorkflow: true,
        fileName: doc.fileName,
        content: doc.content,
        savedContent: doc.content,
        readOnly: false,
        parsed: doc.parsed,
      });
    }
    activateTab(key);
    setStatus(`Created ${doc.relativePath}`, "ok");
  } catch (err) {
    setStatus(`Create failed: ${String(err)}`, "error");
  }
}

async function createBothWorkflows() {
  if (!currentProject) {
    setStatus("Open a project folder first", "error");
    return;
  }
  const targets = ["ci.yml", "release.yml"];
  const existingSet = new Set(currentProject.workflows.map((w) => w.fileName.toLowerCase()));
  const toCreate = targets.filter((f) => !existingSet.has(f));
  const alreadyExisting = targets.filter((f) => existingSet.has(f));

  const stackNames = (currentProject.stacks || []).map((s) => s.name);
  const rootPath = currentProject.rootPath;

  try {
    const [createdDocs, loadedTabs] = await Promise.all([
      Promise.all(
        toCreate.map((fileName) => WorkflowService.CreateWorkflowForStacks(rootPath, fileName, stackNames))
      ),
      Promise.all(alreadyExisting.map((fileName) => ensureWorkflowTab(fileName))),
    ]);

    const createdNames: string[] = [];
    for (const doc of createdDocs) {
      if (!doc) continue;
      const key = `wf:${doc.fileName}`;
      if (!openTabs.some((t) => t.key === key)) {
        openTabs.push({
          key,
          title: doc.fileName,
          relativePath: doc.relativePath,
          isWorkflow: true,
          fileName: doc.fileName,
          content: doc.content,
          savedContent: doc.content,
          readOnly: false,
          parsed: doc.parsed,
        });
      }
      activateTab(key);
      createdNames.push(doc.fileName);
    }

    if (createdNames.length > 0) {
      const refreshed = await ProjectService.OpenProject(rootPath);
      if (refreshed) {
        currentProject = refreshed;
        renderProjectAnalysis(refreshed);
        renderWorkflowsList(refreshed);
        renderProjectTree(refreshed.tree, projectTreeEl);
        updateWorkflowOfferBanner(refreshed);
      }
      setStatus(`Created ${createdNames.join(" and ")}`, "ok");
    } else {
      const lastLoaded = loadedTabs.findLast((tab): tab is OpenTab => tab !== null);
      if (lastLoaded) {
        activateTab(lastLoaded.key);
      }
      setStatus("Both ci.yml and release.yml already exist", "normal");
    }
  } catch (err) {
    setStatus(`Create failed: ${String(err)}`, "error");
  }
}

function wireDocButtons(container: HTMLElement) {
  container.querySelectorAll<HTMLButtonElement>("[data-doc-url]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const url = btn.dataset.docUrl;
      if (url) {
        void Browser.OpenURL(url);
      }
    });
  });
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "error":
      return "badge-err";
    case "warning":
      return "badge-warn";
    case "ok":
      return "badge-ok";
    default:
      return "badge-muted";
  }
}

function renderCheckReport(report: CheckReport | null) {
  if (!report) {
    checkSummaryBadgeEl.textContent = "Not run";
    checkSummaryBadgeEl.className = "badge badge-muted";
    checkBodyEl.innerHTML = `<p class="empty-hint">Click <b>Check Current</b> or <b>Check All YML</b> to run <code>actionlint</code> + remote <code>action.yml</code> validation.</p>`;
    return;
  }

  if (report.errorCount > 0) {
    checkSummaryBadgeEl.textContent = `${report.errorCount} err · ${report.warningCount} warn`;
    checkSummaryBadgeEl.className = "badge badge-err";
  } else if (report.warningCount > 0) {
    checkSummaryBadgeEl.textContent = `0 err · ${report.warningCount} warn`;
    checkSummaryBadgeEl.className = "badge badge-warn";
  } else {
    checkSummaryBadgeEl.textContent = "Passed";
    checkSummaryBadgeEl.className = "badge badge-ok";
  }

  const usesHtml =
    report.usesResults.length > 0
      ? report.usesResults
          .map((u) => {
            const cls = statusBadgeClass(u.status);
            return `
            <div class="run-card">
              <div class="kv-row">
                <button type="button" class="uses-item" data-jump-line="${u.line}" style="padding:2px 4px;border:none;background:transparent;">
                  <span class="uses-top"><span>${escapeHtml(u.raw)}</span></span>
                </button>
                <span class="badge ${cls}">${escapeHtml(u.status)} · L${u.line}</span>
              </div>
              <span class="uses-sub">${escapeHtml(u.summary)}</span>
              ${u.docUrl ? `<button type="button" class="doc-link-btn" data-doc-url="${escapeHtml(u.docUrl)}">Action Docs ↗</button>` : ""}
            </div>`;
          })
          .join("")
      : `<p class="empty-hint">No <code>uses:</code> steps in this workflow.</p>`;

  const diagsHtml =
    report.diagnostics.length > 0
      ? report.diagnostics
          .map(
            (d, idx) => `
          <div class="diag-item sev-${escapeHtml(d.severity)}" data-jump-line="${d.line}">
            <div class="kv-row">
              <strong>${escapeHtml(d.source)} · ${escapeHtml(d.kind)}</strong>
              <span class="badge">L${d.line}:${d.column}</span>
            </div>
            <div>${escapeHtml(d.message)}</div>
            ${d.suggestion ? `<div class="uses-sub">Fix: ${escapeHtml(d.suggestion)}</div>` : ""}
            <div class="diag-actions">
              ${d.fix ? `<button type="button" class="doc-link-btn fix-btn" data-fix-idx="${idx}">Apply Fix: ${escapeHtml(d.fix.title)}</button>` : ""}
              ${d.docUrl ? `<button type="button" class="doc-link-btn" data-doc-url="${escapeHtml(d.docUrl)}">Docs ↗</button>` : ""}
            </div>
          </div>`
          )
          .join("")
      : `<p class="empty-hint" style="color:var(--ok);">No issues found by actionlint or uses-checker.</p>`;

  checkBodyEl.innerHTML = `
    <div class="inspector-card">
      <h3>${escapeHtml(report.fileName)} · Diagnostics (${report.diagnostics.length})</h3>
      ${diagsHtml}
    </div>
    <div class="inspector-card">
      <h3>uses: Verification (${report.usesResults.length})</h3>
      ${usesHtml}
    </div>
  `;

  checkBodyEl.querySelectorAll<HTMLElement>("[data-jump-line]").forEach((el) => {
    el.addEventListener("click", () => {
      const line = Number(el.dataset.jumpLine || "1");
      jumpToEditorLine(line);
    });
  });
  checkBodyEl.querySelectorAll<HTMLButtonElement>("[data-fix-idx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.fixIdx || "-1");
      const diag = report.diagnostics[idx];
      if (!diag?.fix) return;
      const targetKey = `wf:${report.fileName}`;
      if (applyQuickFixToKey(targetKey, diag.fix)) {
        jumpToEditorLine(diag.fix.line || diag.line);
        void runCurrentWorkflowCheck(true);
      } else {
        setStatus("Could not apply quick fix automatically", "error");
      }
    });
  });
  wireDocButtons(checkBodyEl);
}

async function runCurrentWorkflowCheck(fetchRemote = true) {
  const tab = getFocusedTab();
  if (!currentProject || !tab?.isWorkflow) {
    setStatus("Open a workflow YAML file first", "error");
    return;
  }
  try {
    setStatus(`Checking ${tab.fileName}${fetchRemote ? " (fetching action.yml)" : ""}...`);
    const report = await WorkflowService.CheckWorkflow(currentProject.rootPath, tab.fileName, tab.content, fetchRemote);
    tab.checkReport = report;
    monacoHost.setCheckDiagnostics(tab.key, report?.diagnostics || []);
    if (splitMode) {
      secondaryMonacoHost.setCheckDiagnostics(tab.key, report?.diagnostics || []);
    }
    switchRightTab("check");
    renderCheckReport(report);
    if (report?.passed) {
      setStatus(`Check passed for ${tab.fileName} (${report.warningCount} warning(s))`, "ok");
    } else {
      setStatus(`Check found ${report?.errorCount ?? 0} error(s) in ${tab.fileName}`, "error");
    }
  } catch (err) {
    setStatus(`Check failed: ${String(err)}`, "error");
  }
}

async function runAllWorkflowChecks(switchTab = true): Promise<boolean> {
  if (!currentProject) return false;
  try {
    setStatus("Checking all .github/workflows/*.yml files...");
    const reports = await WorkflowService.CheckAllWorkflows(currentProject.rootPath, true);
    let totalErrors = 0;
    let totalWarnings = 0;
    let firstFailed: CheckReport | null = null;
    for (const rep of reports) {
      if (!rep) continue;
      totalErrors += rep.errorCount;
      totalWarnings += rep.warningCount;
      const openTab = getTabByKey(`wf:${rep.fileName}`);
      if (openTab) {
        openTab.checkReport = rep;
        monacoHost.setCheckDiagnostics(openTab.key, rep.diagnostics || []);
        secondaryMonacoHost.setCheckDiagnostics(openTab.key, rep.diagnostics || []);
      }
      if (!rep.passed && !firstFailed) {
        firstFailed = rep;
      }
    }

    const displayRep = firstFailed || getFocusedTab()?.checkReport || reports[0] || null;
    if (switchTab) {
      switchRightTab("check");
    }
    renderCheckReport(displayRep);

    if (totalErrors > 0) {
      setStatus(`Pre-push check failed: ${totalErrors} error(s), ${totalWarnings} warning(s)`, "error");
      return false;
    }
    setStatus(`All ${reports.length} workflow(s) passed (${totalWarnings} warning(s))`, "ok");
    return true;
  } catch (err) {
    setStatus(`Check all failed: ${String(err)}`, "error");
    return false;
  }
}

function showGitOutput(cmd: string, output: string, ok: boolean) {
  gitOpOutputEl.hidden = false;
  gitOpOutputEl.textContent = `$ ${cmd}\n${output || (ok ? "OK" : "Failed")}`;
}

async function refreshGitStatusAndRuns(fetchRuns = true) {
  if (!currentProject) return;
  try {
    const st = await GitActionsService.GetGitWorkflowStatus(currentProject.rootPath);
    if (st?.isRepo) {
      gitBranchBadgeEl.textContent = st.branch || "HEAD";
      gitBranchBadgeEl.className = "badge badge-ok";
      const dirtyNote =
        st.workflowDirtyFiles.length > 0
          ? `${st.workflowDirtyFiles.length} workflow change(s): ${st.workflowDirtyFiles.join(", ")}`
          : "No uncommitted workflow changes.";
      gitOpsStatusEl.textContent = `${st.remote || "no remote"} · latest tag: ${st.latestTag || "none"} · ${dirtyNote}`;
      if (!tagNameInput.value && st.latestTag) {
        tagNameInput.placeholder = `next after ${st.latestTag} (e.g. v0.1.1)`;
      }
    } else {
      gitBranchBadgeEl.textContent = "No git";
      gitBranchBadgeEl.className = "badge badge-warn";
      gitOpsStatusEl.textContent = "Opened directory is not a git repository.";
    }
  } catch {
    // Ignore git status error.
  }

  if (fetchRuns) {
    await refreshRuns();
  }
}

async function refreshRuns() {
  if (!currentProject) return;
  try {
    const runs = await GitActionsService.ListRuns(currentProject.rootPath, 12);
    renderRuns(runs);
  } catch (err) {
    runsBodyEl.innerHTML = `<p class="empty-hint">${escapeHtml(String(err))}</p>`;
  }
}

function renderRunDetailBlock(runId: number): string {
  if (loadingRunDetailId === runId) {
    return `<div class="inspector-card loading-inline"><span class="loading-spinner" aria-hidden="true"></span><span>${escapeHtml(t("runs.loadingStepsInline"))}</span></div>`;
  }
  if (expandedRunDetail?.databaseId !== runId) {
    return "";
  }
  const jobsHtml = expandedRunDetail.jobs
    .map(
      (j) => `
    <div style="margin-block-start:4px;">
      <div class="kv-row">
        <strong>${escapeHtml(j.name)}</strong>
        <span class="badge">${escapeHtml(j.conclusion || j.status)}</span>
      </div>
      ${j.steps
        .map(
          (s) => `
        <div class="step-row">
          <span>${s.number}. ${escapeHtml(s.name)}</span>
          <span class="kv-label">${escapeHtml(s.conclusion || s.status)}</span>
        </div>`
        )
        .join("")}
    </div>`
    )
    .join("");
  return `<div class="inspector-card" style="margin-block-start:4px;">${jobsHtml || "<span class='empty-hint'>No job details</span>"}</div>`;
}

function renderRunDiagBlock(runId: number): string {
  if (loadingDiagnoseId === runId) {
    return `<div class="inspector-card loading-inline"><span class="loading-spinner" aria-hidden="true"></span><span>${escapeHtml(t("runs.loadingDiagnoseInline"))}</span></div>`;
  }
  if (activeDiagnosis?.runId !== runId) {
    return "";
  }
  const hintsHtml = activeDiagnosis.hints
    .map(
      (h) => `
    <div class="diag-item sev-error">
      <strong>${escapeHtml(h.title)}</strong>
      <div class="uses-sub">${escapeHtml(h.cause)}</div>
      <div>Fix: ${escapeHtml(h.suggestion)}</div>
      <button type="button" class="doc-link-btn" data-doc-url="${escapeHtml(h.docUrl)}">Documentation ↗</button>
    </div>`
    )
    .join("");
  return `
    <div class="inspector-card" style="margin-block-start:4px;">
      <h3>Failure Diagnosis</h3>
      <div class="uses-sub">${escapeHtml(activeDiagnosis.summary)}</div>
      ${hintsHtml}
      <pre class="log-pre">${escapeHtml(activeDiagnosis.failedLog || "No log output.")}</pre>
    </div>`;
}

function getRunConclusionClass(run: WorkflowRun): string {
  if (run.conclusion === "success") return "badge-ok";
  if (run.conclusion === "failure" || run.conclusion === "cancelled") return "badge-err";
  return "badge-warn";
}

function renderRuns(runs: WorkflowRun[]) {
  if (!runs || runs.length === 0) {
    runsBodyEl.innerHTML = `<p class="empty-hint">No GitHub Actions runs found (or repository is not on GitHub yet).</p>`;
    return;
  }

  runsBodyEl.innerHTML = runs
    .map((r) => {
      const stateLabel = r.conclusion || r.status || "unknown";
      const cls = getRunConclusionClass(r);
      const isExpanded = expandedRunDetail?.databaseId === r.databaseId;
      const isLoadingDetail = loadingRunDetailId === r.databaseId;
      const isLoadingDiag = loadingDiagnoseId === r.databaseId;
      const isFailed = r.conclusion === "failure";
      let stepsLabel = t("runs.steps");
      if (isLoadingDetail) {
        stepsLabel = t("runs.loadingBtn");
      } else if (isExpanded) {
        stepsLabel = t("runs.hideSteps");
      }

      return `
      <div class="run-card">
        <div class="kv-row">
          <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(r.workflowName || r.displayTitle)}</strong>
          <span class="badge ${cls}">${escapeHtml(stateLabel)}</span>
        </div>
        <div class="uses-sub">${escapeHtml(r.event)} · ${escapeHtml(r.headBranch)} · #${r.databaseId}</div>
        <div class="quick-create-row" style="margin:0;">
          <button type="button" class="btn btn-sm" data-run-detail="${r.databaseId}" ${isLoadingDetail ? "disabled" : ""}>${escapeHtml(stepsLabel)}</button>
          ${isFailed ? `<button type="button" class="btn btn-sm" data-run-diagnose="${r.databaseId}" ${isLoadingDiag ? "disabled" : ""}>${escapeHtml(isLoadingDiag ? t("runs.loadingBtn") : "Diagnose")}</button>` : ""}
          ${isFailed ? `<button type="button" class="btn btn-sm" data-run-rerun="${r.databaseId}">Rerun</button>` : ""}
          ${r.url ? `<button type="button" class="doc-link-btn" data-doc-url="${escapeHtml(r.url)}">GitHub ↗</button>` : ""}
        </div>
        ${renderRunDetailBlock(r.databaseId)}
        ${renderRunDiagBlock(r.databaseId)}
      </div>`;
    })
    .join("");

  bindRunCardActions(runs);
}

function bindRunCardActions(runs: WorkflowRun[]) {
  runsBodyEl.querySelectorAll<HTMLButtonElement>("[data-run-detail]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.runDetail);
      if (loadingRunDetailId === id) return;
      if (expandedRunDetail?.databaseId === id) {
        expandedRunDetail = null;
        renderRuns(runs);
        return;
      }
      void loadRunDetailForCard(runs, id);
    });
  });

  runsBodyEl.querySelectorAll<HTMLButtonElement>("[data-run-diagnose]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.runDiagnose);
      if (loadingDiagnoseId === id) return;
      void loadRunDiagnosisForCard(runs, id);
    });
  });

  runsBodyEl.querySelectorAll<HTMLButtonElement>("[data-run-rerun]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.runRerun);
      void (async () => {
        if (!currentProject) return;
        try {
          const msg = await GitActionsService.RerunFailed(currentProject.rootPath, id);
          setStatus(msg, "ok");
          await refreshRuns();
        } catch (err) {
          setStatus(`Rerun failed: ${String(err)}`, "error");
        }
      })();
    });
  });

  wireDocButtons(runsBodyEl);
}

async function loadRunDetailForCard(runs: WorkflowRun[], id: number) {
  if (!currentProject) return;
  loadingRunDetailId = id;
  expandedRunDetail = null;
  renderRuns(runs);
  setStatus(t("runs.loadingStepsStatus", { id }));
  try {
    expandedRunDetail = await GitActionsService.GetRunDetail(currentProject.rootPath, id);
    setStatus(`Loaded steps for run #${id}`, "ok");
  } catch (err) {
    setStatus(`Failed to load run #${id}: ${String(err)}`, "error");
  } finally {
    loadingRunDetailId = null;
    renderRuns(runs);
  }
}

async function loadRunDiagnosisForCard(runs: WorkflowRun[], id: number) {
  if (!currentProject) return;
  loadingDiagnoseId = id;
  activeDiagnosis = null;
  renderRuns(runs);
  setStatus(`Fetching failed log for run #${id}...`);
  try {
    activeDiagnosis = await GitActionsService.DiagnoseRunFailure(currentProject.rootPath, id);
    setStatus(`Diagnosed run #${id}`, "ok");
  } catch (err) {
    setStatus(`Diagnose failed: ${String(err)}`, "error");
  } finally {
    loadingDiagnoseId = null;
    renderRuns(runs);
  }
}

async function checkAndCommitWorkflows() {
  if (!currentProject) return;
  await saveFocusedOrDirtyWorkflow();
  const ok = await runAllWorkflowChecks(true);
  if (!ok) {
    return;
  }
  const msg = commitMsgInput.value.trim() || "ci: update GitHub Actions workflows";
  try {
    const res = await GitActionsService.CommitWorkflows(currentProject.rootPath, msg);
    if (res) {
      showGitOutput(res.command, res.output, res.success);
      setStatus(res.success ? "Workflows committed" : "Commit failed", res.success ? "ok" : "error");
      await refreshGitStatusAndRuns(false);
    }
  } catch (err) {
    showGitOutput("git commit", String(err), false);
    setStatus(`Commit failed: ${String(err)}`, "error");
  }
}

async function pushCurrentBranch() {
  if (!currentProject) return;
  try {
    setStatus("Pushing branch...");
    const res = await GitActionsService.PushBranch(currentProject.rootPath);
    if (res) {
      showGitOutput(res.command, res.output, res.success);
      setStatus(res.success ? "Pushed branch to remote" : "Push failed", res.success ? "ok" : "error");
      await refreshGitStatusAndRuns(true);
    }
  } catch (err) {
    showGitOutput("git push", String(err), false);
    setStatus(`Push failed: ${String(err)}`, "error");
  }
}

async function pushReleaseTag() {
  if (!currentProject) return;
  const tag = tagNameInput.value.trim();
  if (!tag) {
    setStatus("Enter a release tag (e.g. v0.1.0)", "error");
    tagNameInput.focus();
    return;
  }
  await saveFocusedOrDirtyWorkflow();
  const ok = await runAllWorkflowChecks(true);
  if (!ok) {
    return;
  }
  try {
    setStatus(`Tagging and pushing ${tag}...`);
    const res = await GitActionsService.CreateAndPushTag(currentProject.rootPath, tag, `Release ${tag}`);
    if (res) {
      showGitOutput(res.command, res.output, res.success);
      setStatus(res.success ? `Pushed tag ${tag}` : "Tag push failed", res.success ? "ok" : "error");
      await refreshGitStatusAndRuns(true);
    }
  } catch (err) {
    showGitOutput(`git tag ${tag}`, String(err), false);
    setStatus(`Tag push failed: ${String(err)}`, "error");
  }
}

function toggleWatchRuns() {
  watchingRuns = !watchingRuns;
  btnWatchRuns.setAttribute("aria-pressed", watchingRuns ? "true" : "false");
  if (watchTimer) {
    clearInterval(watchTimer);
    watchTimer = null;
  }
  if (watchingRuns) {
    void refreshRuns();
    watchTimer = setInterval(() => {
      if (currentProject) void refreshRuns();
    }, 5000);
  }
}

// Toolbar keyboard roving-tabindex fallback when native focusgroup is unsupported.
function initToolbarKeyboardNavigation() {
  if ("focusGroup" in HTMLElement.prototype) return;
  const bar = document.querySelector<HTMLElement>('[role="toolbar"]');
  if (!bar) return;
  const items = Array.from(bar.querySelectorAll<HTMLElement>("button, input"));
  items.forEach((el, i) => {
    el.tabIndex = i === 0 ? 0 : -1;
  });
  bar.addEventListener("focusin", ({ target }) => {
    const node = target as HTMLElement;
    if (items.includes(node)) {
      items.forEach((el) => {
        el.tabIndex = el === node ? 0 : -1;
      });
    }
  });
  bar.addEventListener("keydown", (e) => {
    const active = document.activeElement as HTMLElement;
    const idx = items.indexOf(active);
    if (idx < 0) return;
    // Let text input handle Left/Right arrows normally.
    if (active.tagName === "INPUT" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      return;
    }
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % items.length;
    if (e.key === "ArrowLeft") next = (idx - 1 + items.length) % items.length;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = items.length - 1;
    if (next >= 0) {
      e.preventDefault();
      items[next].focus();
    }
  });
}

// Event bindings
btnPickFolder.addEventListener("click", async () => {
  if (!(await ensureDirtyTabsHandled(openTabs, "opening another project"))) return;
  try {
    setStatus("Selecting folder...");
    const analysis = await ProjectService.PickProjectDirectory();
    if (analysis) {
      await applyProjectAnalysis(analysis, true);
    } else {
      setStatus("Folder selection cancelled");
    }
  } catch (err) {
    setStatus(`Open folder failed: ${String(err)}`, "error");
  }
});

openPathForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const target = pathInput.value.trim();
  if (!target) return;
  if (!(await ensureDirtyTabsHandled(openTabs, "opening another project"))) return;
  try {
    setStatus("Analyzing project...");
    const analysis = await ProjectService.OpenProject(target);
    if (analysis) {
      await applyProjectAnalysis(analysis, true);
    }
  } catch (err) {
    setStatus(`Cannot open path: ${String(err)}`, "error");
  }
});

window.addEventListener("beforeunload", (e) => {
  if (openTabs.some(isTabDirty)) {
    e.preventDefault();
  }
});

btnRefresh.addEventListener("click", async () => {
  if (!currentProject) return;
  dismissedOfferRoot = "";
  try {
    const analysis = await ProjectService.OpenProject(currentProject.rootPath);
    if (analysis) {
      await applyProjectAnalysis(analysis, false);
    }
  } catch (err) {
    setStatus(`Refresh failed: ${String(err)}`, "error");
  }
});

btnOfferBoth.addEventListener("click", () => void createBothWorkflows());
btnOfferCI.addEventListener("click", () => void createWorkflow("ci.yml"));
btnOfferRelease.addEventListener("click", () => void createWorkflow("release.yml"));
btnOfferDismiss.addEventListener("click", () => {
  if (currentProject) {
    dismissedOfferRoot = currentProject.rootPath;
  }
  offerBannerEl.hidden = true;
});

btnSave.addEventListener("click", () => {
  if (btnSave.getAttribute("aria-disabled") === "true") return;
  void saveFocusedOrDirtyWorkflow();
});

btnCheckUses.addEventListener("click", () => void runCurrentWorkflowCheck(true));
btnRunCheck.addEventListener("click", () => void runCurrentWorkflowCheck(true));
btnCheckAll.addEventListener("click", () => void runAllWorkflowChecks(true));

rtabInspector.addEventListener("click", () => switchRightTab("inspector"));
rtabCheck.addEventListener("click", () => switchRightTab("check"));
rtabRuns.addEventListener("click", () => {
  switchRightTab("runs");
  void refreshGitStatusAndRuns(true);
});

btnCheckCommit.addEventListener("click", () => void checkAndCommitWorkflows());
btnGitPush.addEventListener("click", () => void pushCurrentBranch());
btnPushTag.addEventListener("click", () => void pushReleaseTag());
btnRefreshRuns.addEventListener("click", () => void refreshGitStatusAndRuns(true));
btnWatchRuns.addEventListener("click", () => toggleWatchRuns());

const terminalHistory: string[] = [];
let terminalHistoryIdx = -1;

function appendTerminalLine(text: string) {
  if (terminalOutputEl.textContent) {
    terminalOutputEl.textContent += `\n${text}`;
  } else {
    terminalOutputEl.textContent = text;
  }
  terminalOutputEl.scrollTop = terminalOutputEl.scrollHeight;
}

function openTerminalPanel() {
  if (!showTerminal) {
    showTerminal = true;
    applyPanelVisibility();
  }
}

async function runTerminalCommand(rawCommand: string) {
  const command = rawCommand.trim();
  if (!command) return;
  openTerminalPanel();
  if (!currentProject) {
    appendTerminalLine(`! ${t("terminal.openFirst")}`);
    setStatus(t("terminal.openFirst"), "error");
    return;
  }
  terminalHistory.push(command);
  terminalHistoryIdx = terminalHistory.length;
  appendTerminalLine(`$ ${command}`);
  setStatus(`Running: ${command}`);
  try {
    const res = await GitActionsService.RunProjectCommand(currentProject.rootPath, command);
    if (res?.output) {
      appendTerminalLine(res.output);
    }
    if (res?.success) {
      appendTerminalLine("[ok]");
      setStatus(`Done: ${command}`, "ok");
      void refreshGitStatusAndRuns(false);
    } else {
      appendTerminalLine("[exit != 0]");
      setStatus(`Command failed: ${command}`, "error");
    }
  } catch (err) {
    appendTerminalLine(`Error: ${String(err)}`);
    setStatus(`Command error: ${String(err)}`, "error");
  }
}

async function pushAllTagsFromTerminal() {
  openTerminalPanel();
  if (!currentProject) {
    appendTerminalLine(`! ${t("terminal.openFirst")}`);
    setStatus(t("terminal.openFirst"), "error");
    return;
  }
  appendTerminalLine("$ git push --tags");
  setStatus("Running git push --tags...");
  try {
    const res = await GitActionsService.PushTags(currentProject.rootPath);
    if (res?.output) {
      appendTerminalLine(res.output);
    }
    if (res?.success) {
      appendTerminalLine("[ok]");
      setStatus("Tags pushed", "ok");
      void refreshGitStatusAndRuns(true);
    } else {
      setStatus("git push --tags failed", "error");
    }
  } catch (err) {
    appendTerminalLine(`Error: ${String(err)}`);
    setStatus(`git push --tags failed: ${String(err)}`, "error");
  }
}

function setActiveTerminalQuickButton(activeBtn: HTMLButtonElement | null) {
  bottomTerminalEl.querySelectorAll<HTMLButtonElement>("[data-term-quick]").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn === activeBtn ? "true" : "false");
  });
}

function initTerminalUI() {
  terminalOutputEl.textContent = t("terminal.welcome");

  const toggleTerm = () => {
    showTerminal = !showTerminal;
    applyPanelVisibility();
    if (showTerminal) {
      terminalInputEl.focus();
    }
  };

  btnToggleTerminal.addEventListener("click", toggleTerm);
  btnBottomTerminal.addEventListener("click", toggleTerm);
  btnTermClose.addEventListener("click", () => {
    showTerminal = false;
    applyPanelVisibility();
  });
  btnTermClear.addEventListener("click", () => {
    terminalOutputEl.textContent = "";
    setActiveTerminalQuickButton(null);
  });

  btnTermPushTags.addEventListener("click", () => {
    setActiveTerminalQuickButton(btnTermPushTags);
    void pushAllTagsFromTerminal();
  });
  btnBottomPushTags.addEventListener("click", () => {
    setActiveTerminalQuickButton(btnTermPushTags);
    void pushAllTagsFromTerminal();
  });

  bottomTerminalEl.querySelectorAll<HTMLButtonElement>("[data-term-cmd]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setActiveTerminalQuickButton(btn);
      const cmd = btn.dataset.termCmd;
      if (cmd) {
        void runTerminalCommand(cmd);
      }
    });
  });

  terminalFormEl.addEventListener("submit", (e) => {
    e.preventDefault();
    setActiveTerminalQuickButton(null);
    const cmd = terminalInputEl.value;
    terminalInputEl.value = "";
    void runTerminalCommand(cmd);
  });

  terminalInputEl.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp" && terminalHistory.length > 0) {
      e.preventDefault();
      terminalHistoryIdx = Math.max(0, terminalHistoryIdx - 1);
      terminalInputEl.value = terminalHistory[terminalHistoryIdx] || "";
    } else if (e.key === "ArrowDown" && terminalHistory.length > 0) {
      e.preventDefault();
      terminalHistoryIdx = Math.min(terminalHistory.length, terminalHistoryIdx + 1);
      terminalInputEl.value = terminalHistory[terminalHistoryIdx] || "";
    }
  });
}

btnToggleLeft.addEventListener("click", () => {
  hideLeft = !hideLeft;
  applyPanelVisibility();
});

btnToggleRight.addEventListener("click", () => {
  hideRight = !hideRight;
  applyPanelVisibility();
});

btnToggleSplit.addEventListener("click", () => void toggleSplitView());
btnGhManage.addEventListener("click", () => {
  const nextHidden = !ghManagePanelEl.hidden;
  ghManagePanelEl.hidden = nextHidden;
  btnGhManage.setAttribute("aria-expanded", String(!nextHidden));
});
btnGhSwitch.addEventListener("click", () => void handleSwitchGHAccount());
btnGhPatLogin.addEventListener("click", () => void handlePatLogin());
btnGhRefreshAuth.addEventListener("click", () => void reloadGHStatus(true));
btnGhCopyLogin.addEventListener("click", () => {
  void navigator.clipboard?.writeText("gh auth login -p https -w").then(
    () => setStatus("Copied: gh auth login -p https -w", "ok"),
    () => setStatus("Run in terminal: gh auth login -p https -w", "ok")
  );
});
btnGhAuthTerm.addEventListener("click", () => void runTerminalCommand("gh auth status"));

btnCloseSplit.addEventListener("click", () => {
  splitMode = false;
  focusedPane = "primary";
  applyPanelVisibility();
  renderEditorArea();
});

secondaryFileSelectEl.addEventListener("change", async () => {
  const val = secondaryFileSelectEl.value;
  if (!val) return;
  if (val.startsWith("wf:") && !getTabByKey(val)) {
    const loaded = await ensureWorkflowTab(val.slice(3));
    if (!loaded) return;
  }
  secondaryTabKey = val;
  focusedPane = "secondary";
  renderEditorArea();
});

btnCreateCI.addEventListener("click", () => void createWorkflow("ci.yml"));
btnCreateRelease.addEventListener("click", () => void createWorkflow("release.yml"));
btnCreateBoth.addEventListener("click", () => void createBothWorkflows());
btnEmptyBoth.addEventListener("click", () => void createBothWorkflows());
btnEmptyCI.addEventListener("click", () => void createWorkflow("ci.yml"));
btnEmptyRelease.addEventListener("click", () => void createWorkflow("release.yml"));

btnCreateCustom.addEventListener("click", () => {
  newWorkflowNameInput.value = "";
  newWorkflowDialog.showModal();
  newWorkflowNameInput.focus();
});

btnCancelNewWorkflow.addEventListener("click", () => {
  newWorkflowDialog.close();
});

newWorkflowForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = newWorkflowNameInput.value.trim();
  if (!name) return;
  newWorkflowDialog.close();
  void createWorkflow(name);
});

window.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (btnSave.getAttribute("aria-disabled") !== "true") {
      void saveFocusedOrDirtyWorkflow();
    }
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
    e.preventDefault();
    hideLeft = !hideLeft;
    applyPanelVisibility();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j") {
    e.preventDefault();
    showTerminal = !showTerminal;
    applyPanelVisibility();
    if (showTerminal) {
      terminalInputEl.focus();
    }
  } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
    e.preventDefault();
    syncSettingsControls();
    settingsDialog.showModal();
  } else if (e.altKey && e.key.toLowerCase() === "i") {
    e.preventDefault();
    hideRight = !hideRight;
    applyPanelVisibility();
  }
});

const DEFAULT_LEFT_WIDTH = 300;
const DEFAULT_RIGHT_WIDTH = 320;
const MIN_PANEL_WIDTH = 200;
const MIN_CENTER_WIDTH = 220;

function applySidebarWidth(side: "left" | "right", requested: number): number {
  const otherEl = side === "left" ? rightInspectorEl : leftSidebarEl;
  const otherVisible = !otherEl.hidden && otherEl.offsetParent !== null;
  const otherWidth = otherVisible ? otherEl.getBoundingClientRect().width : 0;
  const total = workspaceEl.clientWidth || window.innerWidth;
  const maxAllowed = Math.max(MIN_PANEL_WIDTH, Math.min(620, total - otherWidth - MIN_CENTER_WIDTH));
  const clamped = Math.round(Math.max(MIN_PANEL_WIDTH, Math.min(maxAllowed, requested)));
  const cssVar = side === "left" ? "--left-panel-width" : "--right-panel-width";
  workspaceEl.style.setProperty(cssVar, `${clamped}px`);
  return clamped;
}

function wireSidebarResizer(handle: HTMLButtonElement, side: "left" | "right", defaultWidth: number) {
  const storageKey = side === "left" ? "bm.leftWidth" : "bm.rightWidth";
  const panelEl = side === "left" ? leftSidebarEl : rightInspectorEl;
  let dragging = false;
  let startX = 0;
  let startWidth = defaultWidth;
  let currentWidth = defaultWidth;

  const stopDrag = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove("is-resizing");
    document.body.classList.remove("is-resizing-panels");
    localStorage.setItem(storageKey, String(currentWidth));
    layoutEditors();
  };

  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || panelEl.hidden) return;
    e.preventDefault();
    dragging = true;
    startX = e.clientX;
    startWidth = panelEl.getBoundingClientRect().width || defaultWidth;
    currentWidth = startWidth;
    handle.classList.add("is-resizing");
    document.body.classList.add("is-resizing-panels");
    handle.setPointerCapture(e.pointerId);
  });

  handle.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const next = side === "left" ? startWidth + dx : startWidth - dx;
    currentWidth = applySidebarWidth(side, next);
    layoutEditors();
  });

  handle.addEventListener("pointerup", stopDrag);
  handle.addEventListener("pointercancel", stopDrag);

  handle.addEventListener("dblclick", () => {
    currentWidth = applySidebarWidth(side, defaultWidth);
    localStorage.setItem(storageKey, String(currentWidth));
    layoutEditors();
  });

  handle.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = (e.key === "ArrowRight" ? 1 : -1) * (side === "left" ? 16 : -16);
    const cur = panelEl.getBoundingClientRect().width || defaultWidth;
    currentWidth = applySidebarWidth(side, cur + step);
    localStorage.setItem(storageKey, String(currentWidth));
    layoutEditors();
  });
}

function initPanelResizers() {
  const savedLeft = Number(localStorage.getItem("bm.leftWidth"));
  const savedRight = Number(localStorage.getItem("bm.rightWidth"));
  if (Number.isFinite(savedLeft) && savedLeft >= MIN_PANEL_WIDTH) {
    applySidebarWidth("left", savedLeft);
  }
  if (Number.isFinite(savedRight) && savedRight >= MIN_PANEL_WIDTH) {
    applySidebarWidth("right", savedRight);
  }
  wireSidebarResizer(resizerLeftEl, "left", DEFAULT_LEFT_WIDTH);
  wireSidebarResizer(resizerRightEl, "right", DEFAULT_RIGHT_WIDTH);
  window.addEventListener("resize", () => layoutEditors());
}

setCurrentLanguage(appSettings.language);
initSettingsUI();
initTerminalUI();
initPanelResizers();
enhanceAllSelects();
applyStaticTranslations();
applyAllAppearance(false);
initToolbarKeyboardNavigation();
applyPanelVisibility();
switchRightTab(activeRightTab, false);
try {
  const state = await ProjectService.GetInitialState();
  if (state) {
    renderRecentProjects(state.recentProjects || []);
    if (state.project) {
      await applyProjectAnalysis(state.project, true);
    } else if (state.initialError) {
      setStatus(state.initialError, "error");
    }
  }
} catch (err) {
  setStatus(`Startup error: ${String(err)}`, "error");
}
