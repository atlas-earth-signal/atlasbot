// ==========================================
// 🌪️ 竜巻注意情報レポート形式マップ（1280×720）
// ==========================================
// 📌 対象地域（府県予報区・細分区域名の混在）を EEW 細分区域
// ポリゴンへ解決し、Embed と同じ橙色で塗る。区域名の解決は
// area-fill.ts（実イベント 49 件の対象地域は全件解決できた）。
// 📌 対象地域が1件も解決できなければ null（Embed のみ）。
import {isoToJstLabel} from '../../domain/presentation/common.js';
import type {TornadoEvent} from '../../domain/types.js';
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

// 🎨 塗り色（Embed の色 0xe64a19 と同じ）
export const TORNADO_FILL_COLOR = '#e64a19';

// 📋 竜巻レポートのパネル項目
// 📌 unresolvedCount は区域を特定できなかった対象地域の件数。
// 地図に出ていない地域があることを注記に残す（weather-info と
// 同じ作法）
export function tornadoPanelItems(
  e: TornadoEvent,
  unresolvedCount = 0,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [
    {
      label: '竜巻注意情報',
      sub: 'Tornado Advisory',
      values: ['竜巻注意情報'],
      kind: 'grade',
      color: TORNADO_FILL_COLOR,
    },
  ];
  if (e.witnessed) {
    items.push({
      label: '目撃情報',
      sub: 'Witnessed',
      values: ['あり'],
      kind: 'value',
    });
  }
  items.push({
    label: '発表日時',
    sub: 'Date',
    values: dateValues(isoToJstLabel(e.reportDatetime)),
    kind: 'date',
  });
  if (e.validUntil) {
    // 📌 期限は1行の値として出す（日付項目の2行形式だと、目撃
    // 情報や対象地域と合わせた際にパネルがあふれやすいため）
    items.push({
      label: '有効期限',
      sub: 'Valid Until',
      values: [isoToJstLabel(e.validUntil)],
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
  // 📌 見出し（headline）はパネルに載せない。文章は Embed
  // （テキスト面）に一本化する
  // 📐 あふれる場合は末尾の発表官署から落とす
  // （dropPanelItemsToFit は後ろから落とすため、落としやすい
  // 項目を後ろに置く）
  return dropPanelItemsToFit(items, i => i.label === '発表官署');
}

/**
 * 🌪️ 竜巻注意情報レポート形式マップの PNG を生成する。
 * 対象地域を解決できなければ null。
 */
export async function buildTornadoMapPng(
  e: TornadoEvent,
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
  const items = tornadoPanelItems(e, unresolvedCount);
  return assembleReportMap({
    titleMain: '竜巻注意情報',
    titleSub: 'Tornado Advisory',
    issueTime: isoToJstLabel(e.reportDatetime),
    points: [],
    hypo: null,
    viewCoords: regionAnchors(resolved.regions, matched),
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 竜巻注意情報｜ATLAS 編集電文',
    labelMode: 'plan',
    regionFill: fillSpecForRegions(
      resolved.regions,
      matched,
      TORNADO_FILL_COLOR,
      fillCreditSuffix(resolved.usedEew, resolved.usedPrimary),
    ),
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
