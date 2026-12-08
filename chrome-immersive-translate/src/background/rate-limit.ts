/** Global API cooldown + per-platform RPM caps — pauses the whole translate queue on 429. */

import type { Platform } from "../shared/types";

let cooldownUntil = 0;
let consecutive429 = 0;

/**
 * Soft RPM targets (leave headroom under provider hard limits).
 * Grok free/pay tiers often hard-cap at 50 RPM — target 40.
 */
export const PLATFORM_RPM_TARGET: Partial<Record<Platform, number>> = {
  grok: 40,
  gemini: 28,
  openai: 45,
  cursor: 40,
};

/** Minimum gap between successive calls to the same platform (ms). */
const minGapMs: Partial<Record<Platform, number>> = {
  grok: 1600, // ≈37.5/min hard floor even with concurrency
  gemini: 800,
  openai: 700,
  cursor: 800,
};

const recentCalls = new Map<Platform, number[]>();
const lastCallAt = new Map<Platform, number>();

export function getCooldownRemaining(): number {
  return Math.max(0, cooldownUntil - Date.now());
}

export async function waitForCooldown(signal?: AbortSignal): Promise<void> {
  while (Date.now() < cooldownUntil) {
    if (signal?.aborted) return;
    const wait = Math.min(500, cooldownUntil - Date.now());
    await new Promise((r) => setTimeout(r, Math.max(50, wait)));
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true }
    );
  });
}

/**
 * Wait until this platform is under its RPM target and min-gap.
 * Call immediately before each live provider request.
 */
export async function waitForPlatformRpm(
  platform: Platform,
  signal?: AbortSignal
): Promise<void> {
  await waitForCooldown(signal);
  if (signal?.aborted) return;

  const rpm = PLATFORM_RPM_TARGET[platform];
  const gap = minGapMs[platform] ?? 500;
  const windowMs = 60_000;

  // Enforce min gap from last call to this platform
  const last = lastCallAt.get(platform) ?? 0;
  const since = Date.now() - last;
  if (last > 0 && since < gap) {
    await sleep(gap - since, signal);
  }

  if (rpm == null) {
    lastCallAt.set(platform, Date.now());
    return;
  }

  const stamp = () => {
    const now = Date.now();
    let list = recentCalls.get(platform) ?? [];
    list = list.filter((t) => now - t < windowMs);
    recentCalls.set(platform, list);
    return list;
  };

  // Sliding window: if at cap, wait until oldest falls out
  for (;;) {
    if (signal?.aborted) return;
    await waitForCooldown(signal);
    const list = stamp();
    if (list.length < rpm) break;
    const oldest = list[0]!;
    const wait = Math.max(50, oldest + windowMs - Date.now() + 20);
    await sleep(Math.min(wait, 2000), signal);
  }

  const list = stamp();
  list.push(Date.now());
  recentCalls.set(platform, list);
  lastCallAt.set(platform, Date.now());
}

/** Record a 429 and extend global pause (exponential + Retry-After). */
export function noteRateLimited(retryAfterMs?: number): number {
  consecutive429 += 1;
  const exp = Math.min(60_000, 1500 * 2 ** Math.min(consecutive429 - 1, 5));
  // RPM exhaustion often needs ~a minute; prefer Retry-After when present
  const pause = Math.max(exp, retryAfterMs ?? 0, consecutive429 >= 2 ? 8000 : 2500);
  cooldownUntil = Math.max(cooldownUntil, Date.now() + pause);
  return pause;
}

export function noteRequestSuccess(): void {
  consecutive429 = 0;
}

export function getConsecutive429(): number {
  return consecutive429;
}

/** Soft reset when falling back to another platform after sustained 429. */
export function resetConsecutive429(): void {
  consecutive429 = 0;
}
