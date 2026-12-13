// ==========================================
// 🌋 火山レポート形式マップ（1280×720）
// ==========================================
// 📌 火山系（噴火速報 / 噴火警報・予報 / 降灰予報 / 解説情報 /
// 観測報）の通知に添付する地図。火口位置を震源の × 印とは別の
// 三角形マーカー（▲）で示し、概観図にも同じ印を出す。
// 📍 座標の解決順: イベント自身の lat/lon（ハブが付与した場合）
// → 火山マスター（ATLAS /v1/master/volcanoes、55 火山）の名前
// 解決。どちらも引けなければ null（Embed のみで通知する）。
// 📌 火山マスターの名前は「霧島山（新燃岳）」のような火口限定の
// 表記を含むため、完全一致 → 括弧を落とした山名での一致の順に
// 試す。
// 🗾 画角: 震源のみをエンジンへ渡すと、ビューは最大ズームでも
// タイル境界への吸着で火山が中心から最大1タイルずれる。
// 台風（位置中心の枠＋吸着なし）と同じ作法にし、対象
// 市町村がある種別（降灰予報・噴火警報・予報など）は市町村の
// 代表点も範囲決めに含め、火山と対象市町村の全てがメイン図に
// 収まる画角にする。
// 🌋 詳細の図化（噴煙ウェッジ・降灰範囲ポリゴン・噴石圏・
// 対象市町村の代表点マーカー）は volcano-diagram.ts が担う。
// 火山名ラベルは ▲ マーカーに被らない位置へ置く
// （hypoLabelAvoidsMarker）。
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {
  volcanoColor,
  volcanoTargetAreas,
} from '../../domain/presentation/volcano.js';
import type {VolcanoEvent} from '../../domain/types.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  isValidCoord,
  panelYsFor,
  type PanelLadderSpec,
  type ReportPanelItem,
} from './core.js';
import {
  resolveMunicipality,
  type MunicipalitiesMaster,
} from './municipalities.js';
import {colorHex} from './river-map.js';
import {
  ASH_DOT_COLOR,
  plumeDirectionBearing,
  plumeWedgePolygon,
  volcanoDiagramLegend,
  volcanoDiagramUnderlay,
  volcanoDiagramViewCoords,
} from './volcano-diagram.js';

// 📦 ATLAS /v1/master/volcanoes の形式
export interface VolcanoesMaster {
  volcanoes: {name: string; lat: number; lon: number}[];
}

// 🌋 名前の正規化（火口限定の括弧書きを落とす）
function baseVolcanoName(name: string): string {
  return name.replace(/（[^）]*）$/, '').trim();
}

/**
 * 📍 火山の座標を解決する。イベントの座標が優先で、無ければ
 * マスターを名前で引く（完全一致 → 山名一致 → 前方一致）。
 * 解決できなければ null。
 */
export function resolveVolcanoCoord(
  e: Pick<VolcanoEvent, 'volcanoName' | 'lat' | 'lon'>,
  volcanoes: VolcanoesMaster['volcanoes'] | null,
): {lat: number; lon: number} | null {
  if (isValidCoord(e.lat, e.lon) && !(e.lat === 0 && e.lon === 0)) {
    return {lat: e.lat as number, lon: e.lon as number};
  }
  const list = (volcanoes ?? []).filter(
    v => v && typeof v.name === 'string' && isValidCoord(v.lat, v.lon),
  );
  const exact = list.find(v => v.name === e.volcanoName);
  if (exact) return {lat: exact.lat, lon: exact.lon};
  const base = baseVolcanoName(e.volcanoName ?? '');
  if (base) {
    const byBase = list.find(
      v =>
        baseVolcanoName(v.name) === base ||
        v.name.startsWith(base) ||
        base.startsWith(baseVolcanoName(v.name)),
    );
    if (byBase) return {lat: byBase.lat, lon: byBase.lon};
  }
  return null;
}

// 🗾 対象市町村が無い（または引けない）場合の、火山中心の枠の
// 半幅。台風の枠（緯度 ±3 度・経度 ±3.5 度）よりずっと狭く、
// エンジンの最大ズーム（9）のビューポート（経度幅 約2.64 度・
// 緯度幅 約1.7 度）に対して四隅が余白の内側に収まる大きさに
// してある。この半幅ならエンジンはズーム 9 を選び、吸着なし
// （freeOrigin）と併せて火山がメイン図の中心に来る
export const VOLCANO_POINT_FRAME_HALF_LAT = 0.55;
export const VOLCANO_POINT_FRAME_HALF_LON = 0.65;

// 📍 火山中心の枠の四隅（ビュー決定専用）
export function volcanoPointFrameAnchors(coord: {
  lat: number;
  lon: number;
}): {lat: number; lon: number}[] {
  return [
    {
      lat: coord.lat - VOLCANO_POINT_FRAME_HALF_LAT,
      lon: coord.lon - VOLCANO_POINT_FRAME_HALF_LON,
    },
    {
      lat: coord.lat - VOLCANO_POINT_FRAME_HALF_LAT,
      lon: coord.lon + VOLCANO_POINT_FRAME_HALF_LON,
    },
    {
      lat: coord.lat + VOLCANO_POINT_FRAME_HALF_LAT,
      lon: coord.lon - VOLCANO_POINT_FRAME_HALF_LON,
    },
    {
      lat: coord.lat + VOLCANO_POINT_FRAME_HALF_LAT,
      lon: coord.lon + VOLCANO_POINT_FRAME_HALF_LON,
    },
  ];
}

// 📝 対象市町村名（「鹿児島県鹿児島市」の形）を都道府県名と
// 市区町村名へ分ける。分けられなければ null
function splitPrefixedAreaName(
  area: string,
): {prefName: string; cityName: string} | null {
  const m = /^(.+?[都道府県])(.+)$/.exec(area.trim());
  if (!m) return null;
  return {prefName: m[1], cityName: m[2]};
}

/**
 * 🗾 火山レポートのビュー決定専用の座標列を返す（純粋関数）。
 * 対象市町村が1件でも市区町村マスターの代表点へ解決できれば
 * 「火山＋解決できた全市町村」を収める画角にし、降灰予報では
 * 降灰範囲ポリゴンの外接範囲も含める。何も引けない場合は
 * 火山中心の枠にする。
 */
export function volcanoViewCoords(
  e: Pick<VolcanoEvent, 'areas' | 'ashfall' | 'volcanoName'>,
  coord: {lat: number; lon: number},
  municipalities: MunicipalitiesMaster['municipalities'] | null,
): {lat: number; lon: number}[] {
  const areaPoints: {lat: number; lon: number}[] = [];
  for (const area of volcanoTargetAreas(e)) {
    const split = splitPrefixedAreaName(area);
    if (!split) continue;
    const entry = resolveMunicipality(municipalities, split);
    if (entry) areaPoints.push({lat: entry.lat, lon: entry.lon});
  }
  const diagramPoints = volcanoDiagramViewCoords(e, coord);
  if (areaPoints.length > 0 || diagramPoints.length > 0) {
    return [coord, ...areaPoints, ...diagramPoints];
  }
  return volcanoPointFrameAnchors(coord);
}

/**
 * 🗾 対象市町村のうち市区町村マスターで引けなかった件数を返す
 * （純粋関数）。分け方・引き方は volcanoViewCoords と同じで、
 * 引けた市町村だけが画角と詳細図化の対象になる。マスターが
 * 無い場合は判定できないため 0（注記を出さない）。
 */
export function volcanoUnresolvedAreaCount(
  e: Pick<VolcanoEvent, 'areas' | 'volcanoName'>,
  municipalities: MunicipalitiesMaster['municipalities'] | null,
): number {
  if (!municipalities) return 0;
  let count = 0;
  // 📌 火山名の混入（旧ATLASの detailAreas）は未特定に数えない
  for (const area of volcanoTargetAreas(e)) {
    const split = splitPrefixedAreaName(area);
    if (!split || !resolveMunicipality(municipalities, split)) count++;
  }
  return count;
}

// 🪜 噴火警戒レベルの段（公式のレベル表: 名称と色）。
// 色は Embed の volcanoColor の段階（3=橙／4以上=赤）を段ごと
// に展開し、下位は黄・緑で受ける（1=緑／2=黄／3=橙／4=赤／
// 5=紫。5 は「避難」で最も重い段として赤より濃い紫にする）
export const VOLCANO_LEVEL_STEPS = [
  {level: 1, name: '活火山であることに留意', color: '#43a047', darkText: false},
  {level: 2, name: '火口周辺規制', color: '#fdd835', darkText: true},
  {level: 3, name: '入山規制', color: '#ef6c00', darkText: false},
  {level: 4, name: '避難準備', color: '#d32f2f', darkText: false},
  {level: 5, name: '避難', color: '#8e24aa', darkText: false},
] as const;

/**
 * 🪜 噴火警戒レベルラダーの指定を作る（純粋関数）。レベルが
 * 1〜5 の範囲に無い（噴火速報などレベル自体が無い場合を含
 * む）場合は null を返し、呼び出し側は通常表示に倒す。現在
 * の段の名称は、電文が持つ levelName を正とし（公式表記の
 * ゆれをそのまま出す）、無い場合だけ公式表の名称を使う。
 */
export function volcanoLadderSpec(
  e: Pick<VolcanoEvent, 'level' | 'levelName'>,
): PanelLadderSpec | null {
  if (e.level === null || e.level === undefined) return null;
  const idx = VOLCANO_LEVEL_STEPS.findIndex(s => s.level === e.level);
  if (idx < 0) return null;
  return {
    steps: VOLCANO_LEVEL_STEPS.map((s, i) => ({
      label: `レベル${s.level} ${i === idx && e.levelName ? e.levelName : s.name}`,
      color: s.color,
      darkText: s.darkText,
    })),
    currentIndex: idx,
  };
}

// 📋 火山レポートのパネル項目
// 📌 unresolvedAreaCount は地図に描かれなかった対象市町村の
// 件数。件数表示（N市町村）は全件基準のため、描かれていない
// 分があることを注記に残す
export function volcanoPanelItems(
  e: VolcanoEvent,
  unresolvedAreaCount = 0,
): ReportPanelItem[] {
  const color = colorHex(volcanoColor(e));
  const items: ReportPanelItem[] = [];
  let ladderShown = false;
  if (e.level !== null && e.level !== undefined) {
    // 📌 ヒーローは噴火警戒レベルの数字。レベルの名称は次の
    // 項目で示す
    items.push({
      label: '噴火警戒レベル',
      sub: 'Alert Level',
      values: [`${e.level}`],
      kind: 'big',
      color,
    });
    const ladder = volcanoLadderSpec(e);
    if (ladder) {
      ladderShown = true;
      // 🪜 レベルが 1〜5 に収まる場合は段階ラダーを出す。
      // 現在の段に名称が出るため「レベル名称」項目は置かない
      items.push({
        label: '警戒レベルの段階',
        sub: 'Level Ladder',
        values: [],
        kind: 'ladder',
        ladder,
      });
    } else if (e.levelName) {
      items.push({
        label: 'レベル名称',
        sub: 'Level Name',
        values: [e.levelName],
        kind: 'value',
      });
    }
  } else {
    // 📌 レベルが無い種別（噴火速報など）は種別名をヒーローにする
    items.push({
      label: '種別',
      sub: 'Category',
      values: [e.category],
      kind: 'grade',
      color,
    });
  }
  items.push({
    label: '火山名',
    sub: 'Volcano',
    values: [e.volcanoName],
    kind: 'epicenter',
  });
  // 🌋 構造化詳細（ハブが型付きで運ぶ値）。持つ電文だけに出す
  if (e.eruption?.craterName) {
    items.push({
      label: '火口',
      sub: 'Crater',
      values: [e.eruption.craterName],
      kind: 'value',
    });
  }
  if (e.eruption?.time) {
    items.push({
      label: '噴火日時',
      sub: 'Eruption',
      values: dateValues(isoToJstLabel(e.eruption.time)),
      kind: 'date',
    });
  }
  const plume = e.plume ?? null;
  if (plume && (plume.direction || plume.heightAboveCraterM)) {
    const values: string[] = [];
    if (plume.direction) values.push(`流向 ${plume.direction}`);
    let note: string | undefined;
    if (plume.heightAboveCraterM) {
      if (plume.direction)
        note = `噴煙高度 火口上 ${plume.heightAboveCraterM} m`;
      else values.push(`火口上 ${plume.heightAboveCraterM} m`);
    }
    items.push({label: '噴煙', sub: 'Plume', values, kind: 'value', note});
  }
  const ash = e.ashfall ?? null;
  if (ash && (ash.windows?.length ?? 0) > 0) {
    const distances = (ash.windows ?? [])
      .map(w => w.distanceKm)
      .filter((d): d is number => typeof d === 'number');
    const maxDist = distances.length > 0 ? Math.max(...distances) : null;
    const direction =
      (ash.windows ?? []).find(w => w.direction)?.direction ?? null;
    const noteParts = [
      direction ? `${direction} 方向` : '',
      `${ash.windows.length} 時間帯`,
    ].filter(s => s !== '');
    items.push({
      label: '降灰範囲',
      sub: 'Ashfall',
      values: [
        maxDist !== null
          ? `最大 ${maxDist} km`
          : `${ash.windows.length} 時間帯`,
      ],
      kind: 'value',
      note: noteParts.join('・'),
    });
  }
  items.push({
    label: '発表日時',
    sub: 'Date',
    // 📌 ラダーを出す場合は発表日時を1行に寄せ、対象市町村が
    // あふれで落ちないようにする（ラダーが無い場合は
    // 2行表示のまま）
    values: ladderShown
      ? [isoToJstLabel(e.reportDatetime)]
      : dateValues(isoToJstLabel(e.reportDatetime)),
    kind: 'date',
  });
  // 📌 火山名の混入（旧ATLASの detailAreas）は市町村数に数えない
  const areas = volcanoTargetAreas(e);
  if (areas.length > 0) {
    // 📝 注記は先頭2件（都道府県の接頭辞は共通なら落とす）＋残件数
    const prefs = new Set(
      areas.map(a => /^(.+?[都道府県])/.exec(a)?.[1] ?? ''),
    );
    const strip = prefs.size === 1 ? [...prefs][0] : '';
    const short = areas
      .slice(0, 2)
      .map(a => (strip && a.startsWith(strip) ? a.slice(strip.length) : a));
    const rest = areas.length - short.length;
    const baseNote = short.join('、') + (rest > 0 ? ` ほか${rest}件` : '');
    items.push({
      label: '対象市町村',
      sub: 'Areas',
      values: [`${areas.length}市町村`],
      kind: 'value',
      note:
        unresolvedAreaCount > 0
          ? `${baseNote}（${unresolvedAreaCount}件は位置を特定できず表示していません）`
          : baseNote,
    });
  }
  // 📌 見出し（headline）はパネルに載せない。文章は Embed
  // （テキスト面）に一本化する
  // 📐 あふれる場合は詳細項目と対象市町村を落とす（ヒーロー・
  // 火山名・発表日時は落とさない）。末尾側から落ちるため、
  // 対象市町村 → 詳細項目の順に間引かれる
  const DROPPABLE = new Set([
    '対象市町村',
    '降灰範囲',
    '噴煙',
    '噴火日時',
    '火口',
  ]);
  const fitted = dropPanelItemsToFit(items, i => DROPPABLE.has(i.label));
  // 📌 レベルラダー＋降灰範囲がある降灰予報では対象市町村が
  // あふれて落ちるため、市町村数だけは降灰範囲の注記へ残す
  // （列挙は Embed 側が持つ）
  const ashItem = fitted.find(i => i.label === '降灰範囲');
  if (
    ashItem &&
    areas.length > 0 &&
    !fitted.some(i => i.label === '対象市町村')
  ) {
    const countNote =
      `${areas.length}市町村` +
      (unresolvedAreaCount > 0
        ? `（${unresolvedAreaCount}件は位置を特定できず表示していません）`
        : '');
    ashItem.note = ashItem.note ? `${ashItem.note}・${countNote}` : countNote;
  }
  return fitted;
}

/**
 * 🌋 火山レポート形式マップの PNG を生成する。
 * 座標を解決できなければ null。
 */
export async function buildVolcanoMapPng(
  e: VolcanoEvent,
  volcanoes: VolcanoesMaster['volcanoes'] | null,
  municipalities: MunicipalitiesMaster['municipalities'] | null = null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  const coord = resolveVolcanoCoord(e, volcanoes);
  if (!coord) return null;
  const items = volcanoPanelItems(
    e,
    volcanoUnresolvedAreaCount(e, municipalities),
  );
  // 🌫️ 噴煙ウェッジはラベル回避の対象にもする（ラベルが
  // ウェッジの上に乗ると流向が読めなくなるため）
  const bearing = plumeDirectionBearing(e.plume?.direction);
  const dotColor =
    e.category === '降灰予報' ? ASH_DOT_COLOR : colorHex(volcanoColor(e));
  return assembleReportMap({
    titleMain: `火山情報（${e.category}）`,
    titleSub: 'Volcanic Information',
    issueTime: isoToJstLabel(e.reportDatetime),
    points: [],
    hypo: coord,
    hypoMarker: 'triangle',
    hypoLabel: e.volcanoName,
    // 🗾 画角は火山（＋対象市町村）へ寄せ、原点は吸着させない。
    // 吸着させると火山が中心から最大1タイルずれる（台風の判断
    // 記録と同じ理由）
    viewCoords: volcanoViewCoords(e, coord, municipalities),
    freeOrigin: true,
    // 📝 火山名ラベルは ▲ マーカーに被らない位置へ置く
    hypoLabelAvoidsMarker: true,
    labelAvoidPolygons:
      bearing !== null ? [plumeWedgePolygon(coord, bearing)] : undefined,
    // 🌋 詳細の図化（噴煙・降灰範囲・噴石圏・対象市町村）
    underlayFor: volcanoDiagramUnderlay(e, coord, municipalities, dotColor),
    legend: volcanoDiagramLegend(e),
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁｜ATLAS 編集電文',
    labelMode: 'plan',
    // 🌋 海底火山・島嶼の火山では画角に海溝線が入るため重ねる
    trenches: true,
    now: opts.now,
  });
}
