// ==========================================
// 台湾（CWA）地名の日本語表記への寄せ
// ==========================================
// CWA（台湾中央気象署）の震源地名・県市名は繁体字の原文で届くため、
// ATLAS（日本語プロファイル）の表示ではそのまま読めない。
// ここでは CWA 由来イベントに限って、表示文字列だけを日本の漢字と
// 日本語の書式へ寄せる。イベントデータ自体は書き換えない。
// ATLAS Global（英語プロファイル）はこのモジュールを使わない。

import type { QuakeEvent } from "./types.js";

// CWA 由来イベントかどうか。出典の判定（attribution.ts の
// quakeAgencyText）と同じく、統合済みの sources を優先し、
// 無ければ source を見る
export function isCwaEvent(e: Pick<QuakeEvent, "foreign" | "source" | "sources">): boolean {
  if (!e.foreign) return false;
  const ids = e.sources && e.sources.length > 0 ? e.sources : [e.source];
  return ids.includes("cwa");
}

// 繁体字→日本の漢字の置換表。CWA の実データ（県市名・郷鎮市区名・
// 震源地名）に実際に現れる字だけに限る:
// - 縣: 全県市名（花蓮縣・臺東縣・宜蘭縣など）
// - 臺: 臺北市・臺中市・臺南市・臺東縣・臺灣
// - 灣: 臺灣（東部海域・東南部海域の表記を含む）
// - 鄉: 郷鎮名（秀林鄉・卓溪鄉・太麻里鄉・古坑鄉など）
// - 區: 市区名（東山區・安南區・桃源區など）
// - 萬: 萬那杜（バヌアツの CWA 表記）・萬榮鄉
const CWA_CHAR_MAP: Record<string, string> = {
  "縣": "県",
  "臺": "台",
  "灣": "湾",
  "鄉": "郷",
  "區": "区",
  "萬": "万",
};

export function localizeCwaChars(text: string): string {
  return text.replace(/[縣臺灣鄉區萬]/g, (c) => CWA_CHAR_MAP[c] ?? c);
}

// CWA の震源地書式:
//   {県市}政府{方位} {距離} 公里（位於{郷鎮・海域}）
// 括弧は半角・全角の両形があり、数値の前後の空白数も一定しない
// （実データ: 「宜蘭縣政府東南方  3.7  公里 (位於宜蘭縣五結鄉)」、
// 「花蓮縣政府南南西方 88.7 公里（位於花蓮縣卓溪鄉）」）。
// 日本語の表示では「{県市}政府の{方位} {距離}km（{郷鎮・海域}）」
// へ整形する。書式に一致しない文字列（「花蓮縣政府東方海域」のような
// 距離を持たない形）は漢字の置換だけを行う
const CWA_EPICENTER_PATTERN =
  /^(.+政府)\s*(.+?)\s+([0-9]+(?:\.[0-9]+)?)\s*公里\s*[（(]\s*位於\s*(.+?)\s*[）)]$/;

export function localizeCwaHypocenter(name: string): string {
  const m = CWA_EPICENTER_PATTERN.exec(name.trim());
  if (!m) return localizeCwaChars(name);
  const [, base, direction, km, place] = m;
  return `${localizeCwaChars(base)}の${localizeCwaChars(direction)} ${km}km（${localizeCwaChars(place)}）`;
}

// イベントの震源地名を表示用に返す。CWA 由来でなければ原文のまま
export function displayHypocenter(e: QuakeEvent): string {
  return isCwaEvent(e) ? localizeCwaHypocenter(e.hypocenter) : e.hypocenter;
}

// 県市名（各地の最大震度の都道府県欄）を表示用に返す
export function displayPrefName(e: QuakeEvent, pref: string): string {
  return isCwaEvent(e) ? localizeCwaChars(pref) : pref;
}
