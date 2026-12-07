import { MIN_PARAGRAPH_CHARS } from "../shared/types";

const EXCLUDE_TAGS = new Set([
  "NAV",
  "ASIDE",
  "FOOTER",
  "HEADER",
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "IFRAME",
  "SVG",
  "BUTTON",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "FORM",
  "FIGURE",
  "FIGCAPTION",
]);

/** Class/id tokens that usually mean chrome, not article prose. */
const EXCLUDE_RE =
  /\b(ad|ads|advert|sponsor|sidebar|menu|cookie|banner|promo|related-articles|comment-section|footer|navbar|share-bar|newsletter|popup|modal|toolbar|trending)\b/i;

interface SiteHint {
  host: RegExp;
  selectors: string[];
  /** Extra block selectors for sites that put prose in divs/spans */
  blockExtra?: string;
}

const SITE_HINTS: SiteHint[] = [
  {
    host: /(^|\.)(x|twitter)\.com$/i,
    selectors: [
      '[data-testid="twitterArticle"]',
      'div[data-testid="primaryColumn"] article',
      'article[data-testid="tweet"]',
      "article",
      "main",
      '[role="main"]',
    ],
    // X articles often use dir=auto / dir=ltr divs instead of <p>
    blockExtra:
      '[data-testid="tweetText"], [data-testid="article-detail"] div[dir="auto"], [data-testid="article-detail"] div[dir="ltr"], article div[dir="auto"], article div[dir="ltr"]',
  },
  {
    host: /semianalysis\.com$/i,
    selectors: ["article", ".post-content", ".entry-content", "main"],
  },
  {
    host: /seekingalpha\.com$/i,
    selectors: ["article", "[data-test-id='article-content']", ".sa-art", "main"],
  },
  {
    host: /investing\.com$/i,
    selectors: ["article", ".articlePage", "#article", ".WYSIWYG", "main"],
  },
  {
    host: /sec\.gov$/i,
    selectors: ["#main-content", ".article-body", "article", "main", "body"],
  },
  {
    host: /edgar/i,
    selectors: ["#main-content", "article", "main"],
  },
  {
    host: /(ir\.|investor)/i,
    selectors: [".transcript", ".article-body", "article", "main", ".content"],
  },
];

const BLOCK_SELECTOR =
  "p, li, blockquote, h1, h2, h3, h4, h5, h6, pre, td, .transcript p, [class*='paragraph']";

const X_CHROME_CLOSEST =
  '[data-testid="sidebarColumn"], [data-testid="placementTracking"], [aria-label="Trending"], [data-testid="DashButton_ProfileIcon_Link"], nav[role="navigation"]';

export interface ExtractedParagraph {
  id: string;
  el: HTMLElement;
  text: string;
}

let idCounter = 0;

function nextId(): string {
  idCounter += 1;
  return `imt-p-${idCounter}`;
}

function isExcluded(el: Element): boolean {
  if (EXCLUDE_TAGS.has(el.tagName)) return true;
  if (el.closest("[data-imt-translation],[data-imt-placeholder],[data-imt-root]")) return true;
  if (el.closest(X_CHROME_CLOSEST)) return true;
  const idClass = `${el.id} ${el.className}`;
  if (typeof idClass === "string" && EXCLUDE_RE.test(idClass)) return true;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return true;
  }
  return false;
}

function activeSiteHint(): SiteHint | undefined {
  const host = location.hostname;
  return SITE_HINTS.find((h) => h.host.test(host));
}

function findRoot(): Element {
  const hint = activeSiteHint();
  if (hint) {
    for (const sel of hint.selectors) {
      const node = document.querySelector(sel);
      if (node && (node.textContent?.trim().length ?? 0) > 120) return node;
    }
  }

  const semantic = [
    "article",
    "main",
    "[role=main]",
    ".post",
    ".article-body",
    ".content",
    ".transcript",
  ];
  let best: Element | null = null;
  let bestScore = 0;
  for (const sel of semantic) {
    for (const node of document.querySelectorAll(sel)) {
      if (isExcluded(node)) continue;
      const len = node.textContent?.trim().length ?? 0;
      if (len > bestScore) {
        bestScore = len;
        best = node;
      }
    }
  }
  if (best && bestScore > 300) return best;
  return document.body;
}

function hasSentencePunctuation(text: string): boolean {
  return /[。.！？!?；;…]/.test(text) || /[.!?]/.test(text);
}

function shouldSkipText(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < MIN_PARAGRAPH_CHARS && !hasSentencePunctuation(t)) return true;
  if (t.length < 8) return true;
  if (/^(home|menu|skip to|sign in|log in|subscribe|repost|reply|like|share|follow)/i.test(t)) {
    return true;
  }
  return false;
}

function isMostlyLinks(el: HTMLElement): boolean {
  const links = el.querySelectorAll("a");
  if (links.length === 0) return false;
  const linkText = Array.from(links)
    .map((a) => a.textContent ?? "")
    .join("").length;
  const total = el.textContent?.length ?? 1;
  // Allow longer X paragraphs that contain several @mentions / t.co links
  if (total >= 160) return linkText / total > 0.85;
  return linkText / total > 0.7 && total < 120;
}

/** True if this div is a leaf-ish prose unit (no nested prose block with own long text). */
function isLeafProseBlock(el: HTMLElement): boolean {
  const tag = el.tagName;
  if (tag === "P" || tag === "LI" || tag === "BLOCKQUOTE" || /^H[1-6]$/.test(tag)) {
    return true;
  }
  // Nested dir=auto divs: keep the deepest that still has enough text
  for (const child of el.children) {
    if (!(child instanceof HTMLElement)) continue;
    if (
      (child.tagName === "DIV" || child.tagName === "P" || child.tagName === "BLOCKQUOTE") &&
      (child.innerText || child.textContent || "").replace(/\s+/g, " ").trim().length >=
        MIN_PARAGRAPH_CHARS
    ) {
      // Child looks like its own paragraph — skip parent
      return false;
    }
  }
  return true;
}

function blockSelectorForPage(): string {
  const hint = activeSiteHint();
  if (hint?.blockExtra) return `${BLOCK_SELECTOR}, ${hint.blockExtra}`;
  // Generic: also pick substantial dir=auto divs inside article/main
  return `${BLOCK_SELECTOR}, article div[dir="auto"], article div[dir="ltr"], main div[dir="auto"], [role=article] div[dir="auto"]`;
}

/**
 * Fallback: walk article/main for block-level containers with substantial
 * direct prose that standard selectors missed (common on X long-form).
 */
function collectExtraProseDivs(scope: Element, already: WeakSet<HTMLElement>): HTMLElement[] {
  const out: HTMLElement[] = [];
  const hosts =
    scope.querySelectorAll(
      "article, [role=article], [data-testid='twitterArticle'], [data-testid='article-detail'], main"
    ).length > 0
      ? scope.querySelectorAll(
          "article, [role=article], [data-testid='twitterArticle'], [data-testid='article-detail'], main"
        )
      : ([scope] as unknown as NodeListOf<Element>);

  for (const host of hosts) {
    const candidates = host.querySelectorAll("div");
    for (const node of candidates) {
      if (!(node instanceof HTMLElement)) continue;
      if (already.has(node)) continue;
      if (isExcluded(node)) continue;
      if (node.closest("nav, aside, footer, header, [role=navigation], [role=complementary]")) {
        continue;
      }
      if (node.closest(X_CHROME_CLOSEST)) continue;
      if (!isLeafProseBlock(node)) continue;
      // Prefer display:block / list-item; skip flex icon rows
      const display = window.getComputedStyle(node).display;
      if (display === "inline" || display === "contents") continue;
      const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
      if (shouldSkipText(text)) continue;
      if (text.length < 40 && !hasSentencePunctuation(text)) continue;
      if (isMostlyLinks(node)) continue;
      // Skip tiny chrome chips
      if (node.children.length > 12 && text.length < 80) continue;
      out.push(node);
    }
  }
  return out;
}

export function extractParagraphs(root?: Element): ExtractedParagraph[] {
  const scope = root ?? findRoot();
  const selector = blockSelectorForPage();
  const nodes = scope.querySelectorAll(selector);
  const results: ExtractedParagraph[] = [];
  const seen = new WeakSet<HTMLElement>();

  const consider = (node: HTMLElement): void => {
    if (seen.has(node)) return;
    if (isExcluded(node)) return;
    if (node.closest("nav, aside, footer, header, [role=navigation], [role=complementary]")) {
      return;
    }
    if (node.closest(X_CHROME_CLOSEST)) return;
    if (!isLeafProseBlock(node)) return;
    if (isMostlyLinks(node)) return;

    if (node.dataset.imtId) {
      const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
      if (!shouldSkipText(text)) {
        results.push({ id: node.dataset.imtId, el: node, text });
        seen.add(node);
      }
      return;
    }

    const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
    if (shouldSkipText(text)) return;

    if (node.parentElement?.closest("[data-imt-id]") && node.tagName !== "LI") return;

    const id = nextId();
    node.dataset.imtId = id;
    results.push({ id, el: node, text });
    seen.add(node);
  };

  for (const node of nodes) {
    if (node instanceof HTMLElement) consider(node);
  }

  // X / div-heavy articles: pick up body prose the selector missed
  for (const node of collectExtraProseDivs(scope, seen)) {
    consider(node);
  }

  return results;
}

export function isInViewport(el: Element, margin = 200): boolean {
  const rect = el.getBoundingClientRect();
  return rect.bottom >= -margin && rect.top <= window.innerHeight + margin;
}
