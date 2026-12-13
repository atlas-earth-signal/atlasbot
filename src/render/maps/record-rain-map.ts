// ==========================================
// 🌧️ 記録的短時間大雨情報レポート形式マップ（1280×720）
// ==========================================
// 📌 対象地域を EEW 細分区域ポリゴンへ解決し、Embed と同じ
// 深紫で塗る。ヒーローは雨量の原文表記（約１００ミリ 等）。
// 📌 対象地域が1件も解決できなければ null（Embed のみ）。
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {rainfallTypeLabel} from '../../domain/presentation/record-rain.js';
import type {RecordRainEvent} from '../../domain/types.js';
import {
  fillCreditSuffix,
  fillSpecForRegions,
  regionAnchors,
  resolveAreasWithPrimaryFallback,
  type PrimaryAreasMaster,
} from './area-fill.js';
import {
  assembleReportMap,
  fitPanelListText,
  OVERVIEW_Y,
  fittedPanelBottom,
  panelYsFor,
  type ReportPanelItem,
} from './core.js';
import type {MunicipalityPolygonsMaster} from './municipality-polygons.js';
import {rainfallGaugeSpec} from './rainfall-gauge.js';
import type {RegionPolygons} from './region-fill.js';

// 🎨 塗り色（Embed の色 0x5e35b1 と同じ）
export const RECORD_RAIN_FILL_COLOR = '#5e35b1';

// 📝 ヒーローに載せる雨量表記
export function recordRainHeroLabel(e: RecordRainEvent): string {
  if (e.rainfallLabel) return e.rainfallLabel;
  if (e.rainfallMm !== null && e.rainfallMm !== undefined)
    return `約${e.rainfallMm}ミリ`;
  return '記録的短時間大雨';
}

// 📋 記録的短時間大雨レポートのパネル項目
// 📌 unresolvedCount は区域を特定できなかった対象地域の件数。
// 地図に出ていない地域があることを注記に残す（weather-info と
// 同じ作法）
export function recordRainPanelItems(
  e: RecordRainEvent,
  unresolvedCount = 0,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [
    {
      label: '1時間雨量',
      sub: 'Rainfall (1h)',
      values: [recordRainHeroLabel(e)],
      kind: 'grade',
      color: RECORD_RAIN_FILL_COLOR,
    },
  ];
  // 🌧️ 雨量が数値で取れている場合は絶対スケールのゲージを
  // ヒーローの直下に置く（地域ごとの基準値はイベントに無い
  // ため、目安線 50/80/100mm に対する位置で示す。雨量の
  // 原文表記はヒーローが担い、ゲージは補完）
  const rainSpec = rainfallGaugeSpec(e.rainfallMm);
  if (rainSpec) {
    items.push({
      label: '雨量',
      sub: 'Rainfall',
      values: [],
      kind: 'gauge',
      gauge: rainSpec,
    });
  }
  items.push({
    label: '発表日時',
    sub: 'Date',
    // 📌 ゲージを足した分、発表日時は1行に寄せる（河川と
    // 同じ作法）
    values: [isoToJstLabel(e.reportDatetime)],
    kind: 'date',
  });
  if (e.station) {
    items.push({
      label: '地点',
      sub: 'Station',
      values: [e.station],
      kind: 'epicenter',
    });
  }
  const typeLabel = rainfallTypeLabel(e.rainfallType);
  if (typeLabel) {
    items.push({
      label: '種別',
      sub: 'Type',
      values: [typeLabel],
      kind: 'value',
    });
  }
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
  // 📐 ゲージを足した分、あふれる場合は発表官署→種別→対象
  // 地域の順に落とす（対象地域は地図に出ていない地域の注記
  // を担うため最後まで残す。ヒーロー・ゲージ・発表日時・
  // 地点は落とさない）。収まりの判定は組み立て側の調整後
  // （fittedPanelBottom）で見る: 調整で吸収できるあふれでは
  // 落とさない
  let result = items;
  for (const label of ['発表官署', '種別', '対象地域']) {
    if (fittedPanelBottom(result) <= OVERVIEW_Y) break;
    result = result.filter(i => i.label !== label);
  }
  return result;
}

/**
 * 🌧️ 記録的短時間大雨情報レポート形式マップの PNG を生成する。
 * 対象地域を解決できなければ null。
 */
export async function buildRecordRainMapPng(
  e: RecordRainEvent,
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
  const items = recordRainPanelItems(e, unresolvedCount);
  return assembleReportMap({
    titleMain: '記録的短時間大雨情報',
    titleSub: 'Record Short-term Heavy Rain',
    issueTime: isoToJstLabel(e.reportDatetime),
    points: [],
    hypo: null,
    viewCoords: regionAnchors(resolved.regions, matched),
    panelItems: items,
    panelYs: panelYsFor(items),
    credit:
      '地図: 国土地理院 / 出典: 気象庁 記録的短時間大雨情報｜ATLAS 編集電文',
    labelMode: 'plan',
    regionFill: fillSpecForRegions(
      resolved.regions,
      matched,
      RECORD_RAIN_FILL_COLOR,
      fillCreditSuffix(resolved.usedEew, resolved.usedPrimary),
    ),
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
