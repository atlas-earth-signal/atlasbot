// ==========================================
// 🏠 避難情報レポート形式マップ（1280×720）
// ==========================================
// 📌 対象市区町村を市区町村マスター（ATLAS /v1/master/
// municipalities、代表点）で引き、対象市区町村へ寄せた画角に
// マーカーを最大警戒レベルの色で置く。色は Embed
// （evacuationColor）と完全に揃える: L3 赤 / L4 紫 / L5 黒 /
// レベル不明はオレンジ / 解除は灰色。
// 🗺️ 市区町村ポリゴン（ATLAS /v1/master/municipality-polygons、
// 国土数値情報 N03-2024 由来）が引ける場合は、その境界も同じ
// 色で塗り、画角も塗りの範囲へ寄せる。塗りは実ポリゴン
// （本物の形状）がある場合だけ行い、引けない市区町村は
// マーカーのみで示す（分かったふりをしない）。地区
// （districts）単位の形状データは無いため、地区の描画は
// 行わない。
// 📐 画角は市区町村へ寄せる（都道府県全体へ寄せると対象が
// 小さく見えるため）。都道府県・全国との位置関係は
// 全国概観図（マーカーの点が出る）が担う。
// 📍 解決は市区町村コード（埼玉県のみ JIS 5桁を持つ）→
// 都道府県つきの名前一致の順。どちらも引けなければ null
// （Embed のみ）。
// 📌 出典は Embed と同じく由来で出し分ける: 公式ポータル由来
// は「都道府県防災ポータル」、非公式フォールバック（Yahoo!
// 天気・災害）由来は媒体名をクレジットに明記する。
import {
  evacuationColor,
  evacuationLevelLabel,
} from '../../domain/presentation/evacuation.js';
import type {EvacuationEvent} from '../../domain/types.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  panelYsFor,
  type MapPoint,
  type PanelLadderSpec,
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
import {colorHex} from './river-map.js';

// 📝 地図クレジット（由来で出し分ける。Embed の出典ラベルと
// 同じ規則）
export function evacuationMapCredit(
  e: Pick<EvacuationEvent, 'official'>,
): string {
  return e.official
    ? '地図: 国土地理院 / 出典: 都道府県防災ポータル｜ATLAS 編集電文'
    : '地図: 国土地理院 / 出典: Yahoo!天気・災害｜ATLAS 編集電文';
}

// 🪜 警戒レベルの段（公式スキーム: 名称と色）。色は公式の
// 段階色（2=黄／3=赤／4=紫／5=黒）に Embed の evacuationColor
// 正典（3=#d32f2f／4=#8e24aa／5=#212121）を合わせ、レベル1は
// 公式資料の水色にする。レベル4（避難指示）・レベル5（緊急
// 安全確保）は、住民の行動が切り替わる段として公式スキーム
// どおり強調する（非現在でもラベルを段色で出す）
export const EVACUATION_LEVEL_STEPS = [
  {
    level: 1,
    name: '早期注意情報',
    color: '#4fc3f7',
    darkText: true,
    emphasized: false,
  },
  {
    level: 2,
    name: '大雨・洪水・高潮注意報',
    color: '#fdd835',
    darkText: true,
    emphasized: false,
  },
  {
    level: 3,
    name: '高齢者等避難',
    color: '#d32f2f',
    darkText: false,
    emphasized: false,
  },
  {
    level: 4,
    name: '避難指示',
    color: '#8e24aa',
    darkText: false,
    emphasized: true,
  },
  // 📌 レベル5の段色は黒（#212121）で暗地では読めないため、
  // 強調ラベルだけ明色にする（公式の黒帯＋白文字の関係）
  {
    level: 5,
    name: '緊急安全確保',
    color: '#212121',
    darkText: false,
    emphasized: true,
    labelColor: '#e0e0e0',
  },
] as const;

/**
 * 🪜 警戒レベルラダーの指定を作る（純粋関数）。出すのは
 * 発令中で最大警戒レベルが 1〜5 に収まる場合だけ。解除と
 * レベル不明の発令では null を返し、通常表示に倒す。ラダー
 * が示すのはイベント全体の最大レベル（maxLevel）で、地区
 * ごとの内訳は対象地区の項目が担う。
 */
export function evacuationLadderSpec(
  e: Pick<EvacuationEvent, 'status' | 'maxLevel'>,
): PanelLadderSpec | null {
  if (e.status === 'lifted') return null;
  if (e.maxLevel === null || e.maxLevel === undefined) return null;
  const idx = EVACUATION_LEVEL_STEPS.findIndex(s => s.level === e.maxLevel);
  if (idx < 0) return null;
  return {
    steps: EVACUATION_LEVEL_STEPS.map(s => ({
      label: `レベル${s.level} ${s.name}`,
      color: s.color,
      darkText: s.darkText,
      emphasized: s.emphasized,
      labelColor: 'labelColor' in s ? s.labelColor : undefined,
    })),
    currentIndex: idx,
  };
}

// 📋 避難情報レポートのパネル項目
export function evacuationPanelItems(e: EvacuationEvent): ReportPanelItem[] {
  const lifted = e.status === 'lifted';
  const items: ReportPanelItem[] = [];
  if (lifted) {
    items.push({
      label: '警戒レベル',
      sub: 'Alert Level',
      values: ['解除'],
      kind: 'grade',
      color: colorHex(evacuationColor(e)),
    });
  } else if (e.maxLevel !== null && e.maxLevel !== undefined) {
    items.push({
      label: '警戒レベル',
      sub: 'Alert Level',
      values: [evacuationLevelLabel(e.maxLevel)],
      kind: 'grade',
      color: colorHex(evacuationColor(e)),
    });
  } else {
    items.push({
      label: '警戒レベル',
      sub: 'Alert Level',
      values: ['発令中'],
      kind: 'grade',
      color: colorHex(evacuationColor(e)),
    });
  }
  items.push({
    label: '対象市区町村',
    sub: 'Municipality',
    values: [`${e.prefName}${e.cityName}`],
    kind: 'epicenter',
  });
  // 🪜 発令中でレベルが読める場合は、ヒーローの下に段階
  // ラダーを出す（最大レベルの位置を示す。地区ごとの内訳は
  // 対象地区の項目が担い、ラダーは置き換えではなく補完）
  const ladder = evacuationLadderSpec(e);
  if (ladder) {
    items.splice(1, 0, {
      label: '警戒レベルの段階',
      sub: 'Level Ladder',
      values: [],
      kind: 'ladder',
      ladder,
    });
  }
  const announced = e.announcedAt ?? (e.time || null);
  if (announced) {
    items.push({
      label: '発表',
      sub: 'Announced',
      values: dateValues(announced),
      kind: 'date',
    });
  }
  const districts = (e.districts ?? []).filter(
    d => d && typeof d.name === 'string' && d.name !== '',
  );
  if (districts.length > 0) {
    const first = districts.slice(0, 3).map(d => d.name);
    const rest = districts.length - first.length;
    items.push({
      label: '対象地区',
      sub: 'Districts',
      values: [`${districts.length}地区`],
      kind: 'value',
      note: first.join('、') + (rest > 0 ? ` ほか${rest}地区` : ''),
    });
  }
  const people: string[] = [];
  if (e.totalHouseholds !== null && e.totalHouseholds !== undefined) {
    people.push(`${e.totalHouseholds.toLocaleString('ja-JP')}世帯`);
  }
  if (e.totalPeople !== null && e.totalPeople !== undefined) {
    people.push(`${e.totalPeople.toLocaleString('ja-JP')}人`);
  }
  if (people.length > 0) {
    items.push({
      label: '対象世帯数・人数',
      sub: 'Households / People',
      values: [people.join(' / ')],
      kind: 'value',
    });
  }
  // 📌 見出し（headline）はパネルに載せない。見出しの全文は
  // Embed の「発表」項目に載る
  // 📐 あふれる場合は対象世帯数・人数→対象地区の順に落とす
  // （ヒーロー・ラダー・対象市区町村・発表は落とさない。
  // dropPanelItemsToFit は末尾側から落とすため、項目の並び
  // 順どおり世帯数・人数が先に落ちる）
  return dropPanelItemsToFit(
    items,
    i => i.label === '対象世帯数・人数' || i.label === '対象地区',
  );
}

/**
 * 🏠 避難情報レポート形式マップの PNG を生成する。
 * 市区町村を特定できなければ null。市区町村ポリゴンが引ければ
 * 境界を警戒レベルの色で塗り、引けなければ代表点マーカーのみ。
 */
export async function buildEvacuationMapPng(
  e: EvacuationEvent,
  master: MunicipalitiesMaster['municipalities'] | null,
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  const entry = resolveMunicipality(master, {
    cityCode: e.cityCode || null,
    prefCode: e.prefCode || null,
    prefName: e.prefName,
    cityName: e.cityName,
  });
  if (!entry) return null;
  const color = colorHex(evacuationColor(e));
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
  const items = evacuationPanelItems(e);
  return assembleReportMap({
    titleMain: e.status === 'lifted' ? '避難情報（解除）' : '避難情報',
    titleSub: 'Evacuation Information',
    issueTime: e.announcedAt ?? e.time ?? '',
    points,
    hypo: null,
    viewCoords: fill?.anchors,
    // 📐 市区町村規模へ寄せる（最小スパンとタイル吸着で画角が
    // 広がり・ずれて対象が小さく/端に寄るのを防ぐ）
    freeOrigin: true,
    minSpan: {lat: 0.35, lon: 0.45},
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: evacuationMapCredit(e),
    labelMode: 'plan',
    regionFill,
    // 🏙️ 表示範囲内の全市区町村の境界線を塗りの下に敷く
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
