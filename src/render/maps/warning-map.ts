// ==========================================
// ⚠️ 気象警報・注意報レポート形式マップ（1280×720）
// ==========================================
// 📌 対象の一次細分区域を EEW 細分区域ポリゴンへ解決し、区域内
// の最大重要度の色で塗る。区域名の解決は area-fill.ts（実測では
// 保持イベント 89 件中 87 件を解決）。名前で対応付けできない
// 宮城県「東部」「西部」は、区域コードで一次細分区域ポリゴン
// （primary-areas）を引く最終段で塗る。
// 📌 解決できない場合は塗りなしで都道府県全体のビュー＋パネル
// 表示へ縮退し、パネルにその旨を注記する。都道府県自体が引け
// なければ null（Embed のみ）。
// 📌 解除イベントは、津波の解除で地図を付けないのとは違い、
// 対象区域が特定できる情報なので淡色で塗って出す（どの区域の
// 解除かが一目で分かることが価値になる）。
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {
  warningAreaLabel,
  warningEntries,
  warningSeverityLabel,
} from '../../domain/presentation/warning.js';
import type {WarningEvent} from '../../domain/types.js';
import {
  fillSpecForRegions,
  matchSubdivisions,
  prefRegionNames,
  primaryFallbackForCode,
  regionAnchors,
  PRIMARY_AREA_CREDIT_SUFFIX,
  type PrimaryAreasMaster,
} from './area-fill.js';
import {
  assembleReportMap,
  dateValues,
  fitPanelListText,
  OVERVIEW_Y,
  PANEL_TOP,
  panelItemHeight,
  panelYsFor,
  type ReportPanelItem,
} from './core.js';
import type {MunicipalityPolygonsMaster} from './municipality-polygons.js';
import type {RegionPolygons} from './region-fill.js';

// 🎨 重要度ごとの塗り色（Embed の warningColor と同じ段階）
export const WARNING_SEVERITY_COLORS: Record<number, string> = {
  4: '#8e24aa',
  3: '#d32f2f',
  2: '#f9a825',
};
// 🎨 解除時の淡色
export const WARNING_RELEASED_COLOR = '#90a4ae';

export interface WarningFillPlan {
  // 🗺️ 塗る区域名（EEW 細分区域名、または一次細分区域の表示キー）
  matched: string[];
  // 🎨 塗り色
  color: string;
  // 📍 ビュー決定用の座標（塗る区域、縮退時は都道府県全体）
  anchors: {lat: number; lon: number}[];
  // 📌 細分区域を特定できず都道府県表示へ縮退したか
  prefFallback: boolean;
  // 🗺️ 塗りに使う区域表（一次細分区域を合体させた場合はそちら）
  fillRegions: RegionPolygons;
  // 📌 一次細分区域ポリゴン（primary-areas）で塗ったか
  usedPrimary: boolean;
}

/**
 * 🗺️ 警報イベントの塗り計画を立てる（純粋関数）。
 * 都道府県自体が引けなければ null。
 * 📌 解決の順序は 名前解決 → 一次細分区域ポリゴン（区域コード）
 * → 都道府県表示への縮退。一次細分区域の段は名前解決が空の
 * 場合にだけ発火し、名前で解決できた結果は変えない。
 */
export function warningFillPlan(
  e: WarningEvent,
  regions: RegionPolygons,
  primaryAreas?: PrimaryAreasMaster | null,
): WarningFillPlan | null {
  if (!regions) return null;
  const matched = matchSubdivisions(regions, e.prefName, e.areaName);
  const released = e.released || e.maxSeverity <= 0;
  const color = released
    ? WARNING_RELEASED_COLOR
    : (WARNING_SEVERITY_COLORS[e.maxSeverity] ?? '#757575');
  if (matched.length > 0) {
    return {
      matched,
      color,
      anchors: regionAnchors(regions, matched),
      prefFallback: false,
      fillRegions: regions,
      usedPrimary: false,
    };
  }
  // 📌 最終段: 名前で対応付けできない区域（宮城県東部・西部）は
  // 区域コードで一次細分区域ポリゴンそのものを引く
  const primary = primaryFallbackForCode(regions, primaryAreas, e.areaCode);
  if (primary) {
    return {
      matched: [primary.key],
      color,
      anchors: regionAnchors(primary.regions, [primary.key]),
      prefFallback: false,
      fillRegions: primary.regions,
      usedPrimary: true,
    };
  }
  // 📌 縮退: 都道府県全体をビュー範囲にし、塗りはしない
  const prefNames = prefRegionNames(regions, e.prefName);
  if (prefNames.length === 0) return null;
  return {
    matched: [],
    color,
    anchors: regionAnchors(regions, prefNames),
    prefFallback: true,
    fillRegions: regions,
    usedPrimary: false,
  };
}

// 📝 ヒーローに載せる最も強い警報・注意報の名前
export function warningTopName(e: WarningEvent): string | null {
  const top = (e.warnings ?? []).filter(w => w.severity === e.maxSeverity);
  if (top.length > 0) return top[0].name;
  const any = (e.warnings ?? [])[0];
  return any ? any.name : null;
}

// 📋 警報レポートのパネル項目
export function warningPanelItems(
  e: WarningEvent,
  plan: WarningFillPlan,
): ReportPanelItem[] {
  const released = e.released || e.maxSeverity <= 0;
  const items: ReportPanelItem[] = [];
  if (released) {
    items.push({
      label: '最大重要度',
      sub: 'Max Severity',
      values: ['解除'],
      kind: 'grade',
      color: '#78909c',
    });
  } else {
    items.push({
      label: '最大重要度',
      sub: 'Max Severity',
      values: [warningTopName(e) ?? warningSeverityLabel(e.maxSeverity)],
      kind: 'grade',
      color: plan.color,
    });
  }
  items.push({
    label: '発表日時',
    sub: 'Date',
    values: dateValues(isoToJstLabel(e.reportDatetime)),
    kind: 'date',
  });
  items.push({
    label: '対象地域',
    sub: 'Area',
    values: [warningAreaLabel(e.prefName, e.areaName)],
    kind: 'epicenter',
    note: plan.prefFallback
      ? '細分区域を特定できず都道府県範囲で表示'
      : undefined,
  });
  const entries = warningEntries(e);
  if (entries.length > 0) {
    // 📐 警報リストは単語の途中で切らず、項目の境界で落として
    // 「ほかN件」と明示する（fitPanelListText）。行数の上限は、
    // この項目の開始位置から全国概観図の上端までに収まる行数
    // （epicenter の下端モデル 49+29×(行数-1) から逆算。最低
    // 2行・最大6行）
    const startY =
      PANEL_TOP + items.reduce((sum, item) => sum + panelItemHeight(item), 0);
    const maxLines = Math.max(
      2,
      Math.min(6, Math.floor((OVERVIEW_Y - startY - 49) / 29) + 1),
    );
    items.push({
      label: '発表中の警報・注意報',
      sub: 'Warnings',
      values: [fitPanelListText(entries, maxLines)],
      kind: 'epicenter',
      maxLines,
    });
  }
  // 📌 見出し（headline）はパネルに載せない。長い見出しは
  // パネルの折り返しで切れて意味を失うため、文章は Embed
  // （テキスト面）に一本化する
  return items;
}

/**
 * ⚠️ 警報・注意報レポート形式マップの PNG を生成する。
 * 都道府県自体を特定できなければ null。
 */
export async function buildWarningMapPng(
  e: WarningEvent,
  regions: RegionPolygons | null,
  primaryAreas: PrimaryAreasMaster | null = null,
  opts: {now?: Date} = {},
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
): Promise<Buffer | null> {
  if (!regions) return null;
  const plan = warningFillPlan(e, regions, primaryAreas);
  if (!plan) return null;
  const items = warningPanelItems(e, plan);
  const released = e.released || e.maxSeverity <= 0;
  return assembleReportMap({
    titleMain: released ? '気象警報・注意報（解除）' : '気象警報・注意報',
    titleSub: 'Weather Warning',
    issueTime: isoToJstLabel(e.reportDatetime),
    points: [],
    hypo: null,
    viewCoords: plan.anchors,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 警報・注意報｜ATLAS 編集電文',
    labelMode: 'plan',
    regionFill: fillSpecForRegions(
      plan.fillRegions,
      plan.matched,
      plan.color,
      plan.usedPrimary ? PRIMARY_AREA_CREDIT_SUFFIX : undefined,
    ),
    // 🏙️ 市区町村境界の下敷き（区域を塗る他のレポート地図と
    // 同じ作法。広い画角では下地の単位境界線が出ないため、塗り
    // の下に薄く引く）
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
