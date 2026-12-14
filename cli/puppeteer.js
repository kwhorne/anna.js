/**
 * Find Puppeteer for `anna export` and `anna verify`.
 *
 * Puppeteer is optional and not bundled. It is looked up in the current
 * project, next to Anna.js, and in the global npm folder, so
 * `npm install -g puppeteer` works even when Anna runs from a checkout.
 * puppeteer-core also works when PUPPETEER_EXECUTABLE_PATH (or
 * CHROME_PATH) points at a Chrome binary.
 */

const { execSync } = require("child_process");

let globalRoot;

function npmGlobalRoot() {
  if (globalRoot === undefined) {
    try {
      globalRoot = execSync("npm root -g", {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5000,
      }).trim();
    } catch {
      globalRoot = null;
    }
  }
  return globalRoot;
}

function tryLoad(name) {
  const resolveFrom = (paths) => {
    try {
      return require(require.resolve(name, { paths }));
    } catch {
      return null;
    }
  };
  const local = resolveFrom([process.cwd(), __dirname]);
  if (local) return local;
  const root = npmGlobalRoot();
  return root ? resolveFrom([root]) : null;
}

/**
 * @returns {{ launch: (opts?: object) => Promise<any> } | null}
 *   launch() starts a headless browser; null when Puppeteer is not found.
 */
function loadPuppeteer() {
  const full = tryLoad("puppeteer");
  if (full) {
    return { launch: (opts = {}) => full.launch({ headless: true, ...opts }) };
  }

  const executablePath =
    process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH;
  const core = executablePath && tryLoad("puppeteer-core");
  if (core) {
    return {
      launch: (opts = {}) =>
        core.launch({ headless: true, executablePath, ...opts }),
    };
  }
  return null;
}

module.exports = { loadPuppeteer };
