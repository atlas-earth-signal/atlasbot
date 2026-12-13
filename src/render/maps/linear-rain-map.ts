// ==========================================
// 🌧️ 線状降水帯レポート形式マップ（1280×720）
// ==========================================
// 📌 対象地域を EEW 細分区域ポリゴンへ解決し、大雨の深刻さを
// 示す紫で塗る。ヒーローは「線状降水帯」。
// 📌 対象地域が空・解決できない場合は null（Embed のみ）。
// 線状降水帯の電文は対象地域を持たない場合があり、その場合は
// 発表官署名から地域を推測することもしない（官署の管轄は複数
// 県にまたがり、推測した塗りは誤情報になるため。）。
import {isoToJstLabel} from '../../domain/presentation/common.js';
import type {LinearRainEvent} from '../../domain/types.js';
import {
  fillCreditSuffix,
  fillSpecForRegions,
  regionAnchors,
  resolveAreasWithPrimaryFallback,
  type PrimaryAreasMaster,
} from './area-fill.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  fitPanelListText,
  panelYsFor,
  type ReportPanelItem,
} from './core.js';
import type {MunicipalityPolygonsMaster} from './municipality-polygons.js';
import type {RegionPolygons} from './region-fill.js';

// 🎨 塗り色（特別警報級の大雨を示す紫）
export const LINEAR_RAIN_FILL_COLOR = '#8e24aa';

// 📋 線状降水帯レポートのパネル項目
// 📌 unresolvedCount は区域を特定できなかった対象地域の件数。
// 地図に出ていない地域があることを注記に残す（weather-info と
// 同じ作法）
export function linearRainPanelItems(
  e: LinearRainEvent,
  unresolvedCount = 0,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [
    {
      label: '顕著な大雨に関する情報',
      sub: 'Linear Rainband',
      values: ['線状降水帯'],
      kind: 'grade',
      color: LINEAR_RAIN_FILL_COLOR,
    },
    {
      label: '発表日時',
      sub: 'Date',
      values: dateValues(isoToJstLabel(e.reportDatetime)),
      kind: 'date',
    },
  ];
  const areas = (e.areas ?? []).filter(a => typeof a === 'string' && a !== '');
  if (areas.length > 0) {
    items.push({
      label: '対象地域',
      sub: 'Areas',
      values: [fitPanelListText(areas, 2)],
      kind: 'epicenter',
      note:
        unresolvedCount > 0
          ? `対象地域${unresolvedCount}件は区域を特定できず表示していません`
          : undefined,
    });
  }
  items.push({
    label: '発表官署',
    sub: 'Office',
    values: [e.office],
    kind: 'value',
  });
  // 📌 見出し（headline）はパネルに載せない。文章は Embed
  // （テキスト面）に一本化する
  // 📐 あふれる場合は末尾の発表官署から落とす
  // （dropPanelItemsToFit は後ろから落とすため、落としやすい
  // 項目を後ろに置く）
  return dropPanelItemsToFit(items, i => i.label === '発表官署');
}

/**
 * 🌧️ 線状降水帯レポート形式マップの PNG を生成する。
 * 対象地域が無い・解決できなければ null。
 */
export async function buildLinearRainMapPng(
  e: LinearRainEvent,
  regions: RegionPolygons | null,
  primaryAreas: PrimaryAreasMaster | null = null,
  opts: {now?: Date} = {},
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
): Promise<Buffer | null> {
  if (!regions) return null;
  // 📌 名前解決が最終段（一次細分区域ポリゴン）を含む
  const resolved = resolveAreasWithPrimaryFallback(
    regions,
    primaryAreas,
    e.areas ?? [],
  );
  const matched = resolved.matched;
  if (matched.length === 0) return null;
  // 📌 名前単位で引けなかった対象地域の件数（パネルの注記用。
  // weather-info と同じ数え方）
  const areas = (e.areas ?? []).filter(a => typeof a === 'string' && a !== '');
  const unresolvedCount = areas.filter(
    a =>
      resolveAreasWithPrimaryFallback(regions, primaryAreas, [a]).matched
        .length === 0,
  ).length;
  const items = linearRainPanelItems(e, unresolvedCount);
  return assembleReportMap({
    titleMain: '顕著な大雨に関する情報',
    titleSub: 'Significant Heavy Rain',
    issueTime: isoToJstLabel(e.reportDatetime),
    points: [],
    hypo: null,
    viewCoords: regionAnchors(resolved.regions, matched),
    panelItems: items,
    panelYs: panelYsFor(items),
    credit:
      '地図: 国土地理院 / 出典: 気象庁 顕著な大雨に関する気象情報｜ATLAS 編集電文',
    labelMode: 'plan',
    regionFill: fillSpecForRegions(
      resolved.regions,
      matched,
      LINEAR_RAIN_FILL_COLOR,
      fillCreditSuffix(resolved.usedEew, resolved.usedPrimary),
    ),
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
