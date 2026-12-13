// ==========================================
// 📝 同梱フォントの登録
// ==========================================
// 📝 同梱フォント（BIZ UDPGothic＋Noto Sans JP）の登録。
// 稼働先のサーバーには日本語フォントが無いため、"sans-serif" 指定
// では地図上の日本語がすべて豆腐（□）になる。同梱フォントを明示
// 登録してから使う。
// 🗾 地図の主フォントは BIZ UDPGothic（モリサワ／タイプバンクの
// UD 書体。誤読しにくい字形で小さいラベル向き。）。
// BIZ UDPGothic に無い字は Noto Sans JP へ落とし、さらに繁体字の
// 地名（台湾の観測点・震源地名など）には Noto Sans JP に無い字
// （鄉 U+9109 など）があるため、フォールバックとして Noto Sans TC
// も登録し、キャンバスのフォントスタックは
// "BIZ UDPGothic", "Noto Sans JP", "Noto Sans TC" の順で使う
// （TC フォールバックは ）。
// データ側の地名は翻字しない（正確な表記をそのまま描く）。
// - BIZ UDPGothic の入手元: googlefonts/morisawa-biz-ud-gothic
//   （v1.051、fonts/ttf の TTF）
// - Noto Sans TC の入手元: Google Fonts（fonts.googleapis.com の
//   css2 API が返す fonts.gstatic.com の TTF、v40）
// - ライセンス: いずれも SIL Open Font License 1.1
//   （BIZ UDPGothic は assets/fonts/OFL-BIZ-UDPGothic.txt、
//   Noto は assets/fonts/OFL.txt）
// パスはこのモジュールファイルの位置（import.meta.url）から
// リポジトリルート基準で解決する（process.cwd() は起動方法に
// 依存して壊れるため使わない）。
// 登録に失敗しても例外は投げず、sans-serif フォールバックで描画を
// 継続する（画像生成を止めない方針）。
import {GlobalFonts} from '@napi-rs/canvas';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {assetPath} from '../platform/assets.js';

export const FONT_FAMILY_UD = 'BIZ UDPGothic';
export const FONT_FAMILY = 'Noto Sans JP';
export const FONT_FAMILY_TC = 'Noto Sans TC';

// 📚 キャンバス用のフォントスタック（UD 本体＋JP／TC フォールバック）
export const FONT_STACK = `"${FONT_FAMILY_UD}", "${FONT_FAMILY}", "${FONT_FAMILY_TC}"`;

// 📁 同梱フォントの置き場所を解決する（配置は
// src/platform/assets.ts、取得手順は docs/assets.md）。
// どれか1つでも TTF があればそのディレクトリを使い、無い
// フォントは登録を省いて sans-serif へ倒す
export function bundledFontsDir(): string | null {
  const dir = assetPath('fonts');
  const candidates = [
    'BIZUDPGothic-Regular.ttf',
    'NotoSansJP-Regular.ttf',
    'NotoSansTC-Regular.ttf',
  ];
  return candidates.some(f => existsSync(join(dir, f))) ? dir : null;
}

// ------------------------------------------
// 📝 同梱フォントの登録
// ------------------------------------------
// 📌 同梱フォント（BIZ UDPGothic＋Noto Sans JP＋Noto Sans TC）を登録する
function registerBundledFonts(): boolean {
  try {
    const dir = bundledFontsDir();
    if (!dir) return false;
    // 🗾 主フォント（BIZ UDPGothic）。ファイルが無い環境では登録せず、
    // Noto Sans JP へ倒して描画を継続する
    const udRegular = join(dir, 'BIZUDPGothic-Regular.ttf');
    let udKey: ReturnType<typeof GlobalFonts.registerFromPath> = null;
    if (existsSync(udRegular)) {
      udKey = GlobalFonts.registerFromPath(udRegular, FONT_FAMILY_UD);
      const udBold = join(dir, 'BIZUDPGothic-Bold.ttf');
      if (existsSync(udBold))
        GlobalFonts.registerFromPath(udBold, FONT_FAMILY_UD);
    }
    const regular = join(dir, 'NotoSansJP-Regular.ttf');
    const bold = join(dir, 'NotoSansJP-Bold.ttf');
    let key: ReturnType<typeof GlobalFonts.registerFromPath> = null;
    if (existsSync(regular)) {
      key = GlobalFonts.registerFromPath(regular, FONT_FAMILY);
      if (existsSync(bold)) GlobalFonts.registerFromPath(bold, FONT_FAMILY);
    }
    // 🌏 繁体字フォールバック。ファイルが無い環境では登録しない
    // （その場合は JP のみで描画を継続する）
    const tcRegular = join(dir, 'NotoSansTC-Regular.ttf');
    if (existsSync(tcRegular)) {
      GlobalFonts.registerFromPath(tcRegular, FONT_FAMILY_TC);
      const tcBold = join(dir, 'NotoSansTC-Bold.ttf');
      if (existsSync(tcBold))
        GlobalFonts.registerFromPath(tcBold, FONT_FAMILY_TC);
    }
    return (udKey ?? key) !== null;
  } catch {
    // ⚠️ 登録失敗時はフォールバックで描画継続
  }
  return false;
}

const BUNDLED_FONT_REGISTERED = registerBundledFonts();

/** 📌 主フォント（BIZ UDPGothic）が登録できたか。テスト・診断用。 */
export function isPrimaryFontRegistered(): boolean {
  return GlobalFonts.has(FONT_FAMILY_UD);
}

/** 📌 同梱フォント（Noto Sans JP）が登録できたか。テスト・診断用。 */
export function isBundledFontRegistered(): boolean {
  return BUNDLED_FONT_REGISTERED && GlobalFonts.has(FONT_FAMILY);
}

/** 📌 繁体字フォールバック（Noto Sans TC）が登録できたか。テスト・診断用。 */
export function isFallbackFontRegistered(): boolean {
  return GlobalFonts.has(FONT_FAMILY_TC);
}
