// ==========================================
// 🔌 停電情報レポート形式マップ（1280×720）
// ==========================================
// 📌 停電に特化した形式: 県内の停電中市区町村を、市区町村ポリ
// ゴン（municipality-polygons、国土数値情報 N03 由来）で
// 戸数の帯ごとに濃淡を付けて塗る。ポリゴンが引けない市区町
// 村は代表点マーカー（半径も帯で変える）で示す。市区町村の
// 解決は municipalities マスターで都道府県を手がかりに名前
// 一致させる（同名市区町村を誤って指さないため、都道府県の
// 手がかりが必須）。
// 📌 戸数が数値で取れない市区町村（「10軒未満」のラベルだけ
// のもの等）は最も淡い帯で示し、数値があるふりをしない。
// 📌 復旧イベントは、直前の停電範囲が分かる場合は淡い緑で
// 塗る（どの範囲が復旧したかが情報価値になる。警報・熱中症
// の解除と同じ扱い）。範囲が分からなければ都道府県の画角だ
// けで出し、塗りはしない。
// 📌 市区町村が1件も解決できなければ null（Embed のみ）。
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {
  powerOutageColor,
  powerOutageTotalLabel,
} from '../../domain/presentation/power-outage.js';
import {knownDisplayName} from '../../domain/presentation/common.js';
import type {
  PowerOutageEvent,
  PowerOutageMunicipality,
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
import {colorHex} from './river-map.js';

// 🎨 戸数の帯ごとの塗り色（停電の深刻度ラダー。赤→橙→黄→
// 淡黄。Embed の色は合計基準のため、市区町村の帯は同じ系譜
// の段階色で表す）
export function powerOutageBandColor(
  m: Pick<PowerOutageMunicipality, 'households' | 'lessThan'>,
): string {
  if (typeof m.households === 'number' && Number.isFinite(m.households)) {
    if (m.households >= 1000) return '#d32f2f';
    if (m.households >= 300) return '#ef6c00';
    if (m.households >= 100) return '#f9a825';
    if (m.households >= 10) return '#fdd835';
  }
  // 📌 数値が無い・10軒未満は最も淡い帯（数値があるふりをしない）
  return '#fff59d';
}

// 🎨 復旧時の淡い緑（範囲が復旧したことを示す）
export const POWER_OUTAGE_RECOVERED_FILL = '#66bb6a';

// 📍 解決済み市区町村（マスターのエントリ＋イベント側の値）
export interface PowerOutageResolved {
  entry: MunicipalityEntry;
  muni: PowerOutageMunicipality;
  color: string;
}

/**
 * 📍 イベントの市区町村をマスターで解決する。解決できない
 * 市区町村は落とす（推測で置かない）。並びはイベントの保持
 * 順（戸数の降順想定）を保つ。
 */
export function resolvePowerOutageMunicipalities(
  e: PowerOutageEvent,
  master: MunicipalitiesMaster['municipalities'] | null,
): PowerOutageResolved[] {
  if (!master) return [];
  const recovered = e.status === 'recovered';
  const out: PowerOutageResolved[] = [];
  for (const muni of e.municipalities ?? []) {
    if (!muni || typeof muni.name !== 'string' || muni.name === '') continue;
    // 📌 解決の順序は 完全一致 → 郡名プレフィックスを落とした
    // 名前での一致。正規化はマスター検索にだけ使い、イベントの
    // 名前（表示用）には手を入れない
    let entry = resolveMunicipality(master, {
      prefCode: e.prefCode || null,
      prefName: e.prefName,
      cityName: muni.name,
    });
    if (!entry) {
      const stripped = stripCountyPrefix(muni.name);
      if (stripped !== muni.name) {
        entry = resolveMunicipality(master, {
          prefCode: e.prefCode || null,
          prefName: e.prefName,
          cityName: stripped,
        });
      }
    }
    if (!entry) continue;
    out.push({
      entry,
      muni,
      color: recovered
        ? POWER_OUTAGE_RECOVERED_FILL
        : powerOutageBandColor(muni),
    });
  }
  return out;
}

// 📌 郡名プレフィックスの除去。中国電力ネットワークのように、
// 発表側が「熊毛郡 田布施町」（郡名＋空白＋町村名）の形で出す
// ことがある。マスターは町村名だけ（「田布施町」）を持つため、
// そのままでは名前解決できない。先頭の「<郡名>郡」＋任意の空白
// （半角・全角）だけを落とす。誤爆を防ぐ条件は2つ:
// - 郡名部分に市区町村の字（市区町村郡）を含まない（「郡山市」
//   のように郡が先頭の名前は対象にならない）
// - 残りが町・村で終わる場合だけ落とす。郡に属するのは町村だ
//   けで市は郡に属さないため、「大和郡山市」（残りが「山市」）
//   のような市名の一部を郡名と誤認しない
// 除去後に何も残らなければ元の名前を返す（郡名だけの名前は
// 落とさない）
const COUNTY_PREFIX_RE = /^[^市区町村郡]+郡[ 　]*/;

export function stripCountyPrefix(name: string): string {
  const m = COUNTY_PREFIX_RE.exec(name);
  if (!m) return name;
  const rest = name.slice(m[0].length);
  if (rest === '' || !/[町村]$/.test(rest)) return name;
  return rest;
}

// 📋 停電レポートのパネル項目
export function powerOutagePanelItems(
  e: PowerOutageEvent,
  resolved: PowerOutageResolved[],
  unresolvedCount: number,
): ReportPanelItem[] {
  const recovered = e.status === 'recovered';
  const items: ReportPanelItem[] = [];
  const totalLabel = powerOutageTotalLabel(e);
  if (totalLabel) {
    items.push({
      label: recovered ? '復旧前の停電戸数' : '停電戸数（合計）',
      sub: 'Households',
      values: [totalLabel],
      kind: 'big',
      color: colorHex(powerOutageColor(e)),
    });
  } else {
    items.push({
      label: '状態',
      sub: 'Status',
      values: [recovered ? '復旧' : '停電中'],
      kind: 'grade',
      color: colorHex(powerOutageColor(e)),
    });
  }
  const utility = knownDisplayName(e.utilityName);
  if (utility) {
    items.push({
      label: '事業者',
      sub: 'Utility',
      values: [utility],
      kind: 'value',
    });
  }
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
    const top = [...resolved]
      .sort((a, b) => (b.muni.households ?? -1) - (a.muni.households ?? -1))
      .slice(0, 3)
      // 📌 表示名は発表側の元の名前のまま（郡名つきで解決した
      // 市区町村も「熊毛郡 田布施町」と出す。正規化した名前は
      // マスター検索専用）
      .map(r =>
        r.muni.householdsLabel
          ? `${r.muni.name} ${r.muni.householdsLabel}`
          : r.muni.name,
      );
    items.push({
      label: recovered ? '復旧した市区町村' : '停電中の市区町村',
      sub: 'Municipalities',
      values: [`${resolved.length}市区町村`],
      kind: 'value',
      note: top.join('、'),
    });
  }
  if (e.reportedAt) {
    items.push({
      label: '出典時点',
      sub: 'Reported',
      values: dateValues(isoToJstLabel(e.reportedAt)),
      kind: 'date',
    });
  }
  // 📐 あふれる場合は市区町村の内訳から落とす
  return dropPanelItemsToFit(
    items,
    i => i.label === '停電中の市区町村' || i.label === '復旧した市区町村',
  );
}

/**
 * 🔌 停電情報レポート形式マップの PNG を生成する。
 * 市区町村が1件も特定できなければ null。市区町村ポリゴンが
 * 引ける市区町村は戸数の帯色で塗り、引けない市区町村は代表
 * 点マーカーで示す。
 */
export async function buildPowerOutageMapPng(
  e: PowerOutageEvent,
  master: MunicipalitiesMaster['municipalities'] | null,
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  const resolved = resolvePowerOutageMunicipalities(e, master);
  if (resolved.length === 0) return null;
  const unresolvedCount = (e.municipalities?.length ?? 0) - resolved.length;
  // 🗺️ ポリゴンが引ける市区町村は帯色で塗る（市区町村ごとに
  // 色が違うため、塗り指定は市区町村単位で組み立てる）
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
      // 📌 ポリゴンが引けない市区町村は代表点マーカーで示す。
      // 半径も戸数の帯で変える（帯色と対応させる）
      const band = r.muni.households ?? 0;
      points.push({
        name: r.entry.name,
        lat: r.entry.lat,
        lon: r.entry.lon,
        rank: 100 + Math.min(900, band),
        radius: band >= 1000 ? 13 : band >= 100 ? 11 : 9,
        color: r.color,
        markerLabel: '',
        darkLabel: r.color === '#fdd835' || r.color === '#fff59d',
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
  // 📐 画角は塗りの範囲へ寄せ、塗りが無ければ県全体→代表点の
  // 順で決める
  const viewCoords =
    fillAnchors.length > 0
      ? fillAnchors
      : points.length > 0
        ? points.map(p => ({lat: p.lat, lon: p.lon}))
        : prefectureAnchors(master, e.prefCode);
  const items = powerOutagePanelItems(e, resolved, unresolvedCount);
  return assembleReportMap({
    titleMain: e.status === 'recovered' ? '停電復旧' : '停電情報',
    titleSub: 'Power Outage',
    issueTime: e.reportedAt ? isoToJstLabel(e.reportedAt) : '',
    points,
    hypo: null,
    viewCoords,
    // 📐 市区町村規模へ寄せる（最小スパンとタイル吸着で画角が
    // 広がり・ずれて対象が小さく/端に寄るのを防ぐ）
    freeOrigin: true,
    minSpan: {lat: 0.35, lon: 0.45},
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: `地図: 国土地理院 / 出典: ${e.utilityName || '電力会社'} 停電情報｜ATLAS 編集電文`,
    labelMode: 'plan',
    regionFill,
    // 🏙️ 表示範囲内の全市区町村の境界線を塗りの下に敷く
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
