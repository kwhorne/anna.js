/**
 * Anna.js article export — the presentation as a page to read
 *
 *   anna export slides.md --article [output.html] [--bundle]
 *
 * Every slide becomes a section of one scrolling page, and its speaker
 * notes (`Note:`) become the text under it. Playgrounds stay runnable,
 * terminals type when they scroll into view, and Mermaid diagrams,
 * components and code highlighting work as in the presentation. Polls
 * are shown as a list; Q&A, which needs `anna live`, is left out.
 */

const fs = require("fs");
const path = require("path");
const {
  parseFile,
  resolveAnnaRoot,
  mermaidScript,
  hasTerminalBlocks,
  hasMermaidBlocks,
  hasPlaygroundBlocks,
  hasComponentBlocks,
  esc,
  DARK_THEMES,
} = require("./generate");

/**
 * Build the article HTML for a Markdown file.
 *
 * @param {string} inputFile
 * @param {{ annaRoot: string, offline?: boolean }} opts
 */
function buildArticle(inputFile, opts) {
  const { config, slides } = parseFile(inputFile);
  const flat = [];
  for (const slide of slides) {
    if (slide.vertical) flat.push(...slide.vertical);
    else flat.push(slide);
  }
  return articleHTML(flat, config, opts.annaRoot, { offline: opts.offline });
}

function articleHTML(slides, config, annaRoot, { offline = false } = {}) {
  const p = annaRoot;
  const theme = config.theme || "league";
  const dark = DARK_THEMES.includes(theme);
  const title = config.title || firstHeading(slides) || "Anna.js";
  const author = config.author || "";

  const useTerminal = hasTerminalBlocks(slides);
  const useMermaid = hasMermaidBlocks(slides);
  const usePlayground = hasPlaygroundBlocks(slides);
  const useComponents = hasComponentBlocks(slides);

  const ids = new Set();
  const sections = slides.map((slide, i) => {
    const heading = firstHeading([slide]);
    const id = uniqueId(ids, heading ? slugify(heading) : `slide-${i + 1}`);
    const content = staticWidgets(slide);
    const notes = slide.notes
      ? `\n<div class="article-notes">\n${slide.notes.trim()}\n</div>`
      : "";
    return { id, heading, html: `<section id="${id}">\n${content.trim()}${notes}\n</section>` };
  });
  const useCode = sections.some((s) => /<pre><code/.test(s.html));

  // The title slide usually has the deck's title as its <h1>: no header then
  const firstH1 = /<h1[^>]*>/.test(slides[0] ? slides[0].content : "");
  const header = firstH1
    ? ""
    : `\t\t\t<header class="article-header">\n\t\t\t\t<h1>${esc(title)}</h1>\n${author ? `\t\t\t\t<p class="article-author">${esc(author)}</p>\n` : ""}\t\t\t</header>\n`;

  // A table of contents once there is something to navigate
  const tocEntries = sections.slice(firstH1 ? 1 : 0).filter((s) => s.heading);
  const toc =
    tocEntries.length >= 4
      ? `\t\t\t<nav class="article-toc" aria-label="Contents">\n\t\t\t\t<h2>Contents</h2>\n\t\t\t\t<ol>\n${tocEntries
          .map((s) => `\t\t\t\t\t<li><a href="#${s.id}">${esc(s.heading)}</a></li>`)
          .join("\n")}\n\t\t\t\t</ol>\n\t\t\t</nav>\n`
      : "";

  const [firstSection, ...rest] = sections.map((s) => s.html);
  const body = firstH1
    ? `${firstSection}\n${toc}${rest.join("\n\n")}`
    : `${toc}${[firstSection, ...rest].join("\n\n")}`;

  const css = [
    "plugin/article/article.css",
    useCode && "lib/css/monokai.css",
    useTerminal && "plugin/terminal/terminal.css",
    useMermaid && "plugin/mermaid/mermaid.css",
    usePlayground && "plugin/playground/playground.css",
    useComponents && "plugin/components/components.css",
  ].filter(Boolean);
  const js = [
    useCode && "plugin/highlight/highlight.js",
    useTerminal && "plugin/terminal/terminal.js",
    usePlayground && "plugin/playground/playground.js",
    "plugin/article/article.js",
  ].filter(Boolean);

  return `<!doctype html>
<html>
\t<head>
\t\t<meta charset="utf-8">
\t\t<meta name="viewport" content="width=device-width, initial-scale=1.0">

\t\t<title>${esc(title)}</title>
${author ? `\t\t<meta name="author" content="${esc(author)}">\n` : ""}${css.map((f) => `\t\t<link rel="stylesheet" href="${p}/${f}">`).join("\n")}
\t</head>
\t<body class="anna-article ${dark ? "article-dark" : "article-light"}">
\t\t<main class="anna">
${header}\t\t\t<div class="slides">
${body}
\t\t\t</div>
\t\t</main>

${js.map((f) => `\t\t<script src="${p}/${f}"></script>`).join("\n")}
${useMermaid ? mermaidScript(p, offline, dark ? "dark" : "default") : ""}\t</body>
</html>
`;
}

/** Polls become a static list; Q&A (only useful with anna live) is dropped. */
function staticWidgets(slide) {
  let html = slide.content;
  for (const item of slide.items || []) {
    if (item.type !== "poll") continue;
    const re = new RegExp(`<div class="live-poll" data-poll-id="${item.id}"[^>]*>[\\s\\S]*?</div>\\n</div>`);
    html = html.replace(
      re,
      `<figure class="article-poll">\n<figcaption>${esc(item.question || "Poll")}</figcaption>\n<ul>\n${item.options
        .map((o) => `<li>${esc(o)}</li>`)
        .join("\n")}\n</ul>\n</figure>`,
    );
  }
  return html.replace(/<div class="live-qa"[^>]*><\/div>\n?/g, "");
}

function firstHeading(slides) {
  for (const slide of slides) {
    const m = slide.content.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/);
    if (m) return decodeEntities(m[1].replace(/<[^>]+>/g, "")).trim();
  }
  return "";
}

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function slugify(text) {
  const slug = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "section";
}

function uniqueId(ids, base) {
  let id = base;
  for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
  ids.add(id);
  return id;
}

/** `anna export <file.md> --article [output.html] [--bundle] [--offline]` */
function runArticle(inputFile, outputArg, flags) {
  if (!inputFile.endsWith(".md")) {
    console.error("  Error: --article needs the Markdown file, not the generated HTML.");
    process.exit(1);
  }
  const outputFile = outputArg
    ? path.resolve(outputArg)
    : inputFile.replace(/\.md$/, ".article.html");

  if (flags.offline) {
    require("./generate").downloadMermaid(() => writeArticle(inputFile, outputFile, flags));
  } else {
    writeArticle(inputFile, outputFile, flags);
  }
}

function writeArticle(inputFile, outputFile, flags) {
  let html;
  if (flags.bundle) {
    const { bundle, ANNA_ROOT_TOKEN } = require("./bundle");
    const result = bundle(
      buildArticle(inputFile, { annaRoot: ANNA_ROOT_TOKEN, offline: flags.offline }),
      { inputFile },
    );
    html = result.html;
    for (const w of result.warnings) console.warn(`  Warning: ${w}`);
  } else {
    html = buildArticle(inputFile, {
      annaRoot: resolveAnnaRoot(outputFile),
      offline: flags.offline,
    });
  }

  fs.writeFileSync(outputFile, html, "utf-8");
  const size = flags.bundle
    ? ` (${(Buffer.byteLength(html) / 1024).toFixed(0)} KB, self-contained)`
    : "";
  const rel = (f) => path.relative(process.cwd(), f) || f;
  console.log(`  ✓ ${rel(inputFile)} → ${rel(outputFile)}${size}`);
  if (/cdn\.jsdelivr\.net\/npm\/mermaid/.test(html)) {
    console.log("    Note: Mermaid loads from the CDN. Add --offline to use the local copy.");
  }
}

module.exports = { buildArticle, runArticle, slugify };
