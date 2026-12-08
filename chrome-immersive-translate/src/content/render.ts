import { shortModelLabel } from "../shared/model-label";

const ATTR_TRANS = "data-imt-translation";
const ATTR_SKELETON = "data-imt-skeleton";
const ATTR_MODEL = "data-imt-model";

/** Coalesce identical toasts: at most one visible per key within this window. */
const TOAST_COALESCE_MS = 8000;

interface ToastState {
  message: string;
  level: string;
  count: number;
  el: HTMLElement;
  timer: number;
  lastAt: number;
}

let activeToast: ToastState | null = null;

function fillTranslationNode(
  node: HTMLElement,
  translation: string,
  meta?: { modelId?: string; platform?: string; fromCache?: boolean }
): void {
  node.replaceChildren();
  node.className = "imt-translation";
  node.removeAttribute(ATTR_SKELETON);
  node.removeAttribute("aria-busy");
  node.setAttribute(ATTR_TRANS, "1");

  const text = document.createElement("span");
  text.className = "imt-translation-text";
  text.textContent = translation;
  node.appendChild(text);

  if (meta?.modelId) {
    node.setAttribute(ATTR_MODEL, meta.modelId);
    const mark = document.createElement("span");
    mark.className = "imt-model-footnote";
    mark.textContent = shortModelLabel(meta.modelId, meta.platform);
    mark.title = `模型 ${meta.modelId}${meta.fromCache ? "（缓存）" : ""}${
      meta.platform ? ` · ${meta.platform}` : ""
    }`;
    node.appendChild(mark);
  } else {
    node.removeAttribute(ATTR_MODEL);
  }
}

function fillSkeletonNode(node: HTMLElement, kind: "pending" | "miss"): void {
  node.replaceChildren();
  node.removeAttribute(ATTR_TRANS);
  node.removeAttribute(ATTR_MODEL);
  node.setAttribute(ATTR_SKELETON, kind);
  node.className =
    kind === "miss" ? "imt-translation imt-skeleton imt-skeleton--miss" : "imt-translation imt-skeleton";
  node.setAttribute("aria-busy", kind === "pending" ? "true" : "false");
  node.setAttribute("aria-hidden", "false");

  // Static gray bars only — no「占位」text, no shimmer on bars
  const widths = kind === "miss" ? ["72%", "48%"] : ["88%", "74%", "56%"];
  for (const w of widths) {
    const bar = document.createElement("span");
    bar.className = "imt-skeleton-bar";
    bar.style.width = w;
    bar.setAttribute("aria-hidden", "true");
    node.appendChild(bar);
  }

  // Small spinning circle is OK for pending (not for cache-miss)
  if (kind === "pending") {
    const spin = document.createElement("span");
    spin.className = "imt-skeleton-spinner";
    spin.setAttribute("aria-hidden", "true");
    node.appendChild(spin);
  }
}

function nextImtNode(el: HTMLElement): HTMLElement | null {
  const next = el.nextElementSibling as HTMLElement | null;
  if (!next) return null;
  if (next.hasAttribute(ATTR_TRANS) || next.hasAttribute(ATTR_SKELETON)) return next;
  // Legacy attribute from older builds
  if (next.hasAttribute("data-imt-placeholder")) return next;
  return null;
}

/**
 * 方案 C: static empty skeleton under the original while translation is pending.
 * No shimmer, no「占位」/placeholder text.
 */
export function insertSkeleton(el: HTMLElement, kind: "pending" | "miss" = "pending"): void {
  let node = nextImtNode(el);
  if (node?.hasAttribute(ATTR_TRANS) && !node.hasAttribute(ATTR_SKELETON)) {
    // Already have real translation — don't overwrite
    return;
  }
  if (node) {
    fillSkeletonNode(node, kind);
    return;
  }
  node = document.createElement("div");
  fillSkeletonNode(node, kind);
  el.insertAdjacentElement("afterend", node);
}

export function insertTranslation(
  el: HTMLElement,
  translation: string,
  meta?: { modelId?: string; platform?: string; fromCache?: boolean }
): void {
  let node = nextImtNode(el);
  if (node) {
    fillTranslationNode(node, translation, meta);
  } else {
    node = document.createElement("div");
    fillTranslationNode(node, translation, meta);
    el.insertAdjacentElement("afterend", node);
  }
}

/** Offline / cache miss: quiet static skeleton, still no label text. */
export function insertPlaceholder(el: HTMLElement, _message?: string): void {
  insertSkeleton(el, "miss");
}

export function removeTranslation(el: HTMLElement): void {
  const next = nextImtNode(el);
  if (next?.hasAttribute(ATTR_TRANS) && !next.hasAttribute(ATTR_SKELETON)) next.remove();
}

export function removePlaceholder(el: HTMLElement): void {
  removeSkeleton(el);
}

export function removeSkeleton(el: HTMLElement): void {
  const next = nextImtNode(el);
  if (
    next &&
    (next.hasAttribute(ATTR_SKELETON) ||
      next.hasAttribute("data-imt-placeholder") ||
      next.classList.contains("imt-skeleton"))
  ) {
    next.remove();
  }
}

export function teardownAll(): void {
  document
    .querySelectorAll(
      `[${ATTR_TRANS}],[${ATTR_SKELETON}],[data-imt-placeholder],.imt-skeleton`
    )
    .forEach((n) => n.remove());
  document.querySelectorAll("[data-imt-id]").forEach((n) => {
    if (n instanceof HTMLElement) delete n.dataset.imtId;
  });
  const toastHost = document.getElementById("imt-toast-host");
  toastHost?.remove();
  if (activeToast?.timer) window.clearTimeout(activeToast.timer);
  activeToast = null;
}

function toastKey(message: string, level: string): string {
  const norm = message
    .replace(/（已尝试备用平台）/g, "")
    .replace(/（×\d+）/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return `${level}::${norm}`;
}

function formatToastText(message: string, count: number): string {
  if (count <= 1) return message;
  return `${message}（×${count}）`;
}

export function showToast(
  message: string,
  level: "info" | "error" | "warn" = "info"
): void {
  let host = document.getElementById("imt-toast-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "imt-toast-host";
    host.className = "imt-toast-host";
    document.documentElement.appendChild(host);
  }

  const key = toastKey(message, level);
  const now = Date.now();

  if (
    activeToast &&
    toastKey(activeToast.message, activeToast.level) === key &&
    now - activeToast.lastAt < TOAST_COALESCE_MS
  ) {
    activeToast.count += 1;
    activeToast.lastAt = now;
    activeToast.el.textContent = formatToastText(activeToast.message, activeToast.count);
    window.clearTimeout(activeToast.timer);
    activeToast.timer = window.setTimeout(() => {
      activeToast?.el.remove();
      activeToast = null;
    }, 4500);
    return;
  }

  if (activeToast) {
    window.clearTimeout(activeToast.timer);
    activeToast.el.remove();
    activeToast = null;
  }

  const toast = document.createElement("div");
  toast.className = `imt-toast imt-toast--${level}`;
  toast.textContent = message;
  host.appendChild(toast);

  activeToast = {
    message,
    level,
    count: 1,
    el: toast,
    lastAt: now,
    timer: window.setTimeout(() => {
      toast.remove();
      if (activeToast?.el === toast) activeToast = null;
    }, 4500),
  };
}

export function countInjected(): number {
  return document.querySelectorAll(
    `[${ATTR_TRANS}]:not([${ATTR_SKELETON}]),[${ATTR_SKELETON}]`
  ).length;
}

export function countSkeletons(): number {
  return document.querySelectorAll(`[${ATTR_SKELETON}],.imt-skeleton`).length;
}

export function countTranslations(): number {
  return document.querySelectorAll(
    `[${ATTR_TRANS}]:not([${ATTR_SKELETON}]) .imt-translation-text`
  ).length;
}
