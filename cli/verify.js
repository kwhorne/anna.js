/**
 * Anna.js verify — check a presentation before you go on stage
 *
 * Static checks (always, no extra dependencies):
 *   - unclosed code fences
 *   - component blocks: missing <!-- @end -->, stray @col/@vs, unknown names,
 *     undefined @use templates, markers inside code blocks
 *   - local images and background images that do not exist
 *   - JavaScript syntax in playground blocks
 *   - playground step numbering, poll options, theme and transition names
 *
 * Browser checks (when Puppeteer is installed):
 *   - every JavaScript / HTML / multi-file playground is run in its own
 *     iframe; uncaught errors and rejected promises are reported
 *   - every Mermaid diagram is parsed with Mermaid itself
 *   - uncaught errors and missing local files while loading the deck
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { pathToFileURL } = require("url");
const matter = require("gray-matter");

const ANNA_DIR = path.resolve(__dirname, "..");
const MERMAID_LOCAL_PATH = path.join(ANNA_DIR, "lib", "js", "mermaid.min.js");

const TRANSITIONS = ["none", "fade", "slide", "convex", "concave", "zoom"];
const BLOCK_COMPONENTS = [
  "columns",
  "comparison",
  "timeline",
  "quote",
  "stats",
  "cards",
  "image-text",
  "icon-list",
  "component",
];
const SEPARATORS = { col: "columns", vs: "comparison" };

// --- CLI ---

function run(args) {
  if (args.includes("--help") || args.includes("-h") || args.length === 0) {
    console.log(`
  Anna.js Verify — check a presentation before you present it

  Usage:
    anna verify <file.md> [more.md ...] [options]

  Options:
    --no-browser   Only run static checks (no Puppeteer needed)
    --browser      Require browser checks (fail if Puppeteer is missing)
    --strict       Treat warnings as errors (exit code 1)
    --wait <ms>    Time to wait for async playground errors (default: 1000)
    --json         Print results as JSON
    --help, -h     Show this help

  Static checks: code fences, component blocks, local images, playground
  JavaScript syntax, step numbering, polls, theme and transition.

  Browser checks (needs: npm install puppeteer): runs every playground,
  parses every Mermaid diagram, and reports errors while loading the deck.

  Exit code is 1 if any errors are found (or warnings, with --strict).
		`);
    process.exit(0);
  }

  const opts = {
    browser: args.includes("--no-browser")
      ? "off"
      : args.includes("--browser")
        ? "required"
        : "auto",
    strict: args.includes("--strict"),
    json: args.includes("--json"),
    wait: 1000,
  };
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--wait") {
      opts.wait = parseInt(args[++i], 10) || 0;
    } else if (!args[i].startsWith("-")) {
      files.push(args[i]);
    }
  }

  for (const file of files) {
    if (!fs.existsSync(file)) {
      console.error(`  Error: File not found: ${file}`);
      process.exit(1);
    }
  }

  verifyFiles(files, opts)
    .then((results) => {
      const errors = results.reduce((n, r) => n + count(r.issues, "error"), 0);
      const warnings = results.reduce(
        (n, r) => n + count(r.issues, "warning"),
        0,
      );
      if (opts.json) {
        console.log(JSON.stringify({ errors, warnings, files: results }, null, 2));
      } else {
        printResults(results, errors, warnings);
      }
      const failed = errors > 0 || (opts.strict && warnings > 0);
      process.exit(failed ? 1 : 0);
    })
    .catch((err) => {
      console.error(`  Error: ${err.message}`);
      process.exit(1);
    });
}

async function verifyFiles(files, opts) {
  const results = files.map((file) => {
    const doc = parseDocument(file);
    return { file, doc, issues: staticChecks(doc), browser: null };
  });

  if (opts.browser !== "off") {
    const puppeteer = loadPuppeteer();
    if (!puppeteer) {
      const note =
        "Browser checks skipped: install Puppeteer (npm install puppeteer) to run playgrounds and validate Mermaid.";
      if (opts.browser === "required") throw new Error(note);
      for (const r of results) r.browser = { skipped: note };
    } else {
      const browser = await puppeteer.launch(puppeteer.launchOptions);
      try {
        for (const r of results) {
          r.browser = await browserChecks(browser, r.doc, opts);
          r.issues.push(...r.browser.issues);
          delete r.browser.issues;
        }
      } finally {
        await browser.close();
      }
    }
  }

  return results.map((r) => ({
    file: r.file,
    issues: r.issues.sort((a, b) => (a.line || 0) - (b.line || 0)),
    stats: {
      slides: r.doc.slideCount,
      playgrounds: r.doc.blocks.filter((b) => b.kind === "playground").length,
      mermaid: r.doc.blocks.filter((b) => b.kind === "mermaid").length,
    },
    browser: r.browser,
  }));
}

// --- Document model ---

/**
 * Read a presentation and index everything the checks need, with line
 * numbers in the original file and slide numbers like the generator's.
 */
function parseDocument(file) {
  const raw = fs.readFileSync(file, "utf-8");
  const parsed = matter(raw);
  const body = parsed.content;
  const bodyOffset = raw.endsWith(body) ? raw.length - body.length : 0;

  // Same code-block rule as the generator: ```...``` non-greedy
  const fences = [];
  const fenceRe = /```[\s\S]*?```/g;
  let m;
  while ((m = fenceRe.exec(body)) !== null) {
    fences.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  }
  const lastEnd = fences.length ? fences[fences.length - 1].end : 0;
  const unclosedAt = body.indexOf("```", lastEnd);

  // Code blocks blanked out (newlines kept) so offsets stay valid
  let masked = body;
  for (const f of fences) {
    masked =
      masked.slice(0, f.start) +
      f.text.replace(/[^\n]/g, " ") +
      masked.slice(f.end);
  }
  if (unclosedAt !== -1) {
    masked =
      masked.slice(0, unclosedAt) +
      masked.slice(unclosedAt).replace(/[^\n]/g, " ");
  }

  // Slide boundaries, as parseSlides() splits them
  const boundaries = [];
  const sepRe = /\n(---|--)\n/g;
  while ((m = sepRe.exec(masked)) !== null) {
    boundaries.push({ pos: m.index + 1, vertical: m[1] === "--" });
    sepRe.lastIndex = m.index + m[0].length - 1;
  }

  const lineAt = (pos) => {
    const abs = bodyOffset + pos;
    let line = 1;
    for (let i = 0; i < abs; i++) if (raw.charCodeAt(i) === 10) line++;
    return line;
  };
  const slideAt = (pos) => {
    let h = 1;
    let v = 1;
    let hasVertical = false;
    for (const b of boundaries) {
      if (b.pos > pos) break;
      if (b.vertical) {
        v++;
        hasVertical = true;
      } else {
        h++;
        v = 1;
        hasVertical = false;
      }
    }
    return hasVertical || v > 1 ? `${h}.${v}` : `${h}`;
  };

  const blocks = fences.map((f) => {
    const nl = f.text.indexOf("\n");
    const info = (nl === -1 ? f.text.slice(3, -3) : f.text.slice(3, nl)).trim();
    const code = nl === -1 ? "" : f.text.slice(nl + 1, -3);
    const lang = info.split(/\s+/)[0] || "";
    const block = {
      kind: lang,
      info,
      code,
      pos: f.start,
      line: lineAt(f.start),
      codeLine: lineAt(f.start) + 1,
      slide: slideAt(f.start),
    };
    if (lang === "playground") {
      const pg = info.match(/^playground(?:\s+(.*))?$/);
      const rest = ((pg && pg[1]) || "").trim();
      const step = rest.match(/^step\s*(\d+)?(?:\s+(\S+))?/);
      if (rest === "multi") {
        block.mode = "multi";
        block.parts = splitMulti(code, block.codeLine);
      } else if (step) {
        block.mode = "step";
        block.lang = "javascript";
        block.step = parseInt(step[1] || "1", 10);
        block.group = step[2] || "";
      } else {
        block.mode = "single";
        block.lang = rest || "javascript";
      }
    }
    return block;
  });

  return {
    file,
    dir: path.dirname(path.resolve(file)),
    config: parsed.data,
    body,
    masked,
    blocks,
    unclosedFence: unclosedAt === -1 ? null : { line: lineAt(unclosedAt), slide: slideAt(unclosedAt) },
    slideCount: boundaries.filter((b) => !b.vertical).length + 1,
    lineAt,
    slideAt,
  };
}

function splitMulti(code, firstLine) {
  const parts = { js: { code: "", line: firstLine }, html: { code: "", line: firstLine }, css: { code: "", line: firstLine } };
  let current = "js";
  const lines = code.replace(/\n$/, "").split("\n");
  lines.forEach((line, i) => {
    const marker = line.match(/^===\s*(js|html|css)\s*$/i);
    if (marker) {
      current = marker[1].toLowerCase();
      parts[current].line = firstLine + i + 1;
      return;
    }
    parts[current].code += line + "\n";
  });
  return parts;
}

// --- Static checks ---

function staticChecks(doc) {
  const issues = [];
  const add = (severity, pos, kind, message, line) =>
    issues.push({
      severity,
      line: line || (pos == null ? null : doc.lineAt(pos)),
      slide: pos == null ? null : doc.slideAt(pos),
      kind,
      message,
    });

  checkConfig(doc, issues);

  if (doc.unclosedFence) {
    issues.push({
      severity: "error",
      line: doc.unclosedFence.line,
      slide: doc.unclosedFence.slide,
      kind: "markdown",
      message: "Code block is never closed (missing ```); the rest of the file is treated as code.",
    });
  }

  checkComponents(doc, add);
  checkMedia(doc, add);
  checkBlocks(doc, add);

  return issues;
}

function checkConfig(doc, issues) {
  const { theme, transition } = doc.config;
  if (theme && !fs.existsSync(path.join(ANNA_DIR, "css", "theme", `${theme}.css`))) {
    const themes = fs
      .readdirSync(path.join(ANNA_DIR, "css", "theme"))
      .filter((f) => f.endsWith(".css"))
      .map((f) => f.replace(/\.css$/, ""));
    issues.push({
      severity: "error",
      line: null,
      slide: null,
      kind: "frontmatter",
      message: `Unknown theme "${theme}". Available: ${themes.join(", ")}.`,
    });
  }
  if (transition && !TRANSITIONS.includes(transition)) {
    issues.push({
      severity: "warning",
      line: null,
      slide: null,
      kind: "frontmatter",
      message: `Unknown transition "${transition}". Use one of: ${TRANSITIONS.join(", ")}.`,
    });
  }
}

function checkComponents(doc, add) {
  const markerRe = /<!--\s*@([\w-]+)(?:\s*:\s*([\w-]+))?([^]*?)-->/g;
  const defined = new Set();
  const uses = [];
  let open = null;
  let m;

  // Markers inside code blocks are still expanded by the generator
  for (const b of doc.blocks) {
    const inner = b.code.match(/<!--\s*@(columns|comparison|timeline|quote|stats|cards|image-text|icon-list|component|use)\b/);
    if (inner) {
      add(
        "warning",
        b.pos,
        "component",
        `"<!-- @${inner[1]}" inside a code block is still expanded by the generator, so the code will not show as written.`,
      );
    }
  }

  while ((m = markerRe.exec(doc.masked)) !== null) {
    const name = m[1];
    const pos = m.index;

    if (name === "end") {
      if (!open) add("error", pos, "component", "<!-- @end --> without an opening component.");
      else open = null;
      continue;
    }
    if (name === "use") {
      if (!m[2]) add("error", pos, "component", "<!-- @use --> needs a name: <!-- @use: NAME -->.");
      else uses.push({ name: m[2], pos });
      continue;
    }
    if (SEPARATORS[name]) {
      if (!open || open.name !== SEPARATORS[name]) {
        add("warning", pos, "component", `<!-- @${name} --> only works inside <!-- @${SEPARATORS[name]} -->.`);
      } else {
        open.separators++;
      }
      continue;
    }
    if (BLOCK_COMPONENTS.includes(name)) {
      if (open) {
        add(
          "error",
          open.pos,
          "component",
          `<!-- @${open.name} --> is not closed with <!-- @end --> before the next component.`,
        );
      }
      if (name === "component") {
        if (!m[2]) add("error", pos, "component", "<!-- @component --> needs a name: <!-- @component: NAME -->.");
        else defined.add(m[2]);
      }
      open = { name, pos, end: m.index + m[0].length, separators: 0 };
      const closeAt = doc.masked.indexOf("@end", open.end);
      checkComponentBody(doc, add, open, closeAt);
      continue;
    }
    // Not a component marker we know: probably a typo
    add("warning", pos, "component", `Unknown component "@${name}".`);
  }

  if (open) {
    add("error", open.pos, "component", `<!-- @${open.name} --> is never closed with <!-- @end -->.`);
  }

  for (const u of uses) {
    if (!defined.has(u.name)) {
      add("error", u.pos, "component", `<!-- @use: ${u.name} --> refers to a component that is not defined with <!-- @component: ${u.name} -->.`);
    }
  }
}

function checkComponentBody(doc, add, open, closeAt) {
  if (closeAt === -1) return;
  const inner = doc.masked.slice(open.end, doc.masked.lastIndexOf("<!--", closeAt));
  const itemLines = inner
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[-*]\s/.test(l));

  if (open.name === "stats") {
    for (const l of itemLines) {
      if (!l.includes("|")) {
        add("warning", open.pos, "component", `@stats item "${l}" has no "|": use "- VALUE | LABEL".`);
      }
    }
  }
  if (open.name === "icon-list") {
    for (const l of itemLines) {
      if (!l.includes("|")) {
        add("warning", open.pos, "component", `@icon-list item "${l}" has no "|": use "- ICON | TITLE | DESCRIPTION".`);
      }
    }
  }
  if (open.name === "comparison" && !/<!--\s*@vs\s*-->/.test(inner)) {
    add("warning", open.pos, "component", "@comparison has no <!-- @vs -->, so the second column will be empty.");
  }
  if (open.name === "image-text") {
    const attrs = doc.masked.slice(open.pos, open.end);
    if (!/\bsrc\s*=/.test(attrs)) {
      add("warning", open.pos, "component", '@image-text has no src="...".');
    }
  }
}

function checkMedia(doc, add) {
  const refs = [];
  const push = (ref, pos) => refs.push({ ref, pos });
  let m;

  const mdImg = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
  while ((m = mdImg.exec(doc.masked)) !== null) push(m[1], m.index);

  const htmlSrc = /<(?:img|video|audio|source)\b[^>]*?\s(?:src|poster)=["']([^"']+)["']/gi;
  while ((m = htmlSrc.exec(doc.masked)) !== null) push(m[1], m.index);

  const slideAttr = /<!--\s*\.slide:([^]*?)-->/g;
  while ((m = slideAttr.exec(doc.masked)) !== null) {
    const bg = m[1].match(/data-background(?:-image|-video)?=["']?([^"'\s]+)/g) || [];
    for (const attr of bg) {
      const ref = attr.replace(/^[^=]+=["']?/, "");
      // data-background may also be a color
      if (/\.[a-z0-9]{2,5}([?#].*)?$/i.test(ref)) push(ref, m.index);
    }
  }

  const imageText = /<!--\s*@image-text\b[^>]*?\bsrc=["']([^"']+)["']/g;
  while ((m = imageText.exec(doc.masked)) !== null) push(m[1], m.index);

  for (const { ref, pos } of refs) {
    if (/^(https?:)?\/\//i.test(ref) || ref.startsWith("data:") || ref.startsWith("#") || ref.startsWith("/")) {
      continue;
    }
    let decoded = ref;
    try {
      decoded = decodeURI(ref);
    } catch {
      // keep as-is
    }
    const target = path.resolve(doc.dir, decoded.split(/[?#]/)[0]);
    if (!fs.existsSync(target)) {
      add("error", pos, "image", `File not found: ${ref}`);
    }
  }
}

function checkBlocks(doc, add) {
  const stepGroups = new Map();

  for (const b of doc.blocks) {
    if (b.kind === "playground") {
      if (b.mode === "multi") {
        if (b.parts.js.code.trim()) checkJsSyntax(b.parts.js.code, b.parts.js.line, b, add);
      } else if (b.lang === "javascript") {
        checkJsSyntax(b.code, b.codeLine, b, add);
      } else if (!["html", "css"].includes(b.lang)) {
        add("warning", b.pos, "playground", `Unknown playground language "${b.lang}"; the block is shown as plain code. Use javascript, html, css, multi or step.`);
      }
      if (b.mode === "step") {
        if (!stepGroups.has(b.group)) stepGroups.set(b.group, []);
        stepGroups.get(b.group).push(b);
      }
    }

    if (b.kind === "poll") {
      const question = b.info.replace(/^poll\s*/, "").trim();
      const options = b.code.split("\n").filter((l) => l.trim());
      if (!question) add("warning", b.pos, "poll", "Poll has no question: ```poll What do you think?");
      if (options.length < 2) add("warning", b.pos, "poll", `Poll has ${options.length} option(s); it needs at least 2.`);
    }

    if (b.kind === "mermaid" && !b.code.trim()) {
      add("error", b.pos, "mermaid", "Empty Mermaid diagram.");
    }
  }

  for (const [group, steps] of stepGroups) {
    const label = group ? ` "${group}"` : "";
    steps.forEach((b, i) => {
      if (b.step !== i + 1) {
        add(
          "warning",
          b.pos,
          "playground",
          `Step group${label}: expected step ${i + 1} here but found step ${b.step}. Diffs are computed against the previous step.`,
        );
      }
    });
  }
}

/**
 * Parse (never run) the code the way the playground runs it: eval() of a
 * script. Returns nothing; reports a SyntaxError with its line in the .md.
 */
function checkJsSyntax(code, firstLine, block, add) {
  const filename = "anna-verify-playground.js";
  try {
    new vm.Script(code, { filename });
  } catch (err) {
    if (!(err instanceof SyntaxError) && err.name !== "SyntaxError") return;
    const lineMatch = String(err.stack).match(new RegExp(filename.replace(/\./g, "\\.") + ":(\\d+)"));
    const line = lineMatch ? firstLine + parseInt(lineMatch[1], 10) - 1 : block.line;
    add("error", block.pos, "playground", `SyntaxError: ${err.message}`, line);
  }
}

// --- Browser checks ---

function loadPuppeteer() {
  const tryLoad = (name) => {
    try {
      return require(require.resolve(name, { paths: [process.cwd(), __dirname] }));
    } catch {
      return null;
    }
  };
  const full = tryLoad("puppeteer");
  if (full) return { launch: (o) => full.launch(o), launchOptions: { headless: true } };

  const executablePath =
    process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH;
  const core = executablePath && tryLoad("puppeteer-core");
  if (core) {
    return {
      launch: (o) => core.launch(o),
      launchOptions: { headless: true, executablePath },
    };
  }
  return null;
}

async function browserChecks(browser, doc, opts) {
  const issues = [];
  const { build } = require("./generate");

  // Build into the temp dir with absolute asset URLs. Relative images will
  // not resolve there; they are covered by the static check instead.
  const tmp = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "anna-verify-")),
    "deck.html",
  );
  let html = build(doc.file, {
    annaRoot: pathToFileURL(ANNA_DIR).href,
    offline: fs.existsSync(MERMAID_LOCAL_PATH),
  });
  html = html
    // We run playgrounds ourselves, one iframe each
    .replace(/<div class="playground"/g, '<div class="playground" data-autorun="false"')
    // Expose the ESM import so we can call mermaid.parse()
    .replace(/mermaid\.initialize\(\{ startOnLoad/, "window.mermaid = mermaid; mermaid.initialize({ startOnLoad");
  fs.writeFileSync(tmp, html, "utf-8");

  const page = await browser.newPage();
  const loadErrors = [];
  const failedFiles = new Set();
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  page.on("pageerror", (err) => loadErrors.push(err.message));
  page.on("requestfailed", (req) => {
    const url = req.url();
    if (!url.startsWith("file:")) return;
    const file = path.resolve(decodeURIComponent(new URL(url).pathname));
    // Only Anna's own files: a missing one means a broken install. A bad
    // theme name is already reported by the static check.
    if (file.startsWith(ANNA_DIR + path.sep) && !file.startsWith(path.join(ANNA_DIR, "css", "theme") + path.sep)) {
      failedFiles.add(path.relative(ANNA_DIR, file));
    }
  });

  try {
    await page.goto(pathToFileURL(tmp).href, { waitUntil: "load", timeout: 30000 });
    await page
      .waitForFunction(() => window.Anna && Anna.isReady && Anna.isReady(), { timeout: 10000 })
      .catch(() => loadErrors.push("Anna.js did not finish starting within 10 seconds."));

    for (const msg of loadErrors) {
      issues.push({ severity: "error", line: null, slide: null, kind: "page", message: `Error while loading the deck: ${msg}` });
    }
    for (const file of failedFiles) {
      issues.push({ severity: "error", line: null, slide: null, kind: "page", message: `Anna.js file missing from the installation: ${file}` });
    }

    const playgrounds = await runPlaygrounds(page, doc, opts.wait);
    issues.push(...playgrounds.issues);

    const mermaid = playgrounds.hung
      ? { checked: 0, issues: [] }
      : await checkMermaid(page, doc);
    issues.push(...mermaid.issues);

    return { ran: playgrounds.ran, mermaidChecked: mermaid.checked, issues };
  } finally {
    // A hanging page may not close cleanly; the browser is closed anyway
    await Promise.race([page.close().catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}

// A playground that blocks longer than this is reported as hanging.
const PLAYGROUND_TIMEOUT_MS = 5000;

async function runPlaygrounds(page, doc, wait) {
  const jobs = doc.blocks
    .filter((b) => b.kind === "playground" && (b.mode === "multi" || b.lang !== "css"))
    .map((b, i) => ({
      id: i,
      type: b.mode === "multi" ? "multi" : b.lang === "html" ? "html" : "js",
      code: b.code,
      js: b.parts ? b.parts.js.code : "",
      html: b.parts ? b.parts.html.code : "",
      css: b.parts ? b.parts.css.code : "",
      block: b,
    }));
  if (jobs.length === 0) return { ran: 0, issues: [], hung: false };

  await page.evaluate(() => {
    window.__annaVerifyResults = {};
    window.__annaVerify = (id, message) => {
      (window.__annaVerifyResults[id] = window.__annaVerifyResults[id] || []).push(message);
    };
  });

  const issues = [];
  let ran = 0;

  // One block at a time, so a hanging block can be named
  for (const job of jobs) {
    const { block, ...payload } = job;
    const write = page.evaluate((job) => {
      const hook =
        "<script>(function(){var id=" + job.id + ";" +
        "window.onerror=function(m,s,l,c,e){parent.__annaVerify(id,(e&&e.toString())||m);};" +
        "window.addEventListener('unhandledrejection',function(ev){var r=ev.reason;parent.__annaVerify(id,'Unhandled promise rejection: '+(r&&r.toString?r.toString():String(r)));});" +
        "window.alert=window.confirm=window.prompt=function(){};" +
        "})();<\/script>";
      const safe = (s) => s.replace(/<\/script/gi, "<\\/script");
      let content;
      if (job.type === "js") {
        // Same as the playground: eval() of the whole block
        content = hook + "<script>try{eval(" + JSON.stringify(job.code).replace(/</g, "\\u003c") +
          ")}catch(e){parent.__annaVerify(" + job.id + ",e.toString())}<\/script>";
      } else if (job.type === "html") {
        content = hook + job.code;
      } else {
        content = hook + "<style>" + job.css + "</style>" + job.html + "<script>" + safe(job.js) + "<\/script>";
      }
      const iframe = document.createElement("iframe");
      iframe.style.cssText = "position:absolute;left:-9999px;width:800px;height:600px";
      document.body.appendChild(iframe);
      const d = iframe.contentDocument;
      d.open();
      d.write("<!doctype html><html><head><meta charset='utf-8'></head><body>" + content + "</body></html>");
      d.close();
      return true;
    }, payload);

    const finished = await Promise.race([
      write,
      new Promise((resolve) => setTimeout(() => resolve(false), PLAYGROUND_TIMEOUT_MS)),
    ]);
    ran++;
    if (!finished) {
      write.catch(() => {});
      issues.push({
        severity: "error",
        line: block.line,
        slide: block.slide,
        kind: "playground",
        message: `Did not finish within ${PLAYGROUND_TIMEOUT_MS / 1000} seconds (an infinite loop?). Remaining browser checks were skipped.`,
      });
      return { ran, issues, hung: true };
    }
  }

  // Give timers and promises a moment to fail
  await new Promise((r) => setTimeout(r, wait));
  const results = await page.evaluate(() => window.__annaVerifyResults);

  for (const job of jobs) {
    for (const message of [...new Set(results[job.id] || [])]) {
      // Syntax errors are already reported by the static check
      if (/^SyntaxError/.test(message) && job.type === "js") continue;
      issues.push({
        severity: "error",
        line: job.block.line,
        slide: job.block.slide,
        kind: "playground",
        message: `Runtime error: ${message}`,
      });
    }
  }
  return { ran, issues, hung: false };
}

async function checkMermaid(page, doc) {
  const diagrams = doc.blocks.filter((b) => b.kind === "mermaid" && b.code.trim());
  if (diagrams.length === 0) return { checked: 0, issues: [] };

  const loaded = await page
    .waitForFunction(() => window.mermaid && typeof window.mermaid.parse === "function", { timeout: 15000 })
    .then(() => true)
    .catch(() => false);

  if (!loaded) {
    return {
      checked: 0,
      issues: [
        {
          severity: "warning",
          line: diagrams[0].line,
          slide: diagrams[0].slide,
          kind: "mermaid",
          message: `Mermaid could not be loaded (no network?), so ${diagrams.length} diagram(s) were not checked. Run "anna generate <file> --offline" once to cache Mermaid locally.`,
        },
      ],
    };
  }

  const results = await page.evaluate(async (sources) => {
    const out = [];
    for (const src of sources) {
      try {
        await window.mermaid.parse(src);
        out.push(null);
      } catch (err) {
        out.push(String((err && (err.message || err.str)) || err));
      }
    }
    return out;
  }, diagrams.map((d) => d.code.trim()));

  const issues = [];
  results.forEach((message, i) => {
    if (!message) return;
    const d = diagrams[i];
    // "Parse error on line 4: ... Expecting 'A', 'B', got 'EOF'"
    const lineMatch = message.match(/on line (\d+)/);
    const got = message.match(/got '([^']+)'/);
    const lastLine = d.codeLine + d.code.trim().split("\n").length - 1;
    const line = lineMatch
      ? Math.min(d.codeLine + parseInt(lineMatch[1], 10) - 1, lastLine)
      : d.line;
    const text = lineMatch
      ? `Syntax error in diagram${got ? ` (unexpected ${got[1] === "EOF" ? "end of diagram" : `'${got[1]}'`})` : ""}`
      : message.split("\n")[0].slice(0, 200);
    issues.push({ severity: "error", line, slide: d.slide, kind: "mermaid", message: text });
  });
  return { checked: diagrams.length, issues };
}

// --- Output ---

function count(issues, severity) {
  return issues.filter((i) => i.severity === severity).length;
}

function printResults(results, errors, warnings) {
  for (const r of results) {
    console.log(`\n  ${r.file}  (${r.stats.slides} slides, ${r.stats.playgrounds} playgrounds, ${r.stats.mermaid} diagrams)`);
    for (const i of r.issues) {
      const icon = i.severity === "error" ? "✗" : "⚠";
      const where = i.line ? `${r.file}:${i.line}` : r.file;
      const slide = i.slide ? `  slide ${i.slide}` : "";
      console.log(`  ${icon} ${where}${slide}  [${i.kind}] ${i.message}`);
    }
    if (r.browser && r.browser.skipped) {
      console.log(`  - ${r.browser.skipped}`);
    } else if (r.browser) {
      console.log(`  - Browser: ran ${r.browser.ran} playground(s), parsed ${r.browser.mermaidChecked} diagram(s)`);
    }
    if (r.issues.length === 0) console.log("  ✓ No problems found");
  }
  const summary = `${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}`;
  console.log(`\n  ${errors ? "✗" : "✓"} ${summary}\n`);
}

module.exports = { run, parseDocument, staticChecks, verifyFiles };
