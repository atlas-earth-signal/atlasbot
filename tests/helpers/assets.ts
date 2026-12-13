// ==========================================
// 🗂️ 地図素材の有無によるテスト skip の共通判定
// ==========================================
// 素材（assets/fonts・assets/osmstyle・assets/world）は容量の
// ため別途配置する運用で、無い環境では素材依存のテストだけを
// 理由付きで skip する（取得手順は docs/assets.md）。素材が
// 揃った環境では全件実行される。
import {assetAvailability} from '../../src/platform/assets.js';

const availability = assetAvailability();

const reason = (what: string): string =>
  `map assets missing (${what}); see docs/assets.md`;

export const skipWithoutOsmstyle: string | false = availability.osmstyle
  ? false
  : reason('assets/osmstyle');
export const skipWithoutWorld: string | false = availability.world
  ? false
  : reason('assets/world');
export const skipWithoutFonts: string | false = availability.fonts
  ? false
  : reason('assets/fonts');
export const skipWithoutMapAssets: string | false =
  availability.osmstyle && availability.world && availability.fonts
    ? false
    : reason('assets/fonts + assets/osmstyle + assets/world');
