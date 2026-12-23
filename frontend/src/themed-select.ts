/**
 * Replaces native OS <select> popups (which ignore CSS colors under GTK3/WebKit2GTK)
 * with a theme-aware accessible listbox menu while keeping the underlying <select>
 * as the single source of truth for `.value`, `.options`, and `change` events.
 */

interface SelectController {
  sync: () => void;
  close: () => void;
}

const controllers = new WeakMap<HTMLSelectElement, SelectController>();
let openCloseFn: (() => void) | null = null;

function positionMenu(trigger: HTMLButtonElement, menu: HTMLDivElement) {
  const rect = trigger.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom - 10;
  const spaceAbove = rect.top - 10;
  const openBelow = spaceBelow >= 150 || spaceBelow >= spaceAbove;

  menu.style.left = `${Math.round(rect.left)}px`;
  menu.style.width = `${Math.max(120, Math.round(rect.width))}px`;
  if (openBelow) {
    menu.style.top = `${Math.round(rect.bottom + 4)}px`;
    menu.style.bottom = "auto";
    menu.style.maxBlockSize = `${Math.max(96, Math.min(240, spaceBelow))}px`;
  } else {
    menu.style.top = "auto";
    menu.style.bottom = `${Math.round(window.innerHeight - rect.top + 4)}px`;
    menu.style.maxBlockSize = `${Math.max(96, Math.min(240, spaceAbove))}px`;
  }
}

function buildOptionItems(
  selectEl: HTMLSelectElement,
  menu: HTMLDivElement,
  onPick: (value: string) => void
) {
  menu.innerHTML = "";
  for (const opt of Array.from(selectEl.options)) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "themed-select-option";
    item.setAttribute("role", "option");
    item.dataset.value = opt.value;
    item.setAttribute("aria-selected", opt.value === selectEl.value ? "true" : "false");
    item.textContent = opt.textContent || opt.value;
    item.addEventListener("click", () => onPick(opt.value));
    menu.appendChild(item);
  }
}

function hookValueProperty(selectEl: HTMLSelectElement, onSync: () => void) {
  const protoDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  if (!protoDesc?.get || !protoDesc.set) return;
  const nativeGet = protoDesc.get;
  const nativeSet = protoDesc.set;
  Object.defineProperty(selectEl, "value", {
    configurable: true,
    get() {
      return nativeGet.call(this);
    },
    set(next: string) {
      nativeSet.call(this, next);
      onSync();
    },
  });
}

function handleMenuKeydown(
  e: KeyboardEvent,
  menu: HTMLDivElement,
  trigger: HTMLButtonElement,
  close: () => void
) {
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="option"]'));
  if (items.length === 0) return;
  const idx = items.indexOf(document.activeElement as HTMLButtonElement);
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    close();
    trigger.focus();
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    items[(idx + 1) % items.length]?.focus();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    items[(idx - 1 + items.length) % items.length]?.focus();
  }
}

function createSelectDOM(selectEl: HTMLSelectElement) {
  const wrap = document.createElement("div");
  wrap.className = "themed-select-wrap";
  selectEl.parentNode?.insertBefore(wrap, selectEl);
  wrap.appendChild(selectEl);

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = `themed-select-trigger ${selectEl.className}`.trim();
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  const labelText = selectEl.getAttribute("aria-label");
  if (labelText) {
    trigger.setAttribute("aria-label", labelText);
  }

  const labelSpan = document.createElement("span");
  labelSpan.className = "themed-select-label";
  const chevron = document.createElement("span");
  chevron.className = "themed-select-chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.textContent = "▾";
  trigger.append(labelSpan, chevron);

  const menu = document.createElement("div");
  menu.className = "themed-select-menu";
  menu.setAttribute("role", "listbox");
  menu.hidden = true;

  selectEl.classList.add("sr-only-select");
  selectEl.tabIndex = -1;
  selectEl.setAttribute("aria-hidden", "true");
  wrap.append(trigger, menu);

  return { wrap, trigger, labelSpan, menu };
}

export function enhanceSelect(selectEl: HTMLSelectElement) {
  if (controllers.has(selectEl)) return;

  const { wrap, trigger, labelSpan, menu } = createSelectDOM(selectEl);

  const close = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (openCloseFn === close) {
      openCloseFn = null;
    }
  };

  const sync = () => {
    const selectedOpt = selectEl.selectedOptions[0] ?? selectEl.options[0];
    labelSpan.textContent = selectedOpt?.textContent || selectedOpt?.value || "";
    buildOptionItems(selectEl, menu, (val) => {
      if (selectEl.value !== val) {
        selectEl.value = val;
        selectEl.dispatchEvent(new Event("change", { bubbles: true }));
      }
      close();
      trigger.focus();
    });
  };

  const open = () => {
    if (openCloseFn && openCloseFn !== close) {
      openCloseFn();
    }
    sync();
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    positionMenu(trigger, menu);
    openCloseFn = close;
    const active = menu.querySelector<HTMLButtonElement>('[aria-selected="true"]')
      ?? menu.querySelector<HTMLButtonElement>("button");
    active?.focus();
    active?.scrollIntoView({ block: "nearest" });
  };

  trigger.addEventListener("click", () => (menu.hidden ? open() : close()));
  trigger.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      open();
    }
  });
  menu.addEventListener("keydown", (e) => handleMenuKeydown(e, menu, trigger, close));
  selectEl.addEventListener("focus", () => trigger.focus());

  const observer = new MutationObserver(() => sync());
  observer.observe(selectEl, { childList: true, subtree: true });
  hookValueProperty(selectEl, sync);

  document.addEventListener("pointerdown", (e) => {
    if (!menu.hidden && !wrap.contains(e.target as Node)) {
      close();
    }
  });
  window.addEventListener("resize", close);

  controllers.set(selectEl, { sync, close });
  sync();
}

export function enhanceAllSelects(root: ParentNode = document) {
  root.querySelectorAll<HTMLSelectElement>("select").forEach((el) => enhanceSelect(el));
}
