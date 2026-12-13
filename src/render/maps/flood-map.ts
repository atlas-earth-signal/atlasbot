// ==========================================
// 🏞️ 指定河川洪水予報レポート形式マップ（1280×720）
// ==========================================
// 📌 対象河川を河川マスター（ATLAS /v1/master/rivers、河川名 →
// ポリライン）で引き、重要度の色でなぞって強調する。ビューは
// ポリラインの外接矩形へ合わせる。
// 📌 河川がマスターに無い場合は null（Embed のみ）。河川名の
// 推測や近似はしない。
import type {SKRSContext2D} from '@napi-rs/canvas';
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {floodStationLines} from '../../domain/presentation/flood.js';
import type {FloodEvent} from '../../domain/types.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  fitPanelListText,
  panelYsFor,
  type OverviewLineSpec,
  type ReportPanelItem,
} from './core.js';

// 📦 ATLAS /v1/master/rivers の形式（ポリラインは [経度, 緯度]）。
// v2 (ハブ側の仕様) は (水系名, 河川名) キーの systems を正とし、
// 河川名だけのフォールバック索引 rivers を併せ持つ。v1 形式
// (systems 無し) もそのまま読める
export interface RiversMaster {
  version?: string;
  systems?: Record<string, Record<string, {lines: [number, number][][]}>>;
  rivers: Record<string, {lines: [number, number][][]}>;
}

// 🎨 重要度ごとの線色（Embed の floodColor と同じ段階）
export function floodSeverityColor(
  e: Pick<FloodEvent, 'severity' | 'cancelled'>,
): string {
  if (e.cancelled || e.severity <= 0) return '#43a047';
  if (e.severity >= 5) return '#8e24aa';
  if (e.severity === 4) return '#d32f2f';
  if (e.severity === 3) return '#ef6c00';
  return '#f9a825';
}

// 📌 同名河川の分離に使う近接しきい値（度）。マスターは河川名
// だけをキーにするため、同名の別河川（例: 茨城県の小貝川と
// 愛媛県付近の小貝川）が1エントリに混ざることがある。線同士の
// 外接矩形がこの距離以内なら同じ河川の続きとみなす
export const RIVER_CLUSTER_GAP_DEG = 0.25;

/**
 * 🏞️ 線群を近接クラスタへ分け、点数が最大のクラスタの線だけを
 * 返す（純粋関数）。同名の別河川が混ざったマスターでも、予報
 * 対象の本流域だけを描くための分離。クラスタが1つなら全線を
 * そのまま返す。
 */
export function mainLineCluster(
  lines: [number, number][][],
): [number, number][][] {
  const valid = (lines ?? []).filter(l => Array.isArray(l) && l.length > 0);
  if (valid.length <= 1) return valid;
  const bboxes = valid.map(line => {
    let lonMin = Infinity;
    let lonMax = -Infinity;
    let latMin = Infinity;
    let latMax = -Infinity;
    for (const [lon, lat] of line) {
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      lonMin = Math.min(lonMin, lon);
      lonMax = Math.max(lonMax, lon);
      latMin = Math.min(latMin, lat);
      latMax = Math.max(latMax, lat);
    }
    return {lonMin, lonMax, latMin, latMax};
  });
  // 📌 Union-Find で近接する線を束ねる
  const parent = valid.map((_, i) => i);
  const find = (i: number): number =>
    parent[i] === i ? i : (parent[i] = find(parent[i]));
  const near = (
    a: (typeof bboxes)[number],
    b: (typeof bboxes)[number],
  ): boolean =>
    a.lonMin - RIVER_CLUSTER_GAP_DEG <= b.lonMax &&
    b.lonMin - RIVER_CLUSTER_GAP_DEG <= a.lonMax &&
    a.latMin - RIVER_CLUSTER_GAP_DEG <= b.latMax &&
    b.latMin - RIVER_CLUSTER_GAP_DEG <= a.latMax;
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      if (near(bboxes[i], bboxes[j])) parent[find(i)] = find(j);
    }
  }
  const clusters = new Map<
    number,
    {lines: [number, number][][]; points: number}
  >();
  valid.forEach((line, i) => {
    const root = find(i);
    const c = clusters.get(root) ?? {lines: [], points: 0};
    c.lines.push(line);
    c.points += line.length;
    clusters.set(root, c);
  });
  let best: [number, number][][] = valid;
  let bestPoints = -1;
  for (const c of clusters.values()) {
    if (c.points > bestPoints) {
      bestPoints = c.points;
      best = c.lines;
    }
  }
  return best;
}

/**
 * 🏞️ 河川名の列のうち、マスターで引けるものの線を返す。
 * 線は同名河川の混入を除いた主クラスタに限る。洪水予報のほか、
 * 河川観測値・ダム諸量の地図（河川名だけが地理アンカー）でも
 * 同じ解決を使う。
 */
export function resolveRiverLinesByNames(
  names: readonly string[],
  rivers: RiversMaster['rivers'] | null,
): {name: string; lines: [number, number][][]}[] {
  if (!rivers) return [];
  const unique = [
    ...new Set((names ?? []).filter(n => typeof n === 'string' && n !== '')),
  ];
  const out: {name: string; lines: [number, number][][]}[] = [];
  for (const name of unique) {
    const entry = rivers[name];
    if (entry && Array.isArray(entry.lines) && entry.lines.length > 0) {
      out.push({name, lines: mainLineCluster(entry.lines)});
    }
  }
  return out;
}

/**
 * 🏞️ 水系名と河川名でマスターを引く（河川観測値・ダム諸量用）。
 * v2 マスターの systems に (水系名, 河川名) があればその線を
 * 返し、同名河川の混線を水系で断ち切る。systems に無い場合
 * （v1 マスター、水系の表記ゆれ等）は河川名だけの解決へ
 * 倒す。どちらでも線は主クラスタに限る（混線への防御として
 * 併用する）。
 */
export function resolveRiverLinesForSystem(
  systemName: string | null | undefined,
  riverName: string,
  master: RiversMaster | null,
): {name: string; lines: [number, number][][]}[] {
  if (!master) return [];
  const entry =
    systemName && master.systems
      ? master.systems[systemName]?.[riverName]
      : undefined;
  if (entry && Array.isArray(entry.lines) && entry.lines.length > 0) {
    return [{name: riverName, lines: mainLineCluster(entry.lines)}];
  }
  return resolveRiverLinesByNames([riverName], master.rivers ?? null);
}

/**
 * 🏞️ イベントの対象河川のうち、マスターで引けるものの線を返す。
 * river 本体 → rivers の順に探し、引けたもの全てを対象にする。
 * 線は同名河川の混入を除いた主クラスタに限る。
 */
export function resolveRiverLines(
  e: FloodEvent,
  rivers: RiversMaster['rivers'] | null,
): {name: string; lines: [number, number][][]}[] {
  return resolveRiverLinesByNames([e.river, ...(e.rivers ?? [])], rivers);
}

// 📍 線群の外接矩形の四隅（ビュー決定専用）
export function riverAnchors(
  resolved: {lines: [number, number][][]}[],
): {lat: number; lon: number}[] {
  let lonMin = Infinity;
  let lonMax = -Infinity;
  let latMin = Infinity;
  let latMax = -Infinity;
  for (const r of resolved) {
    for (const line of r.lines) {
      for (const [lon, lat] of line ?? []) {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        lonMin = Math.min(lonMin, lon);
        lonMax = Math.max(lonMax, lon);
        latMin = Math.min(latMin, lat);
        latMax = Math.max(latMax, lat);
      }
    }
  }
  if (!Number.isFinite(lonMin)) return [];
  return [
    {lat: latMin, lon: lonMin},
    {lat: latMin, lon: lonMax},
    {lat: latMax, lon: lonMin},
    {lat: latMax, lon: lonMax},
  ];
}

// 📋 洪水予報レポートのパネル項目
// 📌 undrawnCount は河川マスターで引けず地図に描かれなかった
// 対象河川の件数。パネルには全河川名が並ぶため、描かれていな
// い分があることを注記に残す
export function floodPanelItems(
  e: FloodEvent,
  undrawnCount = 0,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [
    {
      label: '種別',
      sub: 'Category',
      values: [e.category || '指定河川洪水予報'],
      kind: 'grade',
      color: floodSeverityColor(e),
    },
  ];
  if (e.cancelled) {
    items.push({
      label: '状況',
      sub: 'Status',
      values: ['解除'],
      kind: 'value',
    });
  }
  items.push({
    label: '発表日時',
    sub: 'Date',
    values: dateValues(isoToJstLabel(e.reportDatetime)),
    kind: 'date',
  });
  if (e.area) {
    items.push({
      label: '予報区域',
      sub: 'Forecast Area',
      values: [e.area],
      kind: 'epicenter',
    });
  }
  const riverNames = [
    ...new Set([e.river, ...(e.rivers ?? [])].filter(Boolean)),
  ];
  if (riverNames.length > 0) {
    items.push({
      label: '対象河川',
      sub: 'Rivers',
      values: [fitPanelListText(riverNames, 2)],
      kind: 'epicenter',
      note:
        undrawnCount > 0
          ? `対象河川${undrawnCount}件は特定できず表示していません`
          : undefined,
    });
  }
  const stationLines = floodStationLines(e);
  if (stationLines.length > 0) {
    const rest = (e.stations?.length ?? 0) - stationLines.length;
    items.push({
      label: '対象観測所の現況',
      sub: 'Stations',
      values: [stationLines[0]],
      kind: 'epicenter',
      note:
        stationLines.length > 1 || rest > 0
          ? `ほか${stationLines.length - 1 + rest}観測所`
          : undefined,
    });
  }
  if (e.office) {
    // 📌 洪水予報の発表官署は「河川事務所＋気象台」で長くなる
    // ため、折り返せる epicenter 形式で出す
    items.push({
      label: '発表官署',
      sub: 'Office',
      values: [e.office],
      kind: 'epicenter',
    });
  }
  return dropPanelItemsToFit(
    items,
    i => i.label === '発表官署' || i.label === '対象観測所の現況',
  );
}

// 🏞️ 対象河川の線を指定色でなぞる下地描画。洪水予報（重要度色）
// のほか、河川観測値・ダム諸量の地図でも同じなぞり方を使う
export function riverLineUnderlay(
  resolved: {name: string; lines: [number, number][][]}[],
  color: string,
): () => (
  ctx: SKRSContext2D,
  toPx: (lat: number, lon: number) => {x: number; y: number},
) => void {
  return () => (ctx, toPx) => {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const r of resolved) {
      for (const line of r.lines) {
        (line ?? []).forEach(([lon, lat], i) => {
          const {x, y} = toPx(lat, lon);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
      }
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
}

/**
 * 🗺️ 全国概観図用の線群指定を作る（純粋関数）。解決済みの河川線
 * （主クラスタ防御済み）はメイン図の下地と同じ線であり、それを
 * [経度, 緯度] から緯度経度へ読み替えて概観図にもなぞる。河川
 * 観測値・ダム諸量でも同じ変換を使う。
 */
export function riverOverviewLines(
  resolved: {name: string; lines: [number, number][][]}[],
  color: string,
): OverviewLineSpec {
  const lines: {lat: number; lon: number}[][] = [];
  for (const r of resolved) {
    for (const line of r.lines) {
      const pts = (line ?? [])
        .filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))
        .map(([lon, lat]) => ({lat, lon}));
      if (pts.length > 0) lines.push(pts);
    }
  }
  return {lines, color};
}

/**
 * 🏞️ 指定河川洪水予報レポート形式マップの PNG を生成する。
 * 対象河川がマスターに無ければ null。
 */
export async function buildFloodMapPng(
  e: FloodEvent,
  rivers: RiversMaster['rivers'] | null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  const resolved = resolveRiverLines(e, rivers);
  if (resolved.length === 0) return null;
  const anchors = riverAnchors(resolved);
  if (anchors.length === 0) return null;
  // 📌 対象河川のうちマスターで引けなかった件数（解決側と同じ
  // 名前集合で数える。パネルの注記用）
  const uniqueNames = [
    ...new Set(
      [e.river, ...(e.rivers ?? [])].filter(
        n => typeof n === 'string' && n !== '',
      ),
    ),
  ];
  const undrawnCount = uniqueNames.length - resolved.length;
  const items = floodPanelItems(e, undrawnCount);
  return assembleReportMap({
    titleMain: '指定河川洪水予報',
    titleSub: 'Flood Forecast',
    issueTime: isoToJstLabel(e.reportDatetime),
    points: [],
    hypo: null,
    viewCoords: anchors,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 指定河川洪水予報｜ATLAS 編集電文',
    labelMode: 'plan',
    underlayFor: riverLineUnderlay(resolved, floodSeverityColor(e)),
    overviewLines: riverOverviewLines(resolved, floodSeverityColor(e)),
    now: opts.now,
  });
}
