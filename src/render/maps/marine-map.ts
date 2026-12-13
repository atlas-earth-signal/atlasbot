// ==========================================
// 🚢 海上警報・海上予報レポート形式マップ（1280×720）
// ==========================================
// 📌 海上系に特化した形式: 対象海域を、ハブのマスター
// 「marine-areas」（気象庁「予報区等GISデータ」の地方海上
// 予報区ポリゴン）でその範囲そのもので塗る。
// - 海上警報: 警報のかかる海域を、海域ごとの最大段階の色で
//   塗る
// - 海上予報: 予報海域を予報の青で塗り、有効な海上警報の
//   かかる海域だけ段階の色で塗り替える
// 📌 海域名の解決は完全一致のみ。1件も解決できなければ
// null（Embed のみ）。全般海上警報の広域の海洋名・現象名は
// マスターに対応が無く塗らない（分かったふりをしない）。
// 塗れなかった対象はパネルの注記で件数を示す。
import {
  isoToJstLabel,
  knownDisplayName,
} from '../../domain/presentation/common.js';
import {marineForecastColor} from '../../domain/presentation/marine-forecast.js';
import {marineWarningColor} from '../../domain/presentation/marine-warning.js';
import {
  groupMarineWarnings,
  marineAreaRanks,
  marineRankColor,
} from '../../domain/marine.js';
import type {
  MarineForecastEvent,
  MarineWarningEvent,
} from '../../domain/types.js';
import {fillSpecForRegions, regionAnchors} from './area-fill.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  fitPanelListText,
  panelYsFor,
  type ReportPanelItem,
} from './core.js';
import {MARINE_AREA_CREDIT_SUFFIX} from './marine-areas.js';
import type {RegionPolygons} from './region-fill.js';
import {colorHex} from './river-map.js';

// 🎨 海上予報の予報海域の塗り色（警報の無い海域）
const MARINE_FORECAST_FILL = '#42a5f5';

// 📋 海上警報レポートのパネル項目
export function marineWarningPanelItems(
  e: MarineWarningEvent,
  unresolvedCount: number,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [];
  const names = groupMarineWarnings(e.warnings).map(g => g.name);
  items.push({
    label: '海上警報',
    sub: 'Marine Warning',
    values: names.length > 0 ? names : ['（解除）'],
    kind: 'grade',
    color: colorHex(marineWarningColor(e)),
  });
  const areas = (e.areas ?? []).filter(a => typeof a === 'string' && a !== '');
  if (areas.length > 0) {
    items.push({
      label: '対象海域',
      sub: 'Areas',
      values: [fitPanelListText(areas, 2)],
      kind: 'epicenter',
      note:
        unresolvedCount > 0
          ? `対象海域${unresolvedCount}件は区域を特定できず表示していません`
          : undefined,
    });
  }
  items.push({
    label: '発表日時',
    sub: 'Date',
    values: dateValues(isoToJstLabel(e.reportDatetime)),
    kind: 'date',
  });
  if (knownDisplayName(e.office)) {
    items.push({
      label: '発表官署',
      sub: 'Office',
      values: [e.office],
      kind: 'value',
    });
  }
  // 📌 標題・見出し・本文はパネルに載せない。文章は Embed
  // （テキスト面）に一本化する（警報系と同じ判断）
  // 📐 あふれる場合は発表官署から落とす
  return dropPanelItemsToFit(items, i => i.label === '発表官署');
}

// 📋 海上予報レポートのパネル項目
export function marineForecastPanelItems(
  e: MarineForecastEvent,
  unresolvedCount: number,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [];
  const areas = (e.areas ?? []).filter(a => typeof a === 'string' && a !== '');
  if (areas.length > 0) {
    items.push({
      label: '予報海域',
      sub: 'Areas',
      values: [fitPanelListText(areas, 2)],
      kind: 'epicenter',
      note:
        unresolvedCount > 0
          ? `予報海域${unresolvedCount}件は区域を特定できず表示していません`
          : undefined,
    });
  }
  const names = groupMarineWarnings(e.warnings).map(g => g.name);
  items.push({
    label: '有効な海上警報',
    sub: 'Warnings',
    values: names.length > 0 ? names : ['海上警報なし'],
    kind: 'grade',
    color: colorHex(marineForecastColor(e)),
  });
  items.push({
    label: '発表日時',
    sub: 'Date',
    values: dateValues(isoToJstLabel(e.reportDatetime)),
    kind: 'date',
  });
  if (knownDisplayName(e.office)) {
    items.push({
      label: '発表官署',
      sub: 'Office',
      values: [e.office],
      kind: 'value',
    });
  }
  return dropPanelItemsToFit(items, i => i.label === '発表官署');
}

// 🎨 海域ごとの段階色で塗る指定を作る。塗る海域が無ければ null
function rankFillSpec(
  regions: RegionPolygons,
  ranks: Map<string, number>,
  baseColorByArea?: Map<string, string>,
): ReturnType<typeof fillSpecForRegions> {
  const colorByName = new Map<string, string>();
  const names: string[] = [];
  for (const [area, color] of baseColorByArea ?? []) {
    if (area in regions) {
      names.push(area);
      colorByName.set(area, color);
    }
  }
  for (const [area, rank] of ranks) {
    if (!(area in regions)) continue;
    if (!colorByName.has(area)) names.push(area);
    colorByName.set(area, marineRankColor(rank));
  }
  if (names.length === 0) return null;
  return {
    regions,
    scaleByName: new Map(names.map(n => [n, 10] as const)),
    colorByName,
    creditSuffix: MARINE_AREA_CREDIT_SUFFIX,
  };
}

/**
 * 🚢 海上警報レポート形式マップの PNG を生成する。
 * 警報のかかる海域を1件も解決できなければ null。
 */
export async function buildMarineWarningMapPng(
  e: MarineWarningEvent,
  regions: RegionPolygons | null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  if (!regions) return null;
  const ranks = marineAreaRanks(e.warnings);
  const spec = rankFillSpec(regions, ranks);
  if (!spec) return null;
  const matched = [...spec.scaleByName.keys()];
  const areas = (e.areas ?? []).filter(a => typeof a === 'string' && a !== '');
  const unresolvedCount = areas.filter(a => !(a in regions)).length;
  const items = marineWarningPanelItems(e, unresolvedCount);
  return assembleReportMap({
    titleMain: '海上警報',
    titleSub: 'Marine Warning',
    issueTime: isoToJstLabel(e.reportDatetime),
    points: [],
    hypo: null,
    viewCoords: regionAnchors(regions, matched),
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 海上警報｜ATLAS 編集電文',
    labelMode: 'plan',
    // 🌋 海上の図のため海溝線（PB2002 由来）を重ねる
    trenches: true,
    regionFill: spec,
    now: opts.now,
  });
}

/**
 * 🚢 海上予報レポート形式マップの PNG を生成する。
 * 予報海域（警報のかかる海域を含む）を1件も解決できなければ
 * null。予報海域は青、警報のかかる海域は段階の色で塗る。
 */
export async function buildMarineForecastMapPng(
  e: MarineForecastEvent,
  regions: RegionPolygons | null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  if (!regions) return null;
  const base = new Map<string, string>();
  for (const area of e.areas ?? []) {
    if (area) base.set(area, MARINE_FORECAST_FILL);
  }
  const spec = rankFillSpec(regions, marineAreaRanks(e.warnings), base);
  if (!spec) return null;
  const matched = [...spec.scaleByName.keys()];
  const areas = (e.areas ?? []).filter(a => typeof a === 'string' && a !== '');
  const unresolvedCount = areas.filter(a => !(a in regions)).length;
  const items = marineForecastPanelItems(e, unresolvedCount);
  return assembleReportMap({
    titleMain: '海上予報',
    titleSub: 'Marine Forecast',
    issueTime: isoToJstLabel(e.reportDatetime),
    points: [],
    hypo: null,
    viewCoords: regionAnchors(regions, matched),
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 海上予報｜ATLAS 編集電文',
    labelMode: 'plan',
    // 🌋 海上の図のため海溝線（PB2002 由来）を重ねる
    trenches: true,
    regionFill: spec,
    now: opts.now,
  });
}
