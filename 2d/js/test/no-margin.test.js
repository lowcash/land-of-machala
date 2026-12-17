// Guard: the game UI has no margin (CSS, HTML and the JS that builds markup or style strings). Layout space is padding on
// the element and gap on its parent; scroll-margin is an anchor offset, not layout space, so it is not a match.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const MARGIN = /(^|[^\w-])margin(?:-[a-z]+)*\s*:/gi;

/** Every UI file under 2d/ (CSS, HTML, JS), without tests and vendored folders. */
function uiFiles(dir = ROOT, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "test" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) uiFiles(full, out);
    else if (/\.(css|html|js)$/.test(entry.name) && !entry.name.endsWith(".test.js")) out.push(full);
  }
  return out;
}

/** The text without CSS/JS block comments and JS line comments, so a comment about margins does not count. */
function codeOf(file, text) {
  const noBlocks = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  return path.extname(file) === ".js" ? noBlocks.replace(/^\s*\/\/.*$/gm, "") : noBlocks;
}

test("no margin in the game UI: CSS, HTML and inline style strings (scroll-margin is allowed)", () => {
  const offenders = [];
  for (const file of uiFiles()) {
    const text = codeOf(file, fs.readFileSync(file, "utf8"));
    for (const match of text.matchAll(MARGIN)) {
      const line = text.slice(0, match.index).split("\n").length;
      offenders.push(`${path.relative(ROOT, file)}:${line}`);
    }
  }
  assert.deepEqual(offenders, [], "margin is banned in the game UI: use padding on the element and gap on its parent");
});
