// ==========================================
// 🌍 国外地震の地域分類
// ==========================================
// 📌 震源の緯度経度から大まかな地域名を引くための分類。
// この表が唯一の正本。アメリカ枠は日付変更線をまたぐ
// （アリューシャン列島の正経度側）。ATLAS が取り込む4地域
// （カムチャツカ・千島／台湾／フィリピン／インドネシア）を
// 広い大陸の枠より先に判定する。
// 📌 これは表示用の粗い近似であり、地理的な厳密さは持たない。
// 国外地震の通知で「どのあたりの地震か」を伝えるためだけに使う
// 。

export type RegionId =
  | 'kamchatka-kuril'
  | 'taiwan'
  | 'philippines'
  | 'indonesia'
  | 'asia'
  | 'oceania'
  | 'pacific'
  | 'americas'
  | 'europe'
  | 'africa'
  | 'other';

export const REGION_IDS: readonly RegionId[] = [
  'kamchatka-kuril',
  'taiwan',
  'philippines',
  'indonesia',
  'asia',
  'oceania',
  'pacific',
  'americas',
  'europe',
  'africa',
  'other',
];

// 📝 地域の日本語表示名
export const REGION_LABELS: Record<RegionId, string> = {
  'kamchatka-kuril': 'カムチャツカ・千島列島',
  taiwan: '台湾',
  philippines: 'フィリピン',
  indonesia: 'インドネシア',
  asia: 'アジア（その他）',
  oceania: 'オセアニア',
  pacific: '太平洋',
  americas: 'アメリカ',
  europe: 'ヨーロッパ',
  africa: 'アフリカ',
  other: 'その他',
};

// 📝 地域の英語表示名（英語プロファイル用。atlas-global の
// REGION_NAMES と同一）
export const REGION_NAMES_EN: Record<RegionId, string> = {
  'kamchatka-kuril': 'Kamchatka & Kuril Islands',
  taiwan: 'Taiwan',
  philippines: 'Philippines',
  indonesia: 'Indonesia',
  asia: 'Asia (other)',
  oceania: 'Oceania',
  pacific: 'Pacific Ocean',
  americas: 'Americas',
  europe: 'Europe',
  africa: 'Africa',
  other: 'Other',
};

interface Box {
  region: RegionId;
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

// 📦 枠は優先順（先に一致した方が勝つ）。atlas-global と同一
const BOXES: readonly Box[] = [
  {region: 'kamchatka-kuril', latMin: 41, latMax: 61, lonMin: 142, lonMax: 163},
  {region: 'taiwan', latMin: 20, latMax: 26.5, lonMin: 118, lonMax: 123.5},
  {region: 'philippines', latMin: 4, latMax: 19.5, lonMin: 116, lonMax: 127.5},
  {region: 'indonesia', latMin: -11, latMax: 6, lonMin: 94, lonMax: 141},
  // 🌎 アリューシャン列島は日付変更線をまたぐアラスカの列島で、
  // 西端（ニア諸島・ラット諸島）は正の経度（170〜180）にあり、
  // 負経度側のアメリカ枠では決して一致しない。その帯域だけを
  // アジア枠より先にアメリカとして拾う。緯度 62 より北は
  // チュクチ（アジア）のままにする
  {region: 'americas', latMin: 45, latMax: 62, lonMin: 170, lonMax: 180},
  {region: 'asia', latMin: 0, latMax: 80, lonMin: 60, lonMax: 180},
  {region: 'oceania', latMin: -50, latMax: 0, lonMin: 110, lonMax: 180},
  // 🌊 太平洋の開けた海域（180°より東の島嶼を含む）
  {region: 'pacific', latMin: -60, latMax: 10, lonMin: -180, lonMax: -120},
  // 🌎 経度の下限は -180（日付変更線）まで: アリューシャン列島の
  // 東側（アンドレアノフ諸島など -171〜-180）もアメリカに含める
  {region: 'americas', latMin: -60, latMax: 75, lonMin: -180, lonMax: -30},
  {region: 'europe', latMin: 35, latMax: 72, lonMin: -25, lonMax: 60},
  {region: 'africa', latMin: -35, latMax: 35, lonMin: -20, lonMax: 55},
];

function inBox(lat: number, lon: number, b: Box): boolean {
  return (
    lat >= b.latMin && lat <= b.latMax && lon >= b.lonMin && lon <= b.lonMax
  );
}

// 🌍 震源を分類する。座標が無ければ "other"
export function classifyRegion(
  lat: number | null,
  lon: number | null,
): RegionId {
  if (
    lat === null ||
    lon === null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon)
  )
    return 'other';
  for (const box of BOXES) {
    if (inBox(lat, lon, box)) return box.region;
  }
  // 🌊 残りの太平洋半球の開けた海域（日付変更線の東の北太平洋
  // など）も太平洋とする
  if (lon > 160 || lon < -120) return 'pacific';
  return 'other';
}

// 📝 震源座標から地域の日本語表示名を返す
export function regionLabel(lat: number | null, lon: number | null): string {
  return REGION_LABELS[classifyRegion(lat, lon)];
}
