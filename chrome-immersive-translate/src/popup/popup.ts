import { sendMessage } from "../shared/messaging";
import { shortModelLabel } from "../shared/model-label";
import {
  DEFAULT_MODELS,
  PLATFORM_LABELS,
  PLATFORM_ORDER,
  type Platform,
  type Settings,
  type TabState,
  type TranslateResult,
} from "../shared/types";

const onlineToggle = document.getElementById("online-toggle") as HTMLInputElement;
const offlineToggle = document.getElementById("offline-toggle") as HTMLInputElement;
const platformSelect = document.getElementById("platform") as HTMLSelectElement;
const modelIdEl = document.getElementById("model-id") as HTMLElement;
const input = document.getElementById("input") as HTMLTextAreaElement;
const translateBtn = document.getElementById("translate-btn") as HTMLButtonElement;
const resultEl = document.getElementById("result") as HTMLElement;
const resultCache = document.getElementById("result-cache") as HTMLElement;
const fallbackNote = document.getElementById("fallback-note") as HTMLElement;
const errorEl = document.getElementById("error") as HTMLElement;
const openOptions = document.getElementById("open-options") as HTMLAnchorElement;

const INPUT_MIN = 56;
const INPUT_MAX = 220;

let settings: Settings | null = null;
let tabId: number | null = null;

async function main(): Promise<void> {
  openOptions.addEventListener("click", (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  const settingsResp = await sendMessage<Settings>({ type: "GET_SETTINGS" });
  if (settingsResp.ok && settingsResp.data) {
    settings = settingsResp.data;
  }

  fillPlatformSelect();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id ?? null;

  if (tabId != null) {
    const stateResp = await sendMessage<TabState>({
      type: "GET_TAB_STATE",
      payload: { tabId },
    });
    if (stateResp.ok && stateResp.data) {
      onlineToggle.checked = stateResp.data.onlineEnabled;
      offlineToggle.checked = stateResp.data.offlinePrefetchEnabled;
    }
  }

  updateModelLabel();
  platformSelect.addEventListener("change", () => {
    updateModelLabel();
    void persistLastPlatform();
  });

  onlineToggle.addEventListener("change", () => void setTabFlags());
  offlineToggle.addEventListener("change", () => void setTabFlags());
  translateBtn.addEventListener("click", () => void runTranslate());

  input.addEventListener("input", () => autosizeInput());
  input.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void runTranslate();
    }
  });
  autosizeInput();
  syncResultEmpty();
}

/** Platforms the user enabled in settings (and that can appear in routing). */
function enabledPlatforms(): Platform[] {
  if (!settings) return [...PLATFORM_ORDER];
  return PLATFORM_ORDER.filter((p) => settings!.platforms[p]?.enabled !== false);
}

function fillPlatformSelect(): void {
  const enabled = enabledPlatforms();
  platformSelect.innerHTML = "";

  if (!enabled.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "请先在设置中启用平台";
    platformSelect.appendChild(opt);
    platformSelect.disabled = true;
    translateBtn.disabled = true;
    modelIdEl.textContent = "—";
    return;
  }

  platformSelect.disabled = false;
  for (const p of enabled) {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = PLATFORM_LABELS[p];
    platformSelect.appendChild(opt);
  }

  const last = settings?.lastPlatform;
  if (last && enabled.includes(last)) {
    platformSelect.value = last;
  } else {
    platformSelect.value = enabled[0]!;
  }
}

async function persistLastPlatform(): Promise<void> {
  if (!settings) return;
  const p = platformSelect.value as Platform;
  if (!p || !PLATFORM_ORDER.includes(p)) return;
  settings.lastPlatform = p;
  await sendMessage({ type: "SAVE_SETTINGS", payload: settings });
}

function autosizeInput(): void {
  input.style.height = "auto";
  const next = Math.min(INPUT_MAX, Math.max(INPUT_MIN, input.scrollHeight));
  input.style.height = `${next}px`;
  input.style.overflowY = input.scrollHeight > INPUT_MAX ? "auto" : "hidden";
}

function syncResultEmpty(): void {
  const has =
    !!resultEl.querySelector(".result-text")?.textContent?.trim() ||
    !!resultEl.querySelector(".result-model-footnote");
  resultEl.classList.toggle("is-empty", !has);
}

function updateModelLabel(): void {
  const p = platformSelect.value as Platform;
  if (!p) {
    modelIdEl.textContent = "—";
    return;
  }
  const id = settings?.platforms[p]?.modelId ?? DEFAULT_MODELS[p];
  modelIdEl.textContent = id;
}

function renderResult(translation: string, modelId?: string): void {
  resultEl.replaceChildren();
  if (!translation && !modelId) {
    syncResultEmpty();
    return;
  }
  const text = document.createElement("span");
  text.className = "result-text";
  text.textContent = translation;
  resultEl.appendChild(text);
  if (modelId) {
    const mark = document.createElement("span");
    mark.className = "result-model-footnote";
    const platform = platformSelect.value as Platform;
    mark.textContent = shortModelLabel(modelId, platform);
    mark.title = `模型 ${modelId}`;
    resultEl.appendChild(mark);
  }
  syncResultEmpty();
}

async function setTabFlags(): Promise<void> {
  if (tabId == null) return;
  await sendMessage({
    type: "SET_TAB_STATE",
    payload: {
      tabId,
      onlineEnabled: onlineToggle.checked,
      offlinePrefetchEnabled: offlineToggle.checked,
    },
  });
}

async function runTranslate(): Promise<void> {
  const text = input.value.trim();
  errorEl.classList.add("hidden");
  fallbackNote.classList.add("hidden");
  resultCache.classList.add("hidden");
  if (!text) {
    errorEl.textContent = "请输入文本";
    errorEl.classList.remove("hidden");
    return;
  }

  const preferredPlatform = platformSelect.value as Platform;
  if (!preferredPlatform) {
    errorEl.textContent = "请先在设置中启用至少一个平台";
    errorEl.classList.remove("hidden");
    return;
  }

  translateBtn.disabled = true;
  translateBtn.textContent = "翻译中…";
  resultEl.replaceChildren();
  syncResultEmpty();

  try {
    await persistLastPlatform();
    const resp = await sendMessage<TranslateResult>({
      type: "TRANSLATE",
      payload: {
        text,
        mode: "manual",
        preferredPlatform,
      },
    });

    const data = resp.data;
    if (!resp.ok || !data?.ok) {
      errorEl.textContent = data?.error || resp.error || "翻译失败";
      errorEl.classList.remove("hidden");
      if (data?.fallbackNote) {
        fallbackNote.textContent = data.fallbackNote;
        fallbackNote.classList.remove("hidden");
      }
      if (data?.modelId) renderResult("", data.modelId);
      return;
    }

    renderResult(data.translation ?? "", data.modelId);
    if (data.fromCache) resultCache.classList.remove("hidden");
    if (data.fallbackNote) {
      fallbackNote.textContent = data.fallbackNote;
      fallbackNote.classList.remove("hidden");
    }
  } finally {
    translateBtn.disabled = false;
    translateBtn.textContent = "翻译";
  }
}

void main();
