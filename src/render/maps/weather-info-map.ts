// ==========================================
// 🌦️ 気象情報レポート形式マップ（1280×720）
// ==========================================
// 📌 気象情報に特化した形式: 対象地域（府県予報区・地方名・
// 細分区域名が混在する areas）を、その範囲そのもので塗る。
// 分類（大雨・台風・高温など）で色を変え、「どの範囲へ向け
// た情報か」が一目で分かる形にする。区域名の解決は警報系と
// 同じ area-fill.ts（名前解決→一次細分区域ポリゴンの最終段）
// を使う。
// 📌 対象地域が1件も解決できなければ null（Embed のみ）。
// 「全国」のような区域ポリゴンに対応しない表記は塗らない
// （分かったふりをしない）。
import {
  isoToJstLabel,
  knownDisplayName,
} from '../../domain/presentation/common.js';
import {weatherInfoColor} from '../../domain/presentation/weather-info.js';
import type {WeatherInfoEvent} from '../../domain/types.js';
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
import {colorHex} from './river-map.js';

// 📋 気象情報レポートのパネル項目
export function weatherInfoPanelItems(
  e: WeatherInfoEvent,
  unresolvedCount: number,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [];
  items.push({
    label: '分類',
    sub: 'Category',
    values: [e.category],
    kind: 'grade',
    color: colorHex(weatherInfoColor(e)),
  });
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

/**
 * 🌦️ 気象情報レポート形式マップの PNG を生成する。
 * 対象地域を1件も解決できなければ null。
 */
export async function buildWeatherInfoMapPng(
  e: WeatherInfoEvent,
  regions: RegionPolygons | null,
  primaryAreas: PrimaryAreasMaster | null = null,
  opts: {now?: Date} = {},
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
): Promise<Buffer | null> {
  if (!regions) return null;
  const areas = (e.areas ?? []).filter(a => typeof a === 'string' && a !== '');
  const resolved = resolveAreasWithPrimaryFallback(
    regions,
    primaryAreas,
    areas,
  );
  if (resolved.matched.length === 0) return null;
  // 📌 名前単位で引けなかった対象地域の件数（パネルの注記用）
  const unresolvedCount = areas.filter(
    a =>
      resolveAreasWithPrimaryFallback(regions, primaryAreas, [a]).matched
        .length === 0,
  ).length;
  const items = weatherInfoPanelItems(e, unresolvedCount);
  return assembleReportMap({
    titleMain: '気象情報',
    titleSub: 'Weather Information',
    issueTime: isoToJstLabel(e.reportDatetime),
    points: [],
    hypo: null,
    viewCoords: regionAnchors(resolved.regions, resolved.matched),
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 気象情報｜ATLAS 編集電文',
    labelMode: 'plan',
    regionFill: fillSpecForRegions(
      resolved.regions,
      resolved.matched,
      colorHex(weatherInfoColor(e)),
      fillCreditSuffix(resolved.usedEew, resolved.usedPrimary),
    ),
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
