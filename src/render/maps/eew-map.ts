// ==========================================
// 📚 緊急地震速報レポート形式マップ（1280×720）
// ==========================================
// 📌 座標解決の入力は ATLAS マスターデータの索引
// （PrefStationIndex）から引く。
// - 対象地域は細分区域の代表座標に予想震度の丸マーカーを置く
// - 震源は × 印（白の下地＋赤の本線）
// - 取消報は描かない（null）。地域座標が無くても震源があれば描く
// 📍 マーカーの重なり回避で座標データは改変しない。
import {scaleLabel} from '../../domain/scale.js';
import type {EewEvent} from '../../domain/types.js';
import {
  assembleReportMap,
  dateValues,
  isValidCoord,
  panelYsFor,
  scaleColor,
  scaleRadius,
  type MapPoint,
  type ReportPanelItem,
} from './core.js';
import type {MunicipalityPolygonsMaster} from './municipality-polygons.js';
import {
  resolveEewAreaPoints,
  resolveEewHypocenterPoint,
  type EewAreaPoint,
  type PrefStationIndex,
} from './eew-area-coords.js';
import type {RegionPolygons} from './region-fill.js';
import {regionFillGeometry} from './region-geometry.js';

// 📍 震源座標の正規化（(0,0) は欠測として扱う）
function eewHypo(e: EewEvent): {lat: number; lon: number} | null {
  const {lat, lon} = e;
  if (
    typeof lat !== 'number' ||
    typeof lon !== 'number' ||
    !isValidCoord(lat, lon)
  )
    return null;
  if (lat === 0 && lon === 0) return null;
  return {lat, lon};
}

// 📝 マーカー内の文字（「程度以上」は ↑ を付ける）
export function eewMarkerLabel(
  scale: number,
  scaleToValue: number | null,
): string {
  const label = scaleLabel(scale);
  const openEnded = scaleToValue === 99;
  return openEnded ? `${label}↑` : label;
}

// 📋 EEW レポートのパネル項目
// 📌 件数（areaCount）は対象地域データ側の数で、座標を解決でき
// なかった地域は地図に描かれない。未表示件数は注記に残し、件数
// と地図の見た目が食い違うことを読めるようにする。
// 震源地域のフォールバック点は件数に含まれないため、その旨も
// 注記する（fallbackName = フォールバック点の地域名）
export function eewPanelItems(
  e: EewEvent,
  areaCount: string | null,
  opts: {unresolvedCount?: number; fallbackName?: string | null} = {},
): ReportPanelItem[] {
  const hypoNotes: string[] = [];
  if (e.depthKm !== null && e.depthKm !== undefined) {
    hypoNotes.push(`深さ ${e.depthKm === 0 ? 'ごく浅い' : `約${e.depthKm}km`}`);
  }
  if (e.isAssumption) hypoNotes.push('仮定震源要素');
  const items: ReportPanelItem[] = [
    {
      label: '推定最大震度',
      sub: 'Est. Max Intensity',
      values: [e.estScale > 0 ? scaleLabel(e.estScale) : '調査中'],
      kind: 'big',
    },
    {
      label: '推定規模',
      sub: 'Magnitude',
      values: [
        e.estMagnitude !== null && e.estMagnitude !== undefined
          ? `M${e.estMagnitude.toFixed(1)}`
          : 'M―',
      ],
      kind: 'value',
    },
    {
      label: '発生時刻',
      sub: 'Date',
      values: dateValues(e.originTime),
      kind: 'date',
    },
    {
      label: '震源地',
      sub: 'Epicenter',
      values: [
        e.hypocenter && e.hypocenter !== '不明' ? e.hypocenter : '調査中',
      ],
      kind: 'epicenter',
      note: hypoNotes.length > 0 ? hypoNotes.join(' / ') : undefined,
    },
  ];
  const serialNote =
    e.serial !== null && e.serial !== undefined ? `第${e.serial}報` : null;
  if (areaCount !== null) {
    const noteParts: string[] = [];
    if (serialNote) noteParts.push(serialNote);
    if ((opts.unresolvedCount ?? 0) > 0) {
      noteParts.push(
        `${opts.unresolvedCount}件は位置を特定できず表示していません`,
      );
    }
    if (opts.fallbackName) {
      noteParts.push('震源地域を推定表示（件数に含みません）');
    }
    items.push({
      label: '対象地域',
      sub: 'Areas',
      values: [areaCount],
      kind: 'value',
      note: noteParts.length > 0 ? noteParts.join(' / ') : undefined,
    });
  } else if (opts.fallbackName) {
    // 📌 対象地域データが無く震源地域の推定表示だけがある場合
    const noteParts: string[] = [];
    if (serialNote) noteParts.push(serialNote);
    noteParts.push('震源地域の推定表示');
    items.push({
      label: '対象地域',
      sub: 'Areas',
      values: [opts.fallbackName],
      kind: 'value',
      note: noteParts.join(' / '),
    });
  }
  return items;
}

// 📝 対象地域の件数表記（地域名の重複を除いた数。引けなければ
// 都道府県数、それも無ければ null）
export function eewAreaCount(e: EewEvent): string | null {
  const names = new Set<string>();
  for (const a of e.areaScales ?? []) {
    if (a && typeof a.name === 'string' && a.name !== '' && a.scale > 0)
      names.add(a.name);
  }
  if (names.size > 0) return `${names.size}地域`;
  const prefs = new Set<string>();
  for (const a of e.areaScales ?? []) {
    if (a && typeof a.pref === 'string' && a.pref !== '') prefs.add(a.pref);
  }
  if (prefs.size > 0) return `${prefs.size}都道府県`;
  return null;
}

/**
 * 📍 EEW 地図に描く地域点を決める。通常は areaScales の解決結果。
 * 1件も解決できなかった場合は、取消でなく推定最大震度が判明して
 * いるときに限り、震源地域の点を推定最大震度で1件だけ補う
 * （resolveEewHypocenterPoint。電文の見出しの範囲を超えない）。
 */
export function eewMapPoints(
  index: PrefStationIndex,
  e: EewEvent,
): EewAreaPoint[] {
  const {points} = resolveEewAreaPoints(index, e);
  if (points.length > 0) return points;
  if (e.cancel || !(e.estScale > 0)) return points;
  const fallback = resolveEewHypocenterPoint(index, e);
  return fallback ? [fallback] : points;
}

/**
 * 🗺️ 塗る区域名 → 予想震度の対応を求める（区域塗り用）。
 * - 通常の地域は areaScales の地域名が区域キーと完全一致するため、
 *   名前でそのまま引く（同名は最大震度を残す）。マーカー座標を
 *   解決できなかった地域も、ポリゴン側で塗れるため対象に含める
 * - 震源地域フォールバックの点（areaScales に無い名前の点）は、
 *   表示名（= 震源地名）→ 震源地名 → 末尾の「地方」を落とした形
 *   の順に区域キーを試し、最初に一致した区域を推定最大震度で塗る
 */
export function eewRegionScales(
  e: EewEvent,
  areaPoints: EewAreaPoint[],
  regions: RegionPolygons,
): Map<string, number> {
  const result = new Map<string, number>();
  const areaNames = new Set<string>();
  for (const a of e.areaScales ?? []) {
    if (!a || typeof a.name !== 'string' || a.name === '' || !(a.scale > 0))
      continue;
    areaNames.add(a.name);
    if (!regions[a.name]) continue;
    const prev = result.get(a.name);
    if (prev === undefined || a.scale > prev) result.set(a.name, a.scale);
  }
  const hypocenter =
    typeof e.hypocenter === 'string' ? e.hypocenter.trim() : '';
  for (const p of areaPoints) {
    // 📌 通常の地域点は areaScales 側で処理済み
    if (areaNames.has(p.name)) continue;
    const candidates: string[] = [p.name];
    if (hypocenter !== '' && hypocenter !== p.name) candidates.push(hypocenter);
    for (const c of [...candidates]) {
      if (c.endsWith('地方')) candidates.push(c.slice(0, -'地方'.length));
    }
    for (const c of candidates) {
      if (regions[c]) {
        result.set(c, p.scale);
        break;
      }
    }
  }
  return result;
}

// 🕐 到達予想時刻の "HH:MM" を取り出す。areaArrivals の
// arrivalTime は "2026/11/19 02:22:36" 形式（JST）。時刻として
// 読めない文字列は使わない
export function arrivalClock(
  arrivalTime: string | null | undefined,
): string | null {
  if (typeof arrivalTime !== 'string') return null;
  const m = /(\d{2}):(\d{2})(?::\d{2})?\s*$/.exec(arrivalTime.trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

/**
 * 🕐 都道府県ごとの主要動到達予想を、地域点へのラベル付けへ
 * 変換する（純粋関数）。areaArrivals は全経路（P2P 556 /
 * Wolfx / DMDSS）の変換でイベントに入っている。
 * - 都道府県ごとに最も早い到達予想を採用する
 * - ラベルは都道府県ごとに1つだけ、その都道府県で予想震度が
 *   最も大きい地域点へ「到達 HH:MM」を添える
 * - 到達予想が無い・座標解決できた地域点が無い都道府県には
 *   付けない（推測で置かない）。予報級では地域データ自体が
 *   届かないことが多く、その場合は単にラベルが出ない
 */
export function eewArrivalLabels(
  e: Pick<EewEvent, 'areaArrivals'>,
  areaPoints: EewAreaPoint[],
): Map<string, string> {
  const earliestByPref = new Map<string, string>();
  for (const a of e.areaArrivals ?? []) {
    if (!a || typeof a.pref !== 'string' || a.pref === '') continue;
    const clock = arrivalClock(a.arrivalTime);
    if (!clock) continue;
    const prev = earliestByPref.get(a.pref);
    if (prev === undefined || clock < prev) earliestByPref.set(a.pref, clock);
  }
  const labels = new Map<string, string>();
  for (const [pref, clock] of earliestByPref) {
    let best: EewAreaPoint | null = null;
    for (const p of areaPoints) {
      if (p.pref !== pref) continue;
      if (!best || p.scale > best.scale) best = p;
    }
    if (best) labels.set(best.name, `到達 ${clock}`);
  }
  return labels;
}

/**
 * 🗾 緊急地震速報レポート形式マップの PNG を生成する。
 * 取消報・（地域座標も震源も無い場合）は null。
 */
export async function buildEewMapPng(
  e: EewEvent,
  index: PrefStationIndex,
  opts: {now?: Date} = {},
  regions: RegionPolygons | null = null,
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
): Promise<Buffer | null> {
  if (e.cancel) return null;
  const hypo = eewHypo(e);
  const resolvedEew = resolveEewAreaPoints(index, e);
  const areaPoints = eewMapPoints(index, e);
  if (areaPoints.length === 0 && !hypo) return null;
  // 📌 地域点が1件も解決できず震源地域のフォールバック点だけが
  // 描かれる場合、その点をパネル注記用に控える
  const fallbackPoint =
    resolvedEew.points.length === 0 && areaPoints.length > 0
      ? areaPoints[0]
      : null;
  const arrivalLabels = eewArrivalLabels(e, areaPoints);
  const points: MapPoint[] = areaPoints.map(p => ({
    name: p.name,
    lat: p.lat,
    lon: p.lon,
    rank: p.scale,
    radius: scaleRadius(p.scale),
    color: scaleColor(p.scale),
    markerLabel: eewMarkerLabel(p.scale, p.scaleTo),
    darkLabel: p.scale === 40,
    // 🕐 主要動の到達予想（都道府県ごとに最も震度の大きい地域
    // 点へ1つだけ添える）
    labelText: arrivalLabels.get(p.name),
  }));
  const anyOpenEnded = areaPoints.some(p => p.openEnded);
  // 📝 凡例（「程度以上」の注記と到達予想の説明。どちらかだけ
  // でも出ている分を並べる）
  const legendParts: string[] = [];
  if (anyOpenEnded) legendParts.push('↑ … 程度以上（予想の下限のみ判明）');
  if (arrivalLabels.size > 0) legendParts.push('到達 … 主要動の到達予想時刻');
  // 🗺️ 区域ポリゴンが渡された場合だけ区域塗りを有効にする
  const scaleByName = regions ? eewRegionScales(e, areaPoints, regions) : null;
  const items = eewPanelItems(e, eewAreaCount(e), {
    unresolvedCount: resolvedEew.unresolved.length,
    fallbackName: fallbackPoint?.name ?? null,
  });
  return assembleReportMap({
    titleMain: e.isWarn ? '緊急地震速報（警報）' : '緊急地震速報（予報）',
    titleSub: 'Earthquake Early Warning',
    issueTime: e.time,
    points,
    hypo,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 緊急地震速報｜ATLAS 編集電文',
    labelMode: 'choose',
    // 🌋 震源が海域に出ることが多いため海溝線（PB2002 由来）を重ねる
    trenches: true,
    legend: legendParts.length > 0 ? legendParts.join('　') : undefined,
    regionFill: scaleByName
      ? {
          regions: regions!,
          scaleByName,
          geometryByName: regionFillGeometry(regions!),
        }
      : null,
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
