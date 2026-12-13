// ==========================================
// 📚 津波予報区の代表座標の解決
// ==========================================
// 代表座標表は ATLAS マスターデータ（tsunami-zones）から引く。
// 名称の表記ゆれ（末尾の「沿岸」の有無）は、完全一致 → 「沿岸」を
// 外す → 「沿岸」を付ける、の順に正規化して吸収する。引けない
// 予報区は推測で置かず未解決として返す。
import type {TsunamiEvent} from '../../domain/types.js';

// 📌 ATLAS /v1/master/tsunami-zones の形式
export interface TsunamiZonesMaster {
  // 📦 予報区名 → 代表座標等の対応表
  zones: Record<
    string,
    {code: number; lat: number; lon: number; stations: number}
  >;
}

// 🌊 海岸線（ATLAS /v1/master/coastline の形式。線分列は [lon, lat] の列）
export interface CoastlineMaster {
  // 📦 予報区コード（文字列）→ { 名称, 海岸線の線分列 } の対応表。
  // キーは予報区名ではないため、名称から引く場合は
  // tsunamiZoneCode でコードへ変換すること。値も線分列そのもの
  // ではなく lines を持つオブジェクトであることに注意
  // （キー・値の両形式を取り違えると強調線が描かれない）
  zones: Record<string, {name: string; lines: [number, number][][]}>;
}

// ------------------------------------------
// 🌊 区分の順位・ラベル・色
// ------------------------------------------
// 🌊 区分の順位（大津波警報 > 津波警報 > 津波注意報 > 津波予報）
export function tsunamiGradeRank(grade: string): number {
  switch (grade) {
    case 'MajorWarning':
      return 3;
    case 'Warning':
      return 2;
    case 'Watch':
      return 1;
    default:
      return 0;
  }
}

// 📌 区域の区分の表示名。明示する4区分（大津波警報・津波警報・
// 津波注意報・津波予報）以外の値（ハブの閉じた区分語彙では
// "Unknown" のみ）は、Embed 側（embeds/tsunami.ts の
// tsunamiGradeLabel）と同じく「津波情報」とする。同じ
// "Unknown" を地図と Embed で食い違って読まないよう揃える
export function tsunamiAreaGradeLabel(grade: string): string {
  switch (grade) {
    case 'MajorWarning':
      return '大津波警報';
    case 'Warning':
      return '津波警報';
    case 'Watch':
      return '津波注意報';
    case 'Forecast':
      return '津波予報';
    default:
      return '津波情報';
  }
}

// 📌 区分のマーカー色（気象庁の配色に倣う）
export function tsunamiGradeColor(grade: string): string {
  switch (grade) {
    case 'MajorWarning':
      return '#8e24aa';
    case 'Warning':
      return '#e53935';
    case 'Watch':
      return '#fdd835';
    default:
      return '#1e88e5';
  }
}

// ------------------------------------------
// 📍 代表座標の解決
// ------------------------------------------
/** 予報区名（電文の表記）から代表座標を引く。引けなければ null。 */
export function tsunamiZoneCoord(
  zones: TsunamiZonesMaster['zones'],
  name: string,
): {lat: number; lon: number} | null {
  if (typeof name !== 'string') return null;
  const s = name.trim();
  if (s === '') return null;
  const direct = zones[s];
  if (direct && Number.isFinite(direct.lat) && Number.isFinite(direct.lon)) {
    return {lat: direct.lat, lon: direct.lon};
  }
  if (s.endsWith('沿岸')) {
    const stripped = zones[s.slice(0, -'沿岸'.length)];
    if (stripped) return {lat: stripped.lat, lon: stripped.lon};
  } else {
    const appended = zones[`${s}沿岸`];
    if (appended) return {lat: appended.lat, lon: appended.lon};
  }
  return null;
}

/**
 * 🌊 予報区名から予報区コードを引く（座標と同じ正規化規則）。
 * 海岸線マスター（coastline）はコードがキーのため、名称のまま
 * では引けず強調線が描かれない。
 * 引けない場合は null（推測で寄せない）。
 */
export function tsunamiZoneCode(
  zones: TsunamiZonesMaster['zones'],
  name: string,
): number | null {
  if (typeof name !== 'string') return null;
  const s = name.trim();
  if (s === '') return null;
  const direct = zones[s];
  if (direct) return direct.code;
  if (s.endsWith('沿岸')) {
    const stripped = zones[s.slice(0, -'沿岸'.length)];
    if (stripped) return stripped.code;
  } else {
    const appended = zones[`${s}沿岸`];
    if (appended) return appended.code;
  }
  return null;
}

export interface TsunamiAreaPoint {
  // 📝 予報区名
  name: string;
  // 🌊 津波の区分
  grade: string;
  // 📝 予想高さのラベル（無ければ null）
  maxHeightLabel: string | null;
  // 🕐 第1波到達予想時刻の表記 "HH:MM"（電文に無ければ null。
  // 津波予報級の区域には到達予想自体が無いのが正しい状態）
  arrivalLabel: string | null;
  // 📍 代表座標の緯度
  lat: number;
  // 📍 代表座標の経度
  lon: number;
}

/**
 * 🌊 津波情報の全予報区を代表座標つきの点へ変換する。同名の予報区は
 * 最も高い区分のものを残す。座標を引けなかった予報区名は
 * unresolved に集める。
 */
export function resolveTsunamiAreaPoints(
  zones: TsunamiZonesMaster['zones'],
  t: Pick<TsunamiEvent, 'areas'>,
): {points: TsunamiAreaPoint[]; unresolved: string[]} {
  const byName = new Map<string, TsunamiEvent['areas'][number]>();
  for (const a of t.areas ?? []) {
    if (!a || typeof a.name !== 'string' || a.name === '') continue;
    const prev = byName.get(a.name);
    if (!prev || tsunamiGradeRank(a.grade) > tsunamiGradeRank(prev.grade))
      byName.set(a.name, a);
  }
  const points: TsunamiAreaPoint[] = [];
  const unresolved: string[] = [];
  for (const a of byName.values()) {
    const coord = tsunamiZoneCoord(zones, a.name);
    if (!coord) {
      unresolved.push(a.name);
      continue;
    }
    points.push({
      name: a.name,
      grade: a.grade,
      maxHeightLabel: a.maxHeightLabel ?? null,
      arrivalLabel: a.arrivalLabel ?? null,
      lat: coord.lat,
      lon: coord.lon,
    });
  }
  points.sort(
    (x, y) =>
      tsunamiGradeRank(y.grade) - tsunamiGradeRank(x.grade) ||
      (x.name < y.name ? -1 : 1),
  );
  return {points, unresolved};
}

// 📌 第1波到達予想をマーカー脇に添える区分（大津波警報・津波
// 警報・津波注意報）。津波予報級の区域には到達予想時刻自体が
// 電文に無いため、区分で門前払いする（捏造しない）
const ARRIVAL_LABEL_GRADES: ReadonlySet<string> = new Set([
  'MajorWarning',
  'Warning',
  'Watch',
  'Advisory',
]);

// 📝 ラベル文字列の全角英数字・記号を半角へ寄せる（地図の脇
// ラベル専用。箱の幅を狭くするため。パネル・凡例・Embed の
// 本文は電文表記の全角のままにする）
export function toHalfWidthLabelText(s: string): string {
  return s.replace(/[！-～]/g, c =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0),
  );
}

// 📊 予想高さの最頻値（既定値として凡例へ寄せるための集計結果）
export interface TsunamiHeightDefault {
  // 📝 最頻の予想高さラベル（電文表記のまま）
  label: string;
  // 📌 描画対象の全区域がこの高さかどうか
  allZones: boolean;
}

/**
 * 📊 描画対象の区域について、予想高さの最頻値を求める。
 * 全区域に同じ高さを繰り返し出すのは情報量ゼロのノイズになる
 * ため、一意な最頻値は区域ラベルから外して凡例の既定に寄せる。
 * 最頻値が一意に定まり、かつ2件以上で現れる場合だけ返す
 * （同数で並ぶ場合は既定を決めない。1件だけの高さは「繰り返し」
 * ではないため既定化しない）。
 */
export function modalTsunamiHeight(
  points: {maxHeightLabel: string | null}[],
): TsunamiHeightDefault | null {
  const counts = new Map<string, number>();
  for (const p of points) {
    if (p.maxHeightLabel)
      counts.set(p.maxHeightLabel, (counts.get(p.maxHeightLabel) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  let tied = false;
  for (const [label, count] of counts) {
    if (count > bestCount) {
      best = label;
      bestCount = count;
      tied = false;
    } else if (count === bestCount) {
      tied = true;
    }
  }
  if (best === null || tied || bestCount < 2) return null;
  return {label: best, allZones: points.every(p => p.maxHeightLabel === best)};
}

// 📝 既定の予想高さを凡例で示す文面（高さは電文表記のまま出す）
export function tsunamiHeightLegend(d: TsunamiHeightDefault): string {
  return d.allZones
    ? `予想高さ：${d.label}（全区域）`
    : `特記なき区域の予想高さ：${d.label}`;
}

/**
 * 📝 マーカー脇に添える詳細ラベル（MapPoint.labelText 用）。
 * - 予想高さ: マーカー内に入り切らず区分の1文字へ縮退した場合
 *   は、脇に必ず全文を添える（マーカー内に出ている短い高さは
 *   二重に出さない）。高さの有無にかかわらず「常時見える」状態
 *   を保つための規則。ただし既定の高さ（opts.defaultHeightLabel、
 *   最頻値）と同じ区域は出さない（凡例が既定として示すため）
 * - 第1波到達予想: 警報・注意報級で電文が到達予想を持っている
 *   場合だけ「第1波 HH:MM」を併記する
 * どちらも無ければ null（脇ラベルなし）。文面の英数字・記号は
 * 半角へ寄せて箱を狭くする（電文表記はパネル・凡例側に残る）。
 */
export function tsunamiPointLabel(
  p: {
    grade: string;
    maxHeightLabel: string | null;
    arrivalLabel: string | null;
  },
  opts: {defaultHeightLabel?: string | null} = {},
): string | null {
  const parts: string[] = [];
  if (
    p.maxHeightLabel &&
    p.maxHeightLabel !== (opts.defaultHeightLabel ?? null) &&
    tsunamiMarkerLabel(p) !== p.maxHeightLabel
  ) {
    parts.push(toHalfWidthLabelText(p.maxHeightLabel));
  }
  if (ARRIVAL_LABEL_GRADES.has(p.grade) && p.arrivalLabel) {
    parts.push(`第1波 ${p.arrivalLabel}`);
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

// 📝 マーカー内に描く文字（予想高さラベルが短ければそれ、無ければ
// 区分の1文字）
export function tsunamiMarkerLabel(p: {
  grade: string;
  maxHeightLabel: string | null;
}): string {
  const h = p.maxHeightLabel;
  if (h && h.length <= 4) return h;
  switch (p.grade) {
    case 'MajorWarning':
      return '大';
    case 'Warning':
      return '警';
    case 'Watch':
      return '注';
    default:
      return '予';
  }
}
