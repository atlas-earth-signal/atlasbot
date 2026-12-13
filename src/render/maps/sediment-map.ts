// ==========================================
// 🏔️ 土砂災害警戒情報レポート形式マップ（1280×720）
// ==========================================
// 📌 対象市町村を市区町村マスター（ATLAS /v1/master/municipalities、
// 代表点）で引き、対象市町村へ寄せた画角にマーカーを警戒色で
// 置く。市区町村ポリゴン（ATLAS /v1/master/municipality-polygons、
// 国土数値情報 N03-2024 由来）が引ける場合は、その境界を警戒
// 色で塗り、画角も塗りの範囲へ寄せる。
// 📌 塗りは実ポリゴン（本物の形状）がある場合だけ行う
// （分かったふりをしない）。ポリゴンが引けない市区町村は
// 代表点マーカーのみで示す。
// 📐 画角は市区町村へ寄せる（都道府県全体へ寄せると対象が
// 小さく見えるため）。都道府県・全国との位置関係は
// 全国概観図（マーカーの点が出る）が担う。
// 📍 解決の優先順位は市町村コード（気象庁の7桁コードの先頭
// 5桁 = JIS コード）→ 都道府県つきの名前一致。どちらも引け
// なければ null（Embed のみ）。
// 📌 解除は警報の解除と同じく淡色にする（どの市町村の解除か
// が情報価値になる）。
import {
  isoToJstLabel,
  placeDisplayName,
} from '../../domain/presentation/common.js';
import type {SedimentEvent} from '../../domain/types.js';
import {
  assembleReportMap,
  dateValues,
  panelYsFor,
  type MapPoint,
  type ReportPanelItem,
} from './core.js';
import {fillSpecForRegions} from './area-fill.js';
import {
  MUNICIPALITY_POLYGON_CREDIT_SUFFIX,
  resolveMunicipalityFill,
  type MunicipalityPolygonsMaster,
} from './municipality-polygons.js';
import {
  resolveMunicipality,
  type MunicipalitiesMaster,
} from './municipalities.js';

// 🎨 警戒色（Embed の buildSedimentEmbed と同じ）と解除の淡色
export const SEDIMENT_COLOR = '#d32f2f';
export const SEDIMENT_RELEASED_COLOR = '#90a4ae';

// 📋 土砂災害レポートのパネル項目
export function sedimentPanelItems(e: SedimentEvent): ReportPanelItem[] {
  const items: ReportPanelItem[] = [];
  // 📌 ヒーローは種別名そのもの（解除は警報と同じく「解除」を
  // 淡色の帯で示し、種別はタイトル側で示す）
  items.push({
    label: '種別',
    sub: 'Category',
    values: [e.released ? '解除' : '土砂災害警戒情報'],
    kind: 'grade',
    color: e.released ? SEDIMENT_RELEASED_COLOR : SEDIMENT_COLOR,
  });
  const place = placeDisplayName(e.prefName, e.cityName);
  if (place) {
    items.push({
      label: '対象市町村',
      sub: 'Municipality',
      values: [place],
      kind: 'epicenter',
    });
  }
  items.push({
    label: '発表日時',
    sub: 'Date',
    values: dateValues(isoToJstLabel(e.reportDatetime)),
    kind: 'date',
  });
  // 📌 見出し（headline）はパネルに載せない。文章は Embed
  // （テキスト面）に一本化する
  return items;
}

/**
 * 🏔️ 土砂災害警戒情報レポート形式マップの PNG を生成する。
 * 市町村を特定できなければ null。市区町村ポリゴンが引ければ
 * 境界を警戒色で塗り、引けなければ代表点マーカーのみ。
 */
export async function buildSedimentMapPng(
  e: SedimentEvent,
  master: MunicipalitiesMaster['municipalities'] | null,
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  const entry = resolveMunicipality(master, {
    cityCode: e.cityCode,
    prefName: e.prefName,
    cityName: e.cityName,
  });
  if (!entry) return null;
  const color = e.released ? SEDIMENT_RELEASED_COLOR : SEDIMENT_COLOR;
  const points: MapPoint[] = [
    {
      name: entry.name,
      lat: entry.lat,
      lon: entry.lon,
      rank: 100,
      radius: 12,
      color,
      markerLabel: '',
      darkLabel: false,
    },
  ];
  // 🗺️ 市区町村ポリゴンが引ければ境界を塗り、画角も塗りの
  // 範囲へ寄せる（引けなければ市区町村へ寄せた画角
  // ＋代表点マーカー）
  const fill = resolveMunicipalityFill(polygons, entry);
  const regionFill = fill
    ? fillSpecForRegions(
        fill.regions,
        [fill.key],
        color,
        MUNICIPALITY_POLYGON_CREDIT_SUFFIX,
      )
    : null;
  const items = sedimentPanelItems(e);
  return assembleReportMap({
    titleMain: e.released ? '土砂災害警戒情報（解除）' : '土砂災害警戒情報',
    titleSub: 'Sediment Disaster Alert',
    issueTime: isoToJstLabel(e.reportDatetime),
    points,
    hypo: null,
    viewCoords: fill?.anchors,
    // 📐 市区町村規模へ寄せる（最小スパンとタイル吸着で画角が
    // 広がり・ずれて対象が小さく/端に寄るのを防ぐ）
    freeOrigin: true,
    minSpan: {lat: 0.35, lon: 0.45},
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 土砂災害警戒情報｜ATLAS 編集電文',
    labelMode: 'plan',
    regionFill,
    // 🏙️ 表示範囲内の全市区町村の境界線を塗りの下に敷く
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
