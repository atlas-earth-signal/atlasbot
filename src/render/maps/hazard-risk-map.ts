// ==========================================
// 🌧️ 危険度分布レポート形式マップ（1280×720）
// ==========================================
// 📌 雷活動度と同じ形式: 県内の危険度のある市区町村を、市区町村
// ポリゴン（municipality-polygons、国土数値情報 N03 由来）で
// 危険度ごとの凡例色で塗る。ポリゴンが引けない市区町村は代表点
// マーカー（色は危険度と対応）で示す。市区町村の解決はイベント
// が持つ JIS コード（5桁）を正とする（名前の同名衝突が起きない）。
// 📌 市区町村の内訳は災害種別（土砂災害・浸水害・洪水害）ごとに
// イベントへ載るため、地図では市区町村ごとに全種別を通じた
// 最大危険度へ寄せて塗る（「どの市町村がどれだけ危険か」が
// 地図の役割で、種別ごとの内訳は Embed が担う）。
// 📌 解除イベントは、危険度のあった範囲が淡色で分かることが
// 情報価値になるため、直前の内訳（解除イベントが保持する
// 市区町村）を灰色で塗る（雷活動度・警報・停電の解除と同じ
// 扱い）。市区町村が1件も解決できなければ null（Embed のみ）。
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {
  HAZARD_RISK_FOOTER,
  hazardRiskColorHex,
} from '../../domain/presentation/hazard-risk.js';
import type {HazardRiskEvent} from '../../domain/types.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  panelYsFor,
  type MapPoint,
  type ReportPanelItem,
  type RegionFillSpec,
} from './core.js';
import {
  MUNICIPALITY_POLYGON_CREDIT_SUFFIX,
  resolveMunicipalityFill,
  type MunicipalityPolygonsMaster,
} from './municipality-polygons.js';
import {
  prefectureAnchors,
  resolveMunicipality,
  type MunicipalitiesMaster,
  type MunicipalityEntry,
} from './municipalities.js';
import type {RegionPolygons} from './region-fill.js';

// 🎨 解除時の淡色（危険度のあった範囲を示す）
export const HAZARD_RISK_RELEASED_COLOR = '#90a4ae';

// 📍 解決済み市区町村（マスターのエントリ＋寄せた最大危険度）
export interface HazardRiskResolved {
  entry: MunicipalityEntry;
  code: string;
  name: string;
  maxLevel: number;
  color: string;
}

// 🏙️ 市区町村ごとの最大危険度（全災害種別を通じ、イベント側の
// 内訳から寄せる）。並びは最大危険度の降順・コード順
export function mergeHazardRiskMunicipalities(
  e: HazardRiskEvent,
): {code: string; name: string; maxLevel: number}[] {
  const byCode = new Map<
    string,
    {code: string; name: string; maxLevel: number}
  >();
  for (const h of e.hazards ?? []) {
    for (const m of h.municipalities ?? []) {
      const prev = byCode.get(m.code);
      if (!prev || m.maxLevel > prev.maxLevel) {
        byCode.set(m.code, {code: m.code, name: m.name, maxLevel: m.maxLevel});
      }
    }
  }
  return [...byCode.values()].sort(
    (a, b) => b.maxLevel - a.maxLevel || (a.code < b.code ? -1 : 1),
  );
}

/**
 * 📍 イベントの市区町村をマスターで解決する。コード（JIS 5桁）
 * を正とし、引けない市区町村は落とす（推測で置かない）。並びは
 * 寄せた最大危険度の降順を保つ。
 */
export function resolveHazardRiskMunicipalities(
  e: HazardRiskEvent,
  master: MunicipalitiesMaster['municipalities'] | null,
): HazardRiskResolved[] {
  if (!master) return [];
  const out: HazardRiskResolved[] = [];
  for (const m of mergeHazardRiskMunicipalities(e)) {
    const entry = resolveMunicipality(master, {
      cityCode: m.code,
      prefCode: e.prefCode || null,
      prefName: e.prefName,
      cityName: m.name,
    });
    if (!entry) continue;
    out.push({
      entry,
      code: m.code,
      name: m.name,
      maxLevel: m.maxLevel,
      color: e.released
        ? HAZARD_RISK_RELEASED_COLOR
        : hazardRiskColorHex(m.maxLevel),
    });
  }
  return out;
}

// 📋 危険度分布レポートのパネル項目
export function hazardRiskPanelItems(
  e: HazardRiskEvent,
  resolved: HazardRiskResolved[],
  unresolvedCount: number,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [];
  items.push({
    label: '最大危険度',
    sub: 'Risk',
    values: [
      e.released ? '危険度なし' : `${e.maxLevelName}（危険度${e.maxLevel}）`,
    ],
    kind: 'grade',
    color: e.released
      ? HAZARD_RISK_RELEASED_COLOR
      : hazardRiskColorHex(e.maxLevel),
  });
  items.push({
    label: '都道府県',
    sub: 'Prefecture',
    values: [e.prefName],
    kind: 'epicenter',
    note:
      unresolvedCount > 0
        ? `市区町村${unresolvedCount}件は特定できず表示していません`
        : undefined,
  });
  if (!e.released && e.hazards.length > 0) {
    items.push({
      label: '災害種別',
      sub: 'Hazards',
      values: e.hazards.map(h => `${h.hazardName}（危険度${h.maxLevel}）`),
      kind: 'value',
    });
  }
  if (resolved.length > 0) {
    const top = resolved.slice(0, 3).map(r => `${r.name} 危険度${r.maxLevel}`);
    items.push({
      label: e.released ? '危険度のあった市区町村' : '危険度のある市区町村',
      sub: 'Municipalities',
      values: [`${resolved.length}市区町村`],
      kind: 'value',
      note: top.join('、'),
    });
  }
  items.push({
    label: '対象時刻',
    sub: 'Valid',
    values: dateValues(isoToJstLabel(e.validTime)),
    kind: 'date',
  });
  // 📐 あふれる場合は市区町村・災害種別の内訳から落とす
  return dropPanelItemsToFit(
    items,
    i =>
      i.label === '危険度のある市区町村' ||
      i.label === '危険度のあった市区町村' ||
      i.label === '災害種別',
  );
}

/**
 * 🌧️ 危険度分布レポート形式マップの PNG を生成する。
 * 市区町村が1件も特定できなければ null。市区町村ポリゴンが
 * 引ける市区町村は危険度の色で塗り、引けない市区町村は代表点
 * マーカーで示す。
 */
export async function buildHazardRiskMapPng(
  e: HazardRiskEvent,
  master: MunicipalitiesMaster['municipalities'] | null,
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  const resolved = resolveHazardRiskMunicipalities(e, master);
  if (resolved.length === 0) return null;
  const unresolvedCount =
    mergeHazardRiskMunicipalities(e).length - resolved.length;
  // 🗺️ ポリゴンが引ける市区町村は危険度の色で塗る（市区町村ごとに
  // 色が違うため、塗り指定は市区町村単位で組み立てる。雷活動度と
  // 同じ）
  const fillRegions: Record<string, RegionPolygons[string]> = {};
  const scaleByName = new Map<string, number>();
  const colorByName = new Map<string, string>();
  const fillAnchors: {lat: number; lon: number}[] = [];
  const points: MapPoint[] = [];
  for (const r of resolved) {
    const fill = resolveMunicipalityFill(polygons, r.entry);
    if (fill) {
      fillRegions[fill.key] = fill.regions[fill.key];
      scaleByName.set(fill.key, 10);
      colorByName.set(fill.key, r.color);
      fillAnchors.push(...fill.anchors);
    } else {
      // 📌 ポリゴンが引けない市区町村は代表点マーカーで示す
      points.push({
        name: r.entry.name,
        lat: r.entry.lat,
        lon: r.entry.lon,
        rank: 100 + r.maxLevel * 100,
        radius: r.maxLevel >= 4 ? 12 : 10,
        color: r.color,
        markerLabel: '',
        darkLabel: r.color === '#f2e700',
      });
    }
  }
  const regionFill: RegionFillSpec | null =
    scaleByName.size > 0
      ? {
          regions: fillRegions,
          scaleByName,
          colorByName,
          creditSuffix: MUNICIPALITY_POLYGON_CREDIT_SUFFIX,
        }
      : null;
  // 📐 画角は塗りの範囲へ寄せ、塗りが無ければ代表点→県全体の順
  const viewCoords =
    fillAnchors.length > 0
      ? fillAnchors
      : points.length > 0
        ? points.map(p => ({lat: p.lat, lon: p.lon}))
        : prefectureAnchors(master, e.prefCode);
  const items = hazardRiskPanelItems(e, resolved, unresolvedCount);
  return assembleReportMap({
    titleMain: e.released ? '危険度分布（解除）' : '危険度分布',
    titleSub: 'Hazard Risk',
    issueTime: isoToJstLabel(e.validTime),
    points,
    hypo: null,
    viewCoords,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: `地図: 国土地理院 / ${HAZARD_RISK_FOOTER}`,
    labelMode: 'plan',
    regionFill,
    // 🏙️ 表示範囲内の全市区町村の境界線を塗りの下に敷く
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
