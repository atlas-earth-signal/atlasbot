// ==========================================
// 📶 通信障害情報レポート形式マップ（1280×720）
// ==========================================
// 📌 通信障害に特化した形式: 影響エリアを都道府県単位の状態
// 表示にする。出典の粒度は事業者で違い、docomo は都道府県
// ごとに状態（利用いただけない／利用しづらい）を持つため県
// ごとに色を変え、それ以外は詳細ページの行（「東京都の一
// 部」等）を都道府県へ解決してイベント全体の状態色で塗る。
// 都道府県の塗りは EEW 細分区域ポリゴンの都道府県内の全区
// 域で表す（都道府県境そのもののポリゴンはハブのマスター
// に無いため、細分区域の束で都道府県範囲を示す）。
// 📌 「の一部」の範囲までは出典も特定していないため、県全
// 体を状態色で塗るのは「その県が影響範囲に含まれる」こと
// の表示であり、県内全域が使えない意味ではない（パネルに
// その旨を注記する）。都道府県へ解決できないエリア表記
// （地方名など）は塗らず、パネルに件数と名前を残す。
// 📌 1件も解決できなければ null（Embed のみ）。
import {
  isoToJstLabel,
  knownDisplayName,
} from '../../domain/presentation/common.js';
import {
  telecomOutageColor,
  telecomOutageStatusLabel,
} from '../../domain/presentation/telecom-outage.js';
import type {TelecomOutageEvent} from '../../domain/types.js';
import {
  normalizePrefName,
  prefRegionNames,
  regionAnchors,
} from './area-fill.js';
import {regionPolygonsBbox} from './region-fill.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  panelYsFor,
  type ReportPanelItem,
  type RegionFillSpec,
} from './core.js';
import type {MunicipalityPolygonsMaster} from './municipality-polygons.js';
import type {RegionPolygons} from './region-fill.js';
import {colorHex} from './river-map.js';

// 📍 47都道府県の正式名（エリア表記の解決先）
export const PREFECTURE_NAMES: readonly string[] = [
  '北海道',
  '青森県',
  '岩手県',
  '宮城県',
  '秋田県',
  '山形県',
  '福島県',
  '茨城県',
  '栃木県',
  '群馬県',
  '埼玉県',
  '千葉県',
  '東京都',
  '神奈川県',
  '新潟県',
  '富山県',
  '石川県',
  '福井県',
  '山梨県',
  '長野県',
  '岐阜県',
  '静岡県',
  '愛知県',
  '三重県',
  '滋賀県',
  '京都府',
  '大阪府',
  '兵庫県',
  '奈良県',
  '和歌山県',
  '鳥取県',
  '島根県',
  '岡山県',
  '広島県',
  '山口県',
  '徳島県',
  '香川県',
  '愛媛県',
  '高知県',
  '福岡県',
  '佐賀県',
  '長崎県',
  '熊本県',
  '大分県',
  '宮崎県',
  '鹿児島県',
  '沖縄県',
];

/**
 * 📍 エリア表記を都道府県名へ解決する。「東京都の一部」「群
 * 馬県全域」のような接尾辞は落とし、都道府県名そのもの（ま
 * たは接尾辞を落とした形）と一致した場合だけ採用する。地方
 * 名・地方＋県の複合表記のように都道府県を1つに決められな
 * いものは null（推測で塗らない）。
 */
export function resolvePrefectureName(areaName: string): string | null {
  if (typeof areaName !== 'string') return null;
  const cleaned = areaName
    .replace(/（[^）]*）$/, '')
    .replace(/(の一部地域|の一部|全域|全域の一部)$/, '')
    .trim();
  if (!cleaned) return null;
  for (const pref of PREFECTURE_NAMES) {
    if (cleaned === pref || cleaned === normalizePrefName(pref)) return pref;
  }
  return null;
}

// 📍 解決済みの都道府県（状態つき）
export interface TelecomResolvedPref {
  prefName: string;
  status: 'degraded' | 'down' | 'recovered';
  // 🗺️ その都道府県の EEW 細分区域名
  regionNames: string[];
}

/**
 * 📍 イベントの影響エリアを都道府県へ解決する。県ごとの状態
 * はエリア側の status（docomo）を優先し、無ければイベント
 * 全体の状態を使う。同じ県が複数行に現れた場合は強い状態
 * （down > degraded > recovered）を残す。
 */
export function resolveTelecomPrefs(
  e: TelecomOutageEvent,
  regions: RegionPolygons,
): {resolved: TelecomResolvedPref[]; unresolved: string[]} {
  const strength = {down: 3, degraded: 2, recovered: 1} as const;
  const byPref = new Map<string, TelecomResolvedPref>();
  const unresolved: string[] = [];
  for (const area of e.areas ?? []) {
    if (!area || typeof area.name !== 'string' || area.name === '') continue;
    const prefName = resolvePrefectureName(area.name);
    if (!prefName) {
      unresolved.push(area.name);
      continue;
    }
    const status = area.status ?? e.status;
    const existing = byPref.get(prefName);
    if (existing && strength[existing.status] >= strength[status]) continue;
    byPref.set(prefName, {
      prefName,
      status,
      regionNames: prefRegionNames(regions, prefName),
    });
  }
  // 📌 EEW 細分区域が引けない都道府県は塗れないため未解決扱い
  const resolved: TelecomResolvedPref[] = [];
  for (const pref of byPref.values()) {
    if (pref.regionNames.length > 0) resolved.push(pref);
    else unresolved.push(pref.prefName);
  }
  return {resolved, unresolved};
}

// 📋 通信障害レポートのパネル項目
export function telecomOutagePanelItems(
  e: TelecomOutageEvent,
  resolved: TelecomResolvedPref[],
  unresolved: string[],
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [];
  items.push({
    label: '状態',
    sub: 'Status',
    values: [telecomOutageStatusLabel(e.status)],
    kind: 'grade',
    color: colorHex(telecomOutageColor(e)),
  });
  if (knownDisplayName(e.carrierName)) {
    items.push({
      label: '事業者',
      sub: 'Carrier',
      values: [e.carrierName],
      kind: 'value',
    });
  }
  if (resolved.length > 0) {
    // 📌 全都道府県規模では名前を並べ切れないため、先頭3件＋
    // 「ほかN件」で件数が合う形にする（Embed と同じ作法）
    const prefNames = resolved.map(r => r.prefName);
    const areaValue =
      prefNames.length > 3
        ? `${prefNames.slice(0, 3).join('、')} ほか${prefNames.length - 3}件`
        : prefNames.join('、');
    items.push({
      label: '影響エリア',
      sub: 'Areas',
      values: [areaValue],
      kind: 'epicenter',
      note:
        unresolved.length > 0
          ? `都道府県単位で特定できないエリア${unresolved.length}件（${unresolved.slice(0, 2).join('、')}${unresolved.length > 2 ? ' ほか' : ''}）は表示していません`
          : '県単位の表示（一部地域のみの場合を含む）',
    });
  }
  if (e.startedAt) {
    items.push({
      label: '発生',
      sub: 'Started',
      values: dateValues(isoToJstLabel(e.startedAt)),
      kind: 'date',
    });
  }
  if (e.status === 'recovered' && e.endedAt) {
    items.push({
      label: '復旧',
      sub: 'Recovered',
      values: dateValues(isoToJstLabel(e.endedAt)),
      kind: 'date',
    });
  }
  // 📐 あふれる場合は発生・復旧の日時から落とす
  return dropPanelItemsToFit(
    items,
    i => i.label === '発生' || i.label === '復旧',
  );
}

// 📐 画角のアンカーを決める。東京都の伊豆・小笠原諸島のよう
// に、本土から大きく離れた島嶼区域まで外接矩形へ含めると、
// 関東だけの障害でも画角が全国規模へ広がってしまう。対象が
// 少数県（地方規模）のときだけ、緯度幅が 5.5 度を超える間は
// 最も外れた区域を画角の決定から外す（塗り自体は全区域へ
// 行い、外した区域は全国概観図と画角内に入る範囲で見える）。
// 全国規模の障害では全国画角が正しいため、この絞り込みは
// 働かない。
export function telecomViewAnchors(
  regions: RegionPolygons,
  names: string[],
  prefCount: number,
): {lat: number; lon: number}[] {
  const anchors = regionAnchors(regions, names);
  if (prefCount > 6 || anchors.length === 0) return anchors;
  const centerOf = (name: string): {lat: number; lon: number} | null => {
    const bbox = regionPolygonsBbox(regions[name]?.polygons ?? []);
    return bbox
      ? {
          lat: (bbox.latMin + bbox.latMax) / 2,
          lon: (bbox.lonMin + bbox.lonMax) / 2,
        }
      : null;
  };
  let kept = [...names];
  const latSpan = (list: string[]): number => {
    const lats = list
      .map(n => centerOf(n)?.lat)
      .filter((v): v is number => v !== null);
    return lats.length > 0 ? Math.max(...lats) - Math.min(...lats) : 0;
  };
  while (kept.length > 1 && latSpan(kept) > 5.5) {
    // 📌 中心から最も離れた区域を1つ外す
    const centers = kept
      .map(n => ({n, c: centerOf(n)}))
      .filter(x => x.c !== null);
    const meanLat =
      centers.reduce((s, x) => s + (x.c?.lat ?? 0), 0) / centers.length;
    const meanLon =
      centers.reduce((s, x) => s + (x.c?.lon ?? 0), 0) / centers.length;
    let farthest = kept[0];
    let farthestD = -1;
    for (const {n, c} of centers) {
      const d = (c!.lat - meanLat) ** 2 + (c!.lon - meanLon) ** 2;
      if (d > farthestD) {
        farthestD = d;
        farthest = n;
      }
    }
    kept = kept.filter(n => n !== farthest);
  }
  return regionAnchors(regions, kept);
}

/**
 * 📶 通信障害情報レポート形式マップの PNG を生成する。
 * 影響エリアを都道府県へ1件も解決できなければ null。
 */
export async function buildTelecomOutageMapPng(
  e: TelecomOutageEvent,
  regions: RegionPolygons | null,
  opts: {now?: Date} = {},
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
): Promise<Buffer | null> {
  if (!regions) return null;
  const {resolved, unresolved} = resolveTelecomPrefs(e, regions);
  if (resolved.length === 0) return null;
  // 🗺️ 都道府県ごとに状態色で塗る（細分区域の束＝都道府県範囲）
  const scaleByName = new Map<string, number>();
  const colorByName = new Map<string, string>();
  const allNames: string[] = [];
  for (const pref of resolved) {
    const color =
      pref.status === 'recovered'
        ? '#43a047'
        : pref.status === 'down'
          ? '#d32f2f'
          : '#ef6c00';
    for (const name of pref.regionNames) {
      scaleByName.set(name, 10);
      colorByName.set(name, color);
      allNames.push(name);
    }
  }
  const regionFill: RegionFillSpec = {regions, scaleByName, colorByName};
  const items = telecomOutagePanelItems(e, resolved, unresolved);
  return assembleReportMap({
    titleMain: e.status === 'recovered' ? '通信障害復旧' : '通信障害情報',
    titleSub: 'Telecom Outage',
    issueTime: e.reportedAt
      ? isoToJstLabel(e.reportedAt)
      : e.startedAt
        ? isoToJstLabel(e.startedAt)
        : '',
    points: [],
    hypo: null,
    viewCoords: telecomViewAnchors(regions, allNames, resolved.length),
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: `地図: 国土地理院 / 出典: ${e.carrierName || '通信事業者'} 通信障害情報｜ATLAS 編集電文`,
    labelMode: 'plan',
    regionFill,
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
