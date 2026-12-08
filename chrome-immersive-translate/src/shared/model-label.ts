import type { Platform } from "./types";

/**
 * Compact footnote label: platform + major(.minor) only.
 * e.g. grok-4.20-0309-non-reasoning → grok-4.2
 *      gemini-3.8-flash → gemini-3.8
 *      gpt-4o → openai-4o
 * Full id stays in title/tooltip.
 */
export function shortModelLabel(
  modelId: string | undefined,
  platform?: Platform | string
): string {
  const raw = (modelId || "").replace(/^models\//, "").trim();
  if (!raw && platform) return String(platform);
  if (!raw) return "model";

  const family = resolveFamily(raw, platform);

  let rest = raw.replace(
    /^(models\/)?(gemini|grok|gpt|chatgpt|cursor|openai)[-_./]?/i,
    ""
  );
  if (!rest) rest = raw;

  // 4.20…, 3.8…, 4o, 2, o1, etc.
  const vm = rest.match(/^(\d+(?:\.\d+)*)([a-z]*)/i);
  if (vm) {
    let ver = vm[1];
    const suffix = (vm[2] || "").toLowerCase();
    if (ver.includes(".")) {
      // 4.20 → 4.2 ; 3.8 → 3.8
      ver = String(parseFloat(ver));
    }
    return `${family}-${ver}${suffix}`;
  }

  // Non-numeric (cursor-fast, etc.)
  const token = rest.split(/[-_/]/)[0] || rest;
  if (/^[a-z0-9.]+$/i.test(token) && token.length <= 16) {
    return `${family}-${token}`;
  }
  return family;
}

function resolveFamily(raw: string, platform?: Platform | string): string {
  if (platform === "gemini" || /^gemini/i.test(raw)) return "gemini";
  if (platform === "grok" || /^grok/i.test(raw)) return "grok";
  if (platform === "openai" || /^(gpt|o\d|chatgpt)/i.test(raw)) return "openai";
  if (platform === "cursor" || /^cursor/i.test(raw)) return "cursor";
  const head = raw.split(/[-_/]/)[0]?.toLowerCase();
  return head || "model";
}
