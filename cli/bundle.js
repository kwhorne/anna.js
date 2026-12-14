/**
 * Anna.js single-file bundler
 *
 * Turns the HTML produced by the generator into one self-contained file:
 * CSS, JavaScript, local fonts and local images are inlined, and the
 * original Markdown is embedded so `anna unpack` can recover it.
 *
 * The generator is run with ANNA_ROOT_TOKEN as its asset root, so every
 * framework asset reference is easy to find and resolve here.
 */

const fs = require("fs");
const path = require("path");

const ANNA_DIR = path.resolve(__dirname, "..");
const ANNA_ROOT_TOKEN = "__ANNA_ROOT__";

const MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
};

// Media larger than this triggers a size warning (inlined anyway).
const LARGE_ASSET_BYTES = 5 * 1024 * 1024;

const SOURCE_SCRIPT_RE =
  /<script type="text\/anna-markdown"[^>]*>([\s\S]*?)<\/script>/;

/**
 * Bundle generated HTML into a single file.
 *
 * @param {string} html      Output of build() with annaRoot = ANNA_ROOT_TOKEN
 * @param {object} opts
 * @param {string} opts.inputFile  The source .md file (embedded, and the
 *                                 base for relative image paths)
 * @param {boolean} opts.offline   Inline mermaid.js instead of using the CDN
 * @returns {{ html: string, warnings: string[] }}
 */
function bundle(html, opts) {
  const warnings = [];
  const baseDir = path.dirname(path.resolve(opts.inputFile));
  const remoteStyles = [];
  let hasNotes = false;

  // 1. Local media referenced by the slides (first, so inlined JS/CSS
  //    text is never scanned for src= attributes)
  html = inlineMedia(html, baseDir, warnings);

  // 2. Stylesheets → <style>, remote @imports hoisted to <link> tags
  html = html.replace(
    /<link rel="stylesheet" href="__ANNA_ROOT__\/([^"]+)">/g,
    (_, rel) => {
      const { css, remoteImports } = inlineCss(
        path.join(ANNA_DIR, rel),
        new Set(),
        warnings,
      );
      remoteStyles.push(...remoteImports);
      return `<style>/* ${rel} */\n${escapeStyle(css)}\n</style>`;
    },
  );
  const uniqueRemote = [...new Set(remoteStyles)];
  if (uniqueRemote.length) {
    const links = uniqueRemote
      .map((href) => `\t\t<link rel="stylesheet" href="${href}">`)
      .join("\n");
    html = html.replace(/(\t\t<style>)/, `${links}\n$1`);
  }

  // 3. Anna.initialize dependencies → inline scripts before the init call
  html = html.replace(
    /(\t\t<script>\n\t\t\tAnna\.initialize\(\{[\s\S]*?)dependencies: \[\n([\s\S]*?)\n\t+\]/,
    (_, before, list) => {
      const deps = [...list.matchAll(/src: '__ANNA_ROOT__\/([^']+)'/g)]
        .map((m) => m[1])
        .filter((rel) => {
          if (rel === "plugin/notes/notes.js") hasNotes = true;
          // highlight.js is ~480 KB: only ship it when there is code to color
          if (rel === "plugin/highlight/highlight.js") {
            return /<pre><code/.test(html);
          }
          return true;
        });
      const scripts = deps.map((rel) => inlineScriptFile(rel)).join("\n");
      return `${scripts}\n${before}dependencies: []`;
    },
  );

  // 4. Remaining framework <script src> tags (anna.js, plugins, mermaid)
  html = html.replace(
    /<script src="__ANNA_ROOT__\/([^"]+)"><\/script>/g,
    (_, rel) => inlineScriptFile(rel),
  );

  // 5. Speaker view: notes.html, with its own scripts inlined, opened as a blob
  if (hasNotes) {
    html = html.replace(
      /(\t\t<script>\n\t\t\tAnna\.initialize)/,
      `${notesScript()}\n$1`,
    );
  }

  if (html.includes(ANNA_ROOT_TOKEN)) {
    warnings.push(
      "Some Anna.js asset references could not be inlined; the file may not work on its own.",
    );
  }

  // 6. Original Markdown, recoverable with `anna unpack`
  const source = fs.readFileSync(opts.inputFile, "utf-8");
  const sourceTag =
    `\t\t<script type="text/anna-markdown" id="anna-source" data-filename="${escAttr(path.basename(opts.inputFile))}">` +
    `${encodeSource(source)}</script>\n`;
  html = html.replace(/(\t<\/body>)/, `${sourceTag}$1`);

  return { html, warnings };
}

// --- CSS ---

function inlineCss(file, seen, warnings) {
  const remoteImports = [];
  if (seen.has(file)) return { css: "", remoteImports };
  seen.add(file);

  const dir = path.dirname(file);
  let css = fs.readFileSync(file, "utf-8");

  css = css.replace(
    /@import\s+(?:url\(\s*)?["']?([^"')\s]+)["']?\s*\)?\s*;/g,
    (match, ref) => {
      if (isRemote(ref)) {
        remoteImports.push(ref.startsWith("//") ? "https:" + ref : ref);
        return "";
      }
      const target = path.resolve(dir, ref);
      if (!fs.existsSync(target)) {
        warnings.push(`CSS import not found: ${ref}`);
        return "";
      }
      const nested = inlineCss(target, seen, warnings);
      remoteImports.push(...nested.remoteImports);
      return nested.css;
    },
  );

  css = slimFontFaces(css);

  css = css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (match, quote, ref) => {
    if (isRemote(ref) || ref.startsWith("data:") || ref.startsWith("#")) {
      return match;
    }
    const clean = ref.split(/[?#]/)[0];
    const target = path.resolve(dir, clean);
    const dataUri = toDataUri(target);
    if (!dataUri) {
      warnings.push(`CSS asset not found: ${ref}`);
      return match;
    }
    return `url("${dataUri}")`;
  });

  return { css, remoteImports };
}

/**
 * Keep only woff2/woff sources in @font-face rules (every current browser
 * supports them), so EOT/TTF copies don't bloat the bundle.
 */
function slimFontFaces(css) {
  return css.replace(/@font-face\s*\{[^}]*\}/g, (block) => {
    const entries = [];
    for (const m of block.matchAll(/src:\s*([^;]+);/g)) {
      entries.push(...m[1].split(/,(?![^(]*\))/).map((s) => s.trim()));
    }
    const web = entries.filter((e) => /format\(\s*["']woff2?["']\s*\)/.test(e));
    if (web.length === 0) return block;
    let replaced = false;
    return block.replace(/\s*src:\s*[^;]+;/g, () => {
      if (replaced) return "";
      replaced = true;
      return `\n    src: ${web.join(",\n         ")};`;
    });
  });
}

// --- JavaScript ---

function inlineScriptFile(rel) {
  const code = fs.readFileSync(path.join(ANNA_DIR, rel), "utf-8");
  return inlineScript(code, rel);
}

/**
 * Inline a script safely. Raw inline text is used when it cannot confuse the
 * HTML parser; otherwise (an `<!--` sequence can switch the parser into its
 * "escaped" script states) the code goes into a base64 data: URI instead.
 */
function inlineScript(code, label) {
  if (/<!--/.test(code)) {
    const b64 = Buffer.from(code, "utf-8").toString("base64");
    return `\t\t<script src="data:text/javascript;base64,${b64}"></script>`;
  }
  const safe = code.replace(/<\/(script)/gi, "<\\/$1");
  return `\t\t<script>/* ${label} */\n${safe}\n</script>`;
}

function notesScript() {
  let notes = fs.readFileSync(
    path.join(ANNA_DIR, "plugin", "notes", "notes.html"),
    "utf-8",
  );
  notes = notes.replace(
    /<script src="\.\.\/\.\.\/([^"]+)"><\/script>/g,
    (_, rel) => inlineScriptFile(rel),
  );
  // JSON string with every "<" escaped: cannot end or confuse the <script>
  const literal = JSON.stringify(notes)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `\t\t<script>window.AnnaNotesHTML = ${literal};</script>`;
}

// --- Media ---

function inlineMedia(html, baseDir, warnings) {
  const replaceRef = (match, prefix, ref, suffix) => {
    if (isRemote(ref) || ref.startsWith("data:") || ref.startsWith("#")) {
      return match;
    }
    let decoded = ref.replace(/&amp;/g, "&");
    try {
      decoded = decodeURI(decoded);
    } catch {
      // keep as-is
    }
    const target = path.resolve(baseDir, decoded.split(/[?#]/)[0]);
    const dataUri = toDataUri(target, warnings);
    if (!dataUri) {
      warnings.push(`Image or media not found: ${ref}`);
      return match;
    }
    return `${prefix}${dataUri}${suffix}`;
  };

  html = html.replace(
    /(<(?:img|video|audio|source)\b[^>]*?\s(?:src|poster)=")([^"]+)(")/g,
    replaceRef,
  );
  html = html.replace(
    /(\sdata-background(?:-image|-video)?=")([^"]+)(")/g,
    (match, prefix, ref, suffix) => {
      // data-background may also be a color or gradient
      if (!/\.[a-z0-9]{2,5}([?#].*)?$/i.test(ref)) return match;
      return replaceRef(match, prefix, ref, suffix);
    },
  );
  return html;
}

function toDataUri(file, warnings) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  const mime =
    MIME_TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
  const data = fs.readFileSync(file);
  if (warnings && data.length > LARGE_ASSET_BYTES) {
    warnings.push(
      `Large file inlined (${(data.length / 1024 / 1024).toFixed(1)} MB): ${path.basename(file)}`,
    );
  }
  return `data:${mime};base64,${data.toString("base64")}`;
}

// --- Embedded Markdown source ---

/**
 * Make text safe inside <script type="text/anna-markdown">. Adds one
 * backslash after "<" (and any backslashes already there) in front of
 * "/script" and "!--"; decodeSource() removes exactly one, so the round
 * trip is lossless for any input.
 */
function encodeSource(text) {
  return text.replace(
    /<(\\*)(\/script|!--)/gi,
    (_, slashes, rest) => `<${slashes}\\${rest}`,
  );
}

function decodeSource(text) {
  return text.replace(
    /<(\\*)\\(\/script|!--)/gi,
    (_, slashes, rest) => `<${slashes}${rest}`,
  );
}

function extractSource(html) {
  const match = html.match(SOURCE_SCRIPT_RE);
  if (!match) return null;
  const nameMatch = match[0].match(/data-filename="([^"]*)"/);
  return {
    markdown: decodeSource(match[1]),
    filename: nameMatch ? unescAttr(nameMatch[1]) : null,
  };
}

// --- anna unpack ---

function runUnpack(args) {
  if (args.includes("--help") || args.includes("-h") || args.length === 0) {
    console.log(`
  Anna.js Unpack — recover the Markdown source from a bundled presentation

  Usage:
    anna unpack <slides.html> [output.md]

  Options:
    --force, -f    Overwrite the output file if it exists
    --help, -h     Show this help

  Works on files built with: anna generate <file.md> --bundle
		`);
    process.exit(0);
  }

  const force = args.includes("--force") || args.includes("-f");
  const fileArgs = args.filter((a) => !a.startsWith("-"));
  const inputFile = fileArgs[0];

  if (!fs.existsSync(inputFile)) {
    console.error(`  Error: File not found: ${inputFile}`);
    process.exit(1);
  }

  const source = extractSource(fs.readFileSync(inputFile, "utf-8"));
  if (!source) {
    console.error(
      `  Error: ${inputFile} has no embedded Markdown. Only files built with --bundle can be unpacked.`,
    );
    process.exit(1);
  }

  const outputFile =
    fileArgs[1] ||
    path.join(
      path.dirname(inputFile),
      source.filename || path.basename(inputFile).replace(/\.html?$/, "") + ".md",
    );

  if (fs.existsSync(outputFile) && !force) {
    console.error(
      `  Error: ${outputFile} already exists. Use --force to overwrite, or pass another output path.`,
    );
    process.exit(1);
  }

  fs.writeFileSync(outputFile, source.markdown, "utf-8");
  console.log(`  ✓ ${inputFile} → ${outputFile}`);
}

// --- Helpers ---

function isRemote(ref) {
  return /^(https?:)?\/\//i.test(ref);
}

function escapeStyle(css) {
  return css.replace(/<\/(style)/gi, "<\\/$1");
}

function escAttr(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function unescAttr(str) {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

module.exports = {
  ANNA_ROOT_TOKEN,
  bundle,
  runUnpack,
  extractSource,
  encodeSource,
  decodeSource,
};
