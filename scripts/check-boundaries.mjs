// ==========================================
// レイヤー間の import 境界検査
// ==========================================
// レイヤー構成（自レイヤーと下位レイヤーのみ import 可）:
//   discord  -> render, domain, platform, config   (discord.js を import できる唯一の層)
//   render   -> domain, platform, config           (@napi-rs/canvas を import できる唯一の層)
//   domain   -> platform, config
//   platform -> config
//   config   -> (src/ 内の他モジュールは import しない)
//
// src/index*.ts は配線ルートとして全レイヤーを import できる。
// テストは対象外（意図してレイヤーを束ねるため）。
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {dirname, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = join(root, 'src');

const ALLOWED = {
  config: ['config'],
  platform: ['platform', 'config'],
  domain: ['domain', 'platform', 'config'],
  render: ['render', 'domain', 'platform', 'config'],
  discord: ['discord', 'render', 'domain', 'platform', 'config'],
};

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (path.endsWith('.ts')) yield path;
  }
}

function layerOf(path) {
  const rel = relative(srcRoot, path);
  const [first] = rel.split(sep);
  return first in ALLOWED ? first : null; // src/index*.ts -> null
}

const violations = [];
for (const file of walk(srcRoot)) {
  const layer = layerOf(file);
  const text = readFileSync(file, 'utf8');
  // ------------------
  // 外部パッケージの境界
  // ------------------
  if (
    layer !== null &&
    layer !== 'discord' &&
    /from\s+["']discord\.js["']/.test(text)
  ) {
    violations.push(
      `${relative(root, file)} (${layer}) imports discord.js (discord layer only)`,
    );
  }
  if (
    layer !== null &&
    layer !== 'render' &&
    /from\s+["']@napi-rs\/canvas["']/.test(text)
  ) {
    violations.push(
      `${relative(root, file)} (${layer}) imports @napi-rs/canvas (render layer only)`,
    );
  }
  for (const match of text.matchAll(
    /(?:from\s+|import\s*\(\s*)["'](\.[^"']+)["']/g,
  )) {
    const target = resolve(dirname(file), match[1].replace(/\.js$/, '.ts'));
    if (!target.startsWith(srcRoot)) continue;
    const targetLayer = layerOf(target);
    if (targetLayer === null) {
      violations.push(
        `${relative(root, file)} imports a composition root (${match[1]})`,
      );
      continue;
    }
    if (layer === null) continue; // composition roots may import any layer
    if (!ALLOWED[layer].includes(targetLayer)) {
      violations.push(
        `${relative(root, file)} (${layer}) -> ${targetLayer} (${match[1]})`,
      );
    }
  }
}

if (violations.length > 0) {
  console.error(`Import boundary violations (${violations.length}):`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log('Import boundaries OK');
