import { MIN_PARAGRAPH_CHARS } from "../shared/types";

const EXCLUDE_TAGS = new Set([
  "NAV",
  "ASIDE",
  "FOOTER",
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
  /** Skip ancestor header check (X articles nest body under complex chrome) */
  allowInHeader?: boolean;
}

const SITE_HINTS: SiteHint[] = [
  {
    host: /(^|\.)(x|twitter)\.com$/i,
    selectors: [
      '[data-testid="twitterArticleRichTextView"]',
      '[data-testid="longformRichTextComponent"]',
      '[data-testid="twitterArticleReadView"]',
      '[data-testid="twitterArticleReader"]',
      '[data-article-part="body"]',
      '[data-testid="twitterArticle"]',
      'div[data-testid="primaryColumn"] article',
      "article",
      "main",
      '[role="main"]',
    ],
    // X long-form: semantic HTML chunks + dir=auto divs + data-block
    blockExtra: [
      '[data-testid="tweetText"]',
      '[data-testid="twitter-article-title"]',
      '[data-block="true"]',
      "[data-article-body-html] > p",
      "[data-article-body-html] > h1",
      "[data-article-body-html] > h2",
      "[data-article-body-html] > h3",
      "[data-article-body-html] > h4",
      "[data-article-body-html] > blockquote",
      "[data-article-body-html] > ul > li",
      "[data-article-body-html] > ol > li",
      '[data-testid="twitterArticleRichTextView"] p',
      '[data-testid="twitterArticleRichTextView"] h1',
      '[data-testid="twitterArticleRichTextView"] h2',
      '[data-testid="twitterArticleRichTextView"] h3',
      '[data-testid="twitterArticleRichTextView"] h4',
      '[data-testid="twitterArticleRichTextView"] blockquote',
      '[data-testid="twitterArticleRichTextView"] li',
      '[data-testid="twitterArticleRichTextView"] div[dir="auto"]',
      '[data-testid="twitterArticleRichTextView"] div[dir="ltr"]',
      '[data-testid="longformRichTextComponent"] p',
      '[data-testid="longformRichTextComponent"] h1',
      '[data-testid="longformRichTextComponent"] h2',
      '[data-testid="longformRichTextComponent"] h3',
      '[data-testid="longformRichTextComponent"] div[dir="auto"]',
      '[data-testid="longformRichTextComponent"] div[dir="ltr"]',
      '[data-article-part="body"] p',
      '[data-article-part="body"] h1',
      '[data-article-part="body"] h2',
      '[data-article-part="body"] h3',
      '[data-article-part="body"] div[dir="auto"]',
      'article div[dir="auto"]',
      'article div[dir="ltr"]',
    ].join(", "),
    allowInHeader: true,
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

const X_ARTICLE_ROOT_SEL = [
  '[data-testid="twitterArticleRichTextView"]',
  '[data-testid="longformRichTextComponent"]',
  '[data-testid="twitterArticleReadView"]',
  '[data-testid="twitterArticleReader"]',
  '[data-article-part="body"]',
  '[data-testid="twitterArticle"]',
].join(", ");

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

function activeSiteHint(): SiteHint | undefined {
  const host = location.hostname;
  return SITE_HINTS.find((h) => h.host.test(host));
}

function isXHost(): boolean {
  return /(^|\.)(x|twitter)\.com$/i.test(location.hostname);
}

/** True when X Article long-form DOM is present (works for fixtures too). */
function hasXArticleDom(root: ParentNode = document): boolean {
  return !!root.querySelector(X_ARTICLE_ROOT_SEL);
}

function isExcluded(el: Element): boolean {
  if (EXCLUDE_TAGS.has(el.tagName)) return true;
  if (
    el.closest(
      "[data-imt-translation],[data-imt-skeleton],[data-imt-placeholder],[data-imt-root],.imt-skeleton"
    )
  ) {
    return true;
  }
  if (el.closest(X_CHROME_CLOSEST)) return true;
  // Skip X non-prose widgets inside article
  if (
    el.closest(
      '[data-testid="tweetPhoto"], [data-testid="markdown-code-block"], [data-testid="placementTracking"]'
    )
  ) {
    return true;
  }
  const idClass = `${el.id} ${el.className}`;
  if (typeof idClass === "string" && EXCLUDE_RE.test(idClass)) return true;
  try {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function inChromeChrome(el: Element): boolean {
  const hint = activeSiteHint();
  // Do not treat <header> as skip on X — article title/body often sit under complex wrappers
  if (hint?.allowInHeader || isXHost() || hasXArticleDom()) {
    return !!el.closest(
      "nav, aside, footer, [role=navigation], [role=complementary], " + X_CHROME_CLOSEST
    );
  }
  return !!el.closest(
    "nav, aside, footer, header, [role=navigation], [role=complementary], " + X_CHROME_CLOSEST
  );
}

function findRoot(): Element {
  // Prefer X Article rich-text root even off x.com (fixtures / embeds)
  if (hasXArticleDom()) {
    for (const sel of X_ARTICLE_ROOT_SEL.split(",")) {
      const node = document.querySelector(sel.trim());
      if (node && (node.textContent?.trim().length ?? 0) > 40) return node;
    }
  }

  const hint = activeSiteHint();
  if (hint) {
    for (const sel of hint.selectors) {
      const node = document.querySelector(sel);
      if (node && (node.textContent?.trim().length ?? 0) > 80) return node;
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
  if (
    /^(home|menu|skip to|sign in|log in|subscribe|repost|reply|like|share|follow|posts?|replies|media|likes)$/i.test(
      t
    )
  ) {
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
  if (total >= 160) return linkText / total > 0.85;
  return linkText / total > 0.7 && total < 120;
}

/** True if this div is a leaf-ish prose unit (no nested prose block with own long text). */
function isLeafProseBlock(el: HTMLElement): boolean {
  const tag = el.tagName;
  if (tag === "P" || tag === "LI" || tag === "BLOCKQUOTE" || /^H[1-6]$/.test(tag)) {
    return true;
  }
  if (el.getAttribute("data-block") === "true") return true;

  for (const child of el.children) {
    if (!(child instanceof HTMLElement)) continue;
    if (
      (child.tagName === "DIV" ||
        child.tagName === "P" ||
        child.tagName === "BLOCKQUOTE" ||
        /^H[1-6]$/.test(child.tagName)) &&
      (child.innerText || child.textContent || "").replace(/\s+/g, " ").trim().length >=
        MIN_PARAGRAPH_CHARS
    ) {
      return false;
    }
  }
  return true;
}

function blockSelectorForPage(): string {
  const hint = activeSiteHint();
  if (hint?.blockExtra) return `${BLOCK_SELECTOR}, ${hint.blockExtra}`;
  if (hasXArticleDom()) {
    const xHint = SITE_HINTS.find((h) => h.blockExtra && h.allowInHeader);
    if (xHint?.blockExtra) return `${BLOCK_SELECTOR}, ${xHint.blockExtra}`;
  }
  return `${BLOCK_SELECTOR}, article div[dir="auto"], article div[dir="ltr"], main div[dir="auto"], [role=article] div[dir="auto"]`;
}

/**
 * Walk X article rich-text roots for body paragraphs (div/p/h*) that
 * standard site chrome would otherwise miss.
 */
function collectXArticleBlocks(scope: Element, already: WeakSet<HTMLElement>): HTMLElement[] {
  const out: HTMLElement[] = [];
  const roots = scope.querySelectorAll(X_ARTICLE_ROOT_SEL);
  const hosts = roots.length
    ? roots
    : scope.matches?.(X_ARTICLE_ROOT_SEL)
      ? ([scope] as unknown as NodeListOf<Element>)
      : scope.querySelectorAll("article, main, [role=article]");

  for (const host of hosts) {
    const candidates = host.querySelectorAll(
      "p, h1, h2, h3, h4, h5, h6, blockquote, li, div[dir], [data-block='true'], [data-article-body-html] > *"
    );
    for (const node of candidates) {
      if (!(node instanceof HTMLElement)) continue;
      if (already.has(node)) continue;
      if (isExcluded(node)) continue;
      if (inChromeChrome(node)) continue;
      if (!isLeafProseBlock(node)) continue;
      const display = window.getComputedStyle(node).display;
      if (display === "inline" || display === "contents") continue;
      const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
      if (shouldSkipText(text)) continue;
      if (text.length < 24 && !hasSentencePunctuation(text) && !/^h[1-6]$/i.test(node.tagName)) {
        continue;
      }
      if (isMostlyLinks(node)) continue;
      out.push(node);
    }

    // Also: direct prose divs under rich text with no dir attr (newer X client)
    for (const node of host.querySelectorAll("div")) {
      if (!(node instanceof HTMLElement)) continue;
      if (already.has(node) || out.includes(node)) continue;
      if (isExcluded(node) || inChromeChrome(node)) continue;
      if (!isLeafProseBlock(node)) continue;
      // Must be under article body, not a random toolbar
      if (!node.closest(X_ARTICLE_ROOT_SEL) && !node.closest("article")) continue;
      const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
      if (text.length < 40) continue;
      if (shouldSkipText(text) || isMostlyLinks(node)) continue;
      // Avoid grabbing huge wrappers
      if (text.length > 4000) continue;
      if (node.children.length > 8) continue;
      out.push(node);
    }
  }
  return out;
}

function collectExtraProseDivs(scope: Element, already: WeakSet<HTMLElement>): HTMLElement[] {
  if (isXHost() || hasXArticleDom(scope) || hasXArticleDom(document)) {
    return collectXArticleBlocks(scope, already);
  }

  const out: HTMLElement[] = [];
  const hosts =
    scope.querySelectorAll("article, [role=article], main").length > 0
      ? scope.querySelectorAll("article, [role=article], main")
      : ([scope] as unknown as NodeListOf<Element>);

  for (const host of hosts) {
    const candidates = host.querySelectorAll("div");
    for (const node of candidates) {
      if (!(node instanceof HTMLElement)) continue;
      if (already.has(node)) continue;
      if (isExcluded(node)) continue;
      if (inChromeChrome(node)) continue;
      if (!isLeafProseBlock(node)) continue;
      const display = window.getComputedStyle(node).display;
      if (display === "inline" || display === "contents") continue;
      const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
      if (shouldSkipText(text)) continue;
      if (text.length < 40 && !hasSentencePunctuation(text)) continue;
      if (isMostlyLinks(node)) continue;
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
    if (inChromeChrome(node)) return;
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

  for (const node of collectExtraProseDivs(scope, seen)) {
    consider(node);
  }

  return results;
}

export function isInViewport(el: Element, margin = 200): boolean {
  const rect = el.getBoundingClientRect();
  return rect.bottom >= -margin && rect.top <= window.innerHeight + margin;
}
