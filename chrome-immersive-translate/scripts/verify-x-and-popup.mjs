/**
 * Verify Bug A (X article extract + inject) and Bug B (enabled platforms + lastPlatform).
 */
import { createServer } from "node:http";
import { mkdirSync, writeFileSync, existsSync, cpSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const dist = resolve(root, "dist");
const mediaDir = "/cursor/stores/self/media";
const docsDir = "/cursor/stores/self/docs";
const profileDir = "/tmp/imt-verify-pw-profile";

mkdirSync(mediaDir, { recursive: true });
mkdirSync(docsDir, { recursive: true });
if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });
mkdirSync(profileDir, { recursive: true });

const X_FIXTURE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>X Article Fixture</title>
<style>
body{margin:0;font-family:system-ui;background:#000;color:#e7e9ea}
[data-testid=sidebarColumn]{float:right;width:280px;padding:12px;color:#71767b}
[data-testid=primaryColumn]{max-width:600px;margin:0 auto;padding:16px}
[data-testid=twitterArticleRichTextView] p,
[data-testid=twitterArticleRichTextView] h2,
[data-testid=twitterArticleRichTextView] div[dir=auto]{margin:0 0 1em;line-height:1.5;font-size:17px}
.imt-translation{border-left:2px solid #1d9bf0;padding-left:8px;color:#8b98a5;margin:0.2em 0 1em}
</style></head><body>
<nav role="navigation"><a href="#">Home</a></nav>
<div data-testid="sidebarColumn"><div>Trending</div><div class="ad sponsor">Buy ads now</div></div>
<div data-testid="primaryColumn">
  <article>
    <div data-testid="twitter-article-title"><h1>Why Markets Misprice AI Capex Cycles</h1></div>
    <div data-testid="twitterArticleRichTextView">
      <div data-testid="longformRichTextComponent">
        <h2>Opening thesis</h2>
        <div dir="auto">The company reported strong sequential growth in data center GPUs during the latest quarter, with hyperscale demand remaining resilient despite macro uncertainty across several regions.</div>
        <div dir="auto">Management guided for continued capital expenditure from cloud providers and highlighted custom ASIC competition as a medium-term risk to margins that investors should model carefully.</div>
        <blockquote>Capex is not a one-quarter story; it is a multi-year infrastructure buildout with nonlinear returns.</blockquote>
        <p>Investors should watch inventory levels and export control updates that may affect shipment timing into China and other restricted markets over the next two quarters.</p>
        <div dir="auto">Finally, secondary indicators such as power availability and networking lead times increasingly gate the pace at which GPU clusters can be brought online.</div>
      </div>
    </div>
  </article>
</div>
<footer>© X</footer>
</body></html>`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function extMsg(page, msg) {
  return page.evaluate(
    (m) =>
      new Promise((resolve) => {
        chrome.runtime.sendMessage(m, (resp) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(resp);
          }
        });
      }),
    msg
  );
}

async function main() {
  const results = [];
  const record = (id, pass, note = "") => {
    results.push({ id, pass, note });
    console.log(`${pass ? "PASS" : "FAIL"} ${id}${note ? " — " + note : ""}`);
  };

  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(X_FIXTURE);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const fixtureUrl = `http://127.0.0.1:${server.address().port}/x-article`;

  // Google Chrome stable ignores --load-extension; use Playwright Chromium (CfT).
  const chromeForTesting =
    process.env.CHROMIUM_PATH ||
    "/home/ubuntu/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome";
  const context = await chromium.launchPersistentContext(profileDir, {
    executablePath: chromeForTesting,
    headless: false,
    args: [
      `--disable-extensions-except=${dist}`,
      `--load-extension=${dist}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
    ],
    ignoreDefaultArgs: ["--disable-extensions"],
    viewport: { width: 1100, height: 900 },
  });

  record("chrome", true, "persistent context");

  // Wait for extension service worker
  let extId = null;
  for (let i = 0; i < 40; i++) {
    const workers = context.serviceWorkers();
    for (const w of workers) {
      const u = w.url() || "";
      if (u.startsWith("chrome-extension://") && u.includes("background")) {
        extId = new URL(u).host;
        break;
      }
    }
    if (extId) break;
    try {
      const w = await context.waitForEvent("serviceworker", { timeout: 500 });
      const u = w.url() || "";
      if (u.startsWith("chrome-extension://")) extId = new URL(u).host;
    } catch {
      /* retry */
    }
    await sleep(200);
  }

  // Validate options page
  if (extId) {
    const probe = await context.newPage();
    try {
      await probe.goto(`chrome-extension://${extId}/options.html`, {
        waitUntil: "domcontentloaded",
        timeout: 10000,
      });
      const title = await probe.title();
      if (!title.includes("沉浸式")) {
        console.warn("wrong ext?", extId, title);
        extId = null;
      }
    } catch (e) {
      console.warn("options probe fail", extId, e.message);
      extId = null;
    }
    await probe.close().catch(() => {});
  }

  // Fallback: try all SW hosts
  if (!extId) {
    for (const w of context.serviceWorkers()) {
      const id = new URL(w.url()).host;
      const probe = await context.newPage();
      try {
        await probe.goto(`chrome-extension://${id}/options.html`, {
          waitUntil: "domcontentloaded",
          timeout: 6000,
        });
        if ((await probe.title()).includes("沉浸式")) {
          extId = id;
          await probe.close();
          break;
        }
      } catch {
        /* next */
      }
      await probe.close().catch(() => {});
    }
  }

  record("ext-id", !!extId, extId || "missing");
  if (!extId) {
    await context.close();
    server.close();
    process.exit(1);
  }

  const hub = await context.newPage();
  await hub.goto(`chrome-extension://${extId}/options.html`, {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  await hub.waitForSelector("#save");

  const saveResp = await extMsg(hub, {
    type: "SAVE_SETTINGS",
    payload: {
      platforms: {
        gemini: { apiKey: "mock", modelId: "gemini-3.8-flash", enabled: false },
        cursor: { apiKey: "", modelId: "cursor-fast", enabled: false, baseUrl: "" },
        grok: { apiKey: "mock:slow", modelId: "grok-2-latest", enabled: true },
        openai: { apiKey: "mock:slow", modelId: "gpt-4o", enabled: true },
      },
      cacheLimitMb: 50,
      onlineTranslateDefault: false,
      googleOAuthClientId: "",
      lastPlatform: "openai",
    },
  });
  record("seed-settings", !!saveResp?.ok, saveResp?.error || "ok");
  await extMsg(hub, { type: "CLEAR_CACHE" });

  // Bug B
  const popup1 = await context.newPage();
  await popup1.goto(`chrome-extension://${extId}/popup.html`, {
    waitUntil: "domcontentloaded",
    timeout: 15000,
  });
  await popup1.waitForSelector("#platform");
  await sleep(400);
  const popupState1 = await popup1.evaluate(() => {
    const sel = document.getElementById("platform");
    return {
      opts: [...sel.options].map((o) => o.value),
      value: sel.value,
      texts: [...sel.options].map((o) => o.textContent),
    };
  });
  record(
    "B-enabled-only",
    !popupState1.opts.includes("gemini") &&
      !popupState1.opts.includes("cursor") &&
      popupState1.opts.includes("grok") &&
      popupState1.opts.includes("openai"),
    `opts=${popupState1.opts.join(",")}`
  );
  record("B-last-platform", popupState1.value === "openai", `value=${popupState1.value}`);

  await popup1.selectOption("#platform", "grok");
  await popup1.evaluate(() => {
    document.getElementById("platform").dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(500);
  await popup1.screenshot({ path: resolve(mediaDir, "popup-enabled-platforms.png") });
  await popup1.close();

  const popup2 = await context.newPage();
  await popup2.goto(`chrome-extension://${extId}/popup.html`, {
    waitUntil: "domcontentloaded",
    timeout: 15000,
  });
  await sleep(400);
  const popupState2 = await popup2.evaluate(() => {
    const sel = document.getElementById("platform");
    return { opts: [...sel.options].map((o) => o.value), value: sel.value };
  });
  record("B-persist-reopen", popupState2.value === "grok", `value=${popupState2.value}`);
  await popup2.screenshot({ path: resolve(mediaDir, "popup.png") });
  await popup2.close();

  // Bug A — X fixture
  const page = await context.newPage();
  await page.goto(fixtureUrl, { waitUntil: "domcontentloaded", timeout: 20000 });
  await sleep(800);

  // Sanity: extract count via page evaluate of similar selectors
  const preExtract = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="twitterArticleRichTextView"]');
    const blocks = root
      ? root.querySelectorAll("p, h2, blockquote, div[dir=auto]")
      : [];
    return { hasRoot: !!root, blocks: blocks.length };
  });
  record("A-dom", preExtract.hasRoot && preExtract.blocks >= 4, JSON.stringify(preExtract));

  const tabId = await hub.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((x) => x.url && x.url.includes("x-article"));
    return t?.id ?? null;
  });
  record("tab-id", tabId != null, String(tabId));

  if (tabId != null) {
    const setState = await extMsg(hub, {
      type: "SET_TAB_STATE",
      payload: { tabId, onlineEnabled: true, offlinePrefetchEnabled: true },
    });
    record("set-online", !!setState?.ok, setState?.error || "ok");
  }

  let injected = 0;
  let zhCount = 0;
  let sample = "";
  let marked = 0;
  let sidebarHit = false;
  let progressShot = false;

  for (let i = 0; i < 80; i++) {
    await sleep(250);
    const stats = await page.evaluate(() => {
      const texts = [...document.querySelectorAll(".imt-translation-text")].map(
        (n) => n.textContent || ""
      );
      const zh = texts.filter((t) => /[\u4e00-\u9fff]/.test(t));
      const sk = document.querySelectorAll("[data-imt-skeleton],.imt-skeleton").length;
      const spinner = document.querySelector(".imt-skeleton-spinner");
      const spinColor = spinner ? getComputedStyle(spinner).borderTopColor : "";
      const badText = [
        ...document.querySelectorAll(".imt-skeleton,.imt-placeholder,[data-imt-skeleton]"),
      ].some((n) => /占位|placeholder/i.test(n.textContent || ""));
      return {
        injected: document.querySelectorAll(
          "[data-imt-translation]:not([data-imt-skeleton]),[data-imt-skeleton]"
        ).length,
        zhCount: zh.length,
        sample: zh[0]?.slice(0, 100) || texts[0]?.slice(0, 100) || "",
        marked: document.querySelectorAll("[data-imt-id]").length,
        sidebarHit: !!document
          .querySelector("[data-testid=sidebarColumn]")
          ?.querySelector("[data-imt-translation]"),
        sk,
        spinColor,
        badText,
      };
    });
    injected = stats.injected;
    zhCount = stats.zhCount;
    sample = stats.sample;
    marked = stats.marked;
    sidebarHit = stats.sidebarHit;

    // 方案 C mid-flight proof: Chinese filled + pending static skeleton (+ spinner)
    if (!progressShot && stats.sk >= 1 && stats.zhCount >= 1 && !stats.badText) {
      await page.screenshot({
        path: resolve(mediaDir, "progress-c-live.png"),
        fullPage: true,
      });
      record(
        "C-progress-live",
        true,
        `sk=${stats.sk} zh=${stats.zhCount} spinner=${stats.spinColor}`
      );
      progressShot = true;
    }

    if (stats.zhCount >= 4 && stats.injected >= 4 && !stats.sidebarHit) break;
  }

  if (!progressShot) {
    await page.screenshot({
      path: resolve(mediaDir, "progress-c-live.png"),
      fullPage: true,
    });
    record("C-progress-live", false, "did not catch mixed skeleton+zh state");
  }

  record("A-no-sidebar", !sidebarHit, `sidebarHit=${sidebarHit}`);

  await page.screenshot({
    path: resolve(mediaDir, "x-article-translated.png"),
    fullPage: true,
  });
  await page.screenshot({ path: resolve(mediaDir, "f2-bilingual.png"), fullPage: false });

  const footnote = await page.evaluate(() => {
    const mark = document.querySelector(".imt-model-footnote");
    if (!mark) return null;
    const style = getComputedStyle(mark);
    const box = mark.closest(".imt-translation, [data-imt-translation]");
    const boxRect = box?.getBoundingClientRect();
    const markRect = mark.getBoundingClientRect();
    return {
      text: mark.textContent,
      title: mark.getAttribute("title") || "",
      absolute: style.position === "absolute",
      nearBottomRight:
        !!boxRect &&
        markRect.bottom <= boxRect.bottom + 2 &&
        markRect.right <= boxRect.right + 2 &&
        markRect.left > boxRect.left + boxRect.width * 0.45,
    };
  });
  record(
    "A-footnote-short",
    !!footnote &&
      footnote.absolute &&
      footnote.nearBottomRight &&
      !/non-reasoning|latest|flash/i.test(footnote.text || "") &&
      /^(grok|gemini|openai|cursor)-/i.test(footnote.text || ""),
    JSON.stringify(footnote)
  );

  record(
    "A-x-translate",
    injected >= 4 && zhCount >= 4 && /[\u4e00-\u9fff]/.test(sample),
    `injected=${injected} zh=${zhCount} marked=${marked} sample=${sample.slice(0, 70)}`
  );

  const zipSrc = resolve(dist, "immersive-translate-v1.zip");
  if (existsSync(zipSrc)) {
    cpSync(zipSrc, resolve(docsDir, "immersive-translate-v1.zip"));
    record("zip", true, resolve(docsDir, "immersive-translate-v1.zip"));
  } else {
    record("zip", false, "missing");
  }

  writeFileSync(
    "/cursor/stores/self/internal/v1-verify-x-popup.md",
    `---
cursor:
  subagentId: "bc-0fde7f54-57da-56ce-a115-4121b173ee3a"
---

# Verify X translate + popup platforms

\`\`\`json
${JSON.stringify({ date: new Date().toISOString(), extId, fixtureUrl, results }, null, 2)}
\`\`\`

## Proof media
- \`/cursor/stores/self/media/x-article-translated.png\`
- \`/cursor/stores/self/media/popup-enabled-platforms.png\`
- \`/cursor/stores/self/media/popup.png\`
- Zip: \`/cursor/stores/self/docs/immersive-translate-v1.zip\`
`
  );

  const failed = results.filter((r) => !r.pass);
  console.log("\nSummary:", results.filter((r) => r.pass).length, "/", results.length);
  await context.close();
  server.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
