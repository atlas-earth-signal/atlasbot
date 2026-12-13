// ==========================================
// ⚡ 雷活動度レポート形式マップ（1280×720）
// ==========================================
// 📌 停電情報と同じ形式: 県内の活動のある市区町村を、市区町村
// ポリゴン（municipality-polygons、国土数値情報 N03 由来）で
// 活動度ごとの凡例色で塗る。ポリゴンが引けない市区町村は代表点
// マーカー（色は活動度と対応）で示す。市区町村の解決はイベント
// が持つ JIS コード（5桁）を正とする（名前の同名衝突が起きない）。
// 📌 解除イベントは、活動のあった範囲が淡色で分かることが情報
// 価値になるため、直前の内訳（解除イベントが保持する市区町村）
// を灰色で塗る（警報・停電の解除と同じ扱い）。市区町村が1件も
// 解決できなければ null（Embed のみ）。
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {
  LIGHTNING_FOOTER,
  lightningColorHex,
} from '../../domain/presentation/lightning.js';
import type {
  LightningEvent,
  LightningMunicipality,
} from '../../domain/types.js';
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

// 🎨 解除時の淡色（活動のあった範囲を示す）
export const LIGHTNING_RELEASED_COLOR = '#90a4ae';

// 📍 解決済み市区町村（マスターのエントリ＋イベント側の値）
export interface LightningResolved {
  entry: MunicipalityEntry;
  muni: LightningMunicipality;
  color: string;
}

/**
 * 📍 イベントの市区町村をマスターで解決する。コード（JIS 5桁）
 * を正とし、引けない市区町村は落とす（推測で置かない）。並びは
 * イベントの保持順（最大活動度の降順）を保つ。
 */
export function resolveLightningMunicipalities(
  e: LightningEvent,
  master: MunicipalitiesMaster['municipalities'] | null,
): LightningResolved[] {
  if (!master) return [];
  const out: LightningResolved[] = [];
  for (const muni of e.municipalities ?? []) {
    if (!muni || typeof muni.name !== 'string' || muni.name === '') continue;
    const entry = resolveMunicipality(master, {
      cityCode: muni.code,
      prefCode: e.prefCode || null,
      prefName: e.prefName,
      cityName: muni.name,
    });
    if (!entry) continue;
    out.push({
      entry,
      muni,
      color: e.released
        ? LIGHTNING_RELEASED_COLOR
        : lightningColorHex(muni.maxLevel),
    });
  }
  return out;
}

// 📋 雷活動度レポートのパネル項目
export function lightningPanelItems(
  e: LightningEvent,
  resolved: LightningResolved[],
  unresolvedCount: number,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [];
  items.push({
    label: '最大活動度',
    sub: 'Activity',
    values: [
      e.released ? '活動なし' : `${e.maxLevelName}（活動度${e.maxLevel}）`,
    ],
    kind: 'grade',
    color: e.released
      ? LIGHTNING_RELEASED_COLOR
      : lightningColorHex(e.maxLevel),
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
  if (resolved.length > 0) {
    const top = resolved
      .slice(0, 3)
      .map(r => `${r.muni.name} 活動度${r.muni.maxLevel}`);
    items.push({
      label: e.released ? '活動のあった市区町村' : '活動のある市区町村',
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
  // 📐 あふれる場合は市区町村の内訳から落とす
  return dropPanelItemsToFit(
    items,
    i => i.label === '活動のある市区町村' || i.label === '活動のあった市区町村',
  );
}

/**
 * ⚡ 雷活動度レポート形式マップの PNG を生成する。
 * 市区町村が1件も特定できなければ null。市区町村ポリゴンが
 * 引ける市区町村は活動度の色で塗り、引けない市区町村は代表点
 * マーカーで示す。
 */
export async function buildLightningMapPng(
  e: LightningEvent,
  master: MunicipalitiesMaster['municipalities'] | null,
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  const resolved = resolveLightningMunicipalities(e, master);
  if (resolved.length === 0) return null;
  const unresolvedCount = (e.municipalities?.length ?? 0) - resolved.length;
  // 🗺️ ポリゴンが引ける市区町村は活動度の色で塗る（市区町村ごとに
  // 色が違うため、塗り指定は市区町村単位で組み立てる。停電と同じ）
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
        rank: 100 + r.muni.maxLevel * 100,
        radius: r.muni.maxLevel >= 3 ? 12 : 10,
        color: r.color,
        markerLabel: '',
        darkLabel: r.color === '#faf500' || r.color === '#ffaa00',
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
  const items = lightningPanelItems(e, resolved, unresolvedCount);
  return assembleReportMap({
    titleMain: e.released ? '雷活動度（解除）' : '雷活動度',
    titleSub: 'Lightning Activity',
    issueTime: isoToJstLabel(e.validTime),
    points,
    hypo: null,
    viewCoords,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: `地図: 国土地理院 / ${LIGHTNING_FOOTER}`,
    labelMode: 'plan',
    regionFill,
    // 🏙️ 表示範囲内の全市区町村の境界線を塗りの下に敷く
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
