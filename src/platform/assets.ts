// ==========================================
// 🗂️ 地図素材（assets/）の配置解決
// ==========================================
// 📌 地図描画の素材は容量が大きいため、リポジトリに同梱される
// もの（assets/trenches.json）と、別途配置するもの
// （assets/fonts/・assets/osmstyle/・assets/world/）がある。
// 取得手順と配置先は docs/assets.md が正。
// 📌 素材が無い環境でも起動・描画は止まらない: 各ローダーは
// 欠落時に空データ／フォールバックフォントへ倒れる（下地が
// 海色＋重畳だけの地図になる）。本モジュールは配置先の解決と
// 有無の診断だけを担う。
import {existsSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

let overrideDir: string | null = null;
let cachedDir: string | null = null;

// 📌 設定（ATLASBOT_ASSETS_DIR）からの上書き。エントリポイントが
// 起動時に1回呼ぶ
export function setAssetsDir(dir: string | null): void {
  overrideDir = dir ? resolve(dir) : null;
  cachedDir = null;
}

// 📁 assets/ ディレクトリの絶対パスを解決する。
// 優先順: setAssetsDir > 環境変数 ATLASBOT_ASSETS_DIR >
// モジュール位置から遡って package.json のあるルート配下の assets/
// （src/ 実行でも dist/ 実行でも同じルートに当たる）
export function assetsDir(): string {
  if (cachedDir) return cachedDir;
  const envDir = process.env.ATLASBOT_ASSETS_DIR?.trim();
  if (overrideDir) {
    cachedDir = overrideDir;
  } else if (envDir) {
    cachedDir = resolve(envDir);
  } else {
    let dir = dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 8; i++) {
      if (existsSync(join(dir, 'package.json'))) break;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    cachedDir = join(dir, 'assets');
  }
  return cachedDir;
}

// 📁 assets/ 配下のパスを組み立てる
export function assetPath(...parts: string[]): string {
  return join(assetsDir(), ...parts);
}

export interface AssetAvailability {
  // 📝 同梱フォント（assets/fonts/ に TTF が1つでもあるか）
  fonts: boolean;
  // 🗺️ 簡易行政地図の下地データ（assets/osmstyle/index.json）
  osmstyle: boolean;
  // 🌍 世界概況図の国別ポリゴン（assets/world/countries-50m.json）
  world: boolean;
  // 🌋 海溝線（assets/trenches.json）
  trenches: boolean;
}

// 📊 素材の有無（起動時ログ・診断用）
export function assetAvailability(): AssetAvailability {
  return {
    fonts:
      existsSync(assetPath('fonts', 'BIZUDPGothic-Regular.ttf')) ||
      existsSync(assetPath('fonts', 'NotoSansJP-Regular.ttf')),
    osmstyle: existsSync(assetPath('osmstyle', 'index.json')),
    world: existsSync(assetPath('world', 'countries-50m.json')),
    trenches: existsSync(assetPath('trenches.json')),
  };
}

// 📝 起動時ログ用の1行要約。欠けている素材があれば取得手順の
// ドキュメントを案内する
export function describeAssets(): string {
  const a = assetAvailability();
  const parts = [
    `fonts=${a.fonts ? 'ok' : 'missing'}`,
    `osmstyle=${a.osmstyle ? 'ok' : 'missing'}`,
    `world=${a.world ? 'ok' : 'missing'}`,
    `trenches=${a.trenches ? 'ok' : 'missing'}`,
  ];
  const missing = !a.fonts || !a.osmstyle || !a.world || !a.trenches;
  return (
    `assets: ${parts.join(' ')} (${assetsDir()})` +
    (missing
      ? ' — 欠落分はフォールバック描画になります。取得手順は docs/assets.md'
      : '')
  );
}
