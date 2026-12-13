// Public-readiness scan: fail if personal infrastructure data or
// secrets leak into the repository.
//
// Checks (text files only; node_modules/dist/.git/data and the
// binary golden images / public-data fixture excerpts excluded):
//   1. Discord webhook URLs with a real-looking token part
//   2. Discord bot token / GitHub token shapes, private keys
//   3. Snowflake-like IDs (17-20 digits) outside the allowlist.
//      Test fixtures must use obviously fake IDs (111...); public
//      disaster-event fixtures under tests/golden/fixtures and
//      tests/fixtures are public master/event excerpts (no personal
//      data) and are excluded by directory, documented in
//      DESIGN.md.
//   4. Personal infrastructure names / non-loopback IPv4 literals
//      in src/ (docs may mention loopback examples only).
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "data"]);
const SKIP_PREFIXES = ["tests/golden/fixtures/", "tests/fixtures/", "assets/"];
const TEXT_EXT = /\.(ts|js|mjs|cjs|json|md|yml|yaml|sh|bat|example|service|txt)$/;

// Snowflake-shaped strings that are known fake fixtures.
const SNOWFLAKE_ALLOWED = [
  /^1{17,20}$/, // 111... fake IDs
  /^10{15}\d{2}$/,
  /^1234567890\d{8}$/,
];

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (TEXT_EXT.test(entry) || entry === ".env.example" || entry === ".gitignore") yield path;
  }
}

const problems = [];
function scanLine(line, at, rel) {
  if (/discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{20,}/.test(line)) {
    problems.push(`${at}: Discord webhook URL with token`);
  }
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(line)) {
    problems.push(`${at}: private key material`);
  }
  if (/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|github_pat_[A-Za-z0-9_]{20,}/.test(line)) {
    problems.push(`${at}: GitHub token shape`);
  }
  if (/\b[\w-]{24,}\.[\w-]{6}\.[\w-]{27,}\b/.test(line) && !line.includes("example")) {
    problems.push(`${at}: Discord bot token shape`);
  }
  if (/\btailscale\b|\bconoha\b|\.ts\.net\b/i.test(line)) {
    problems.push(`${at}: personal infrastructure name`);
  }
  if (/\b(?:mabu|minase)\b/.test(line)) {
    problems.push(`${at}: personal host name`);
  }
  for (const match of line.matchAll(/\b\d{17,20}\b/g)) {
    if (!SNOWFLAKE_ALLOWED.some((pattern) => pattern.test(match[0]))) {
      problems.push(`${at}: snowflake-like ID ${match[0]} (parameterize or use a fake fixture ID)`);
    }
  }
  if (rel.startsWith("src/")) {
    for (const match of line.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)) {
      if (!match[0].startsWith("127.") && match[0] !== "0.0.0.0") {
        problems.push(`${at}: non-loopback IPv4 ${match[0]}`);
      }
    }
  }
}

for (const file of walk(root)) {
  const rel = relative(root, file).split(sep).join("/");
  if (rel === "package-lock.json" || rel === "scripts/check-public.mjs") continue;
  if (SKIP_PREFIXES.some((p) => rel.startsWith(p))) continue;
  if (rel === "tests/fixtures/command-definitions.json") continue;
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, index) => scanLine(line, `${rel}:${index + 1}`, rel));
}

// History mode (--history) additionally scans every added line in the
// history reachable from HEAD, for material removed from the working
// tree but still present in the current branch history. It deliberately
// does not scan other refs: archive branches/tags outside the
// current branch are not part of what CI publishes.
if (process.argv.includes("--history")) {
  const patch = execFileSync(
    "git",
    ["log", "HEAD", "-p", "-U0", "--", ".", ":!package-lock.json", ":!tests/golden", ":!tests/fixtures"],
    { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  let commit = "?";
  let file = "";
  for (const line of patch.split("\n")) {
    if (line.startsWith("commit ")) commit = line.slice(7, 14);
    if (line.startsWith("+++ b/")) file = line.slice(6);
    if (!line.startsWith("+") || line.startsWith("+++")) continue;
    if (file === "scripts/check-public.mjs") continue;
    scanLine(line.slice(1), `history@${commit}:${file}`, file);
  }
}

if (problems.length > 0) {
  console.error(`Public-readiness problems (${problems.length}):`);
  for (const p of problems.slice(0, 100)) console.error(`  ${p}`);
  process.exit(1);
}
console.log("Public-readiness scan OK");
