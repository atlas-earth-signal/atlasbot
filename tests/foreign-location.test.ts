// ==========================================
// 🧪 国外地震の場所の伝達と出典の回帰テスト
// ==========================================
// 📌 国外地震の通知で「どこで起きたか」が分からなかった問題群:
// - 地域ラベル（震源座標からの分類）を Embed と地図パネルに出す
// - 全国概観図にも震源を描き、枠外なら広域ビューへ切り替える
// - 出典は実際の提供機関（CWA / USGS / EMSC / BMKG）を名乗る
// - 震度観測が無い国外地震はマグニチュードをヒーローにする
// - 国外の tsunamiKind "Unknown" は「調査中」ではなく「情報なし」
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  quakeAgencyText,
  quakeFooterText,
  quakeMapCredit,
} from '../src/domain/attribution.js';
import {
  buildQuakeEmbed,
  tsunamiKindLabel,
} from '../src/discord/embeds/quake.js';
import {
  OVERVIEW_H,
  OVERVIEW_W,
  OVERVIEW_Y,
  overviewViewFor,
  panelLayout,
  projectInView,
} from '../src/render/maps/core.js';
import {
  buildQuakeMapPng,
  quakeHypoFrameAnchors,
  quakeMapTitle,
  quakePanelItems,
  quakeViewAnchors,
  reportTsunamiText,
} from '../src/render/maps/quake-map.js';
import {
  classifyRegion,
  REGION_LABELS,
  regionLabel,
} from '../src/domain/regions.js';
import {coordsLabel, TSUNAMI_KIND_TEXTS} from '../src/domain/scale.js';
import type {QuakeEvent} from '../src/domain/types.js';

const BASE = {
  receivedAt: '2026-11-30T00:12:00.000Z',
  updatedAt: '2026-11-30T00:12:00.000Z',
};

// 🌏 震度観測のある国外地震（CWA・台湾、2026-11-30 09:09 の形）
function cwaQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: '551:2026/11/30 09:09:04|@24.7,121.8',
    telegramId: 'cwa:115000',
    time: '2026/11/30 09:09:04',
    announcedTime: '2026/11/30 09:12:00',
    originTime: '2026/11/30 09:09:04',
    hypocenter: '宜蘭縣政府東南方  3.7  公里 (位於宜蘭縣五結鄉)',
    magnitude: 3.9,
    depthKm: 80.5,
    maxScale: 20,
    tsunamiKind: 'Unknown',
    tsunamiText: null,
    foreign: true,
    issueType: 'Foreign',
    issueCorrect: '',
    lat: 24.7,
    lon: 121.79,
    topPoint: '牛鬥',
    topPointIsArea: false,
    prefScales: [{pref: '宜蘭縣', scale: 20}],
    points: [],
    source: 'cwa',
    sources: ['cwa'],
    ...over,
  } as QuakeEvent;
}

// 🌏 震度観測の無い国外地震（USGS・インドネシアの形）
function usgsQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return cwaQuake({
    key: '551:2026/11/19 05:58:00|@-5.2,102.3',
    telegramId: 'usgs:us6000',
    time: '2026/11/19 06:05:00',
    announcedTime: '2026/11/19 06:05:00',
    originTime: '2026/11/19 05:58:00',
    hypocenter: 'インドネシア付近',
    magnitude: 6.4,
    depthKm: 30,
    maxScale: -1,
    topPoint: null,
    prefScales: [],
    lat: -5.2,
    lon: 102.3,
    source: 'usgs',
    sources: ['usgs'],
    ...over,
  });
}

function field(
  embed: ReturnType<typeof buildQuakeEmbed>,
  name: string,
): string | undefined {
  return embed.toJSON().fields?.find(f => f.name === name)?.value;
}

// ------------------------------------------
// 🌍 地域分類（atlas-global と同一の枠）
// ------------------------------------------
test('地域分類: 主要地域と境界', () => {
  assert.equal(classifyRegion(53.6, 158.2), 'kamchatka-kuril');
  assert.equal(classifyRegion(41, 142), 'kamchatka-kuril'); // 境界は内側
  assert.equal(classifyRegion(24.7, 121.79), 'taiwan');
  assert.equal(classifyRegion(26.5, 123.5), 'taiwan'); // 境界は内側
  assert.equal(classifyRegion(13.5, 122.0), 'philippines');
  assert.equal(classifyRegion(-5.2, 102.3), 'indonesia');
  assert.equal(classifyRegion(-11, 94), 'indonesia'); // 境界は内側
  assert.equal(classifyRegion(35.6, 138.7), 'asia');
  assert.equal(classifyRegion(-33.9, 151.2), 'oceania');
  assert.equal(classifyRegion(-23.5, -179.8), 'pacific');
  assert.equal(classifyRegion(37.8, -122.4), 'americas');
  assert.equal(classifyRegion(48.0, 15.0), 'europe');
  assert.equal(classifyRegion(9.0, 38.7), 'africa');
  assert.equal(classifyRegion(null, null), 'other');
  assert.equal(classifyRegion(80, 0), 'other');
});

test('地域分類: 狭い枠が広い枠に優先する', () => {
  // 📌 台湾の枠はアジアの枠にも含まれるが、台湾が勝つ
  assert.equal(classifyRegion(24.0, 121.0), 'taiwan');
  assert.equal(classifyRegion(50.0, 150.0), 'kamchatka-kuril');
});

test('地域分類: 日付変更線をまたぐアリューシャン列島は両側ともアメリカ', () => {
  // 📌 2026-11-30 アリューシャン列島ラット諸島 M7.5 の実座標。
  // 正の経度（177.0）にあるため負経度側のアメリカ枠に一致せず、
  // アジア枠（経度 60〜180）に拾われて「アジア（その他）」と
  // 出ていた。列島は日付変更線の両側ともアラスカ（アメリカ）
  assert.equal(classifyRegion(51.6, 177.0), 'americas'); // ラット諸島
  assert.equal(classifyRegion(52.8, 172.9), 'americas'); // アッツ島（列島西端）
  assert.equal(classifyRegion(52.2, -174.2), 'americas'); // アンドレアノフ諸島（線の東側）
  assert.equal(regionLabel(51.6, 177.0), 'アメリカ');
  // 📌 緯度 62 より北のチュクチはアジアのまま
  assert.equal(classifyRegion(64.7, 177.5), 'asia'); // アナディリ
  // 📌 カムチャツカ・千島は（アメリカの帯域枠に奪われない）
  assert.equal(classifyRegion(53.0, 158.0), 'kamchatka-kuril'); // カムチャツカ半島
  assert.equal(classifyRegion(50.6, 156.1), 'kamchatka-kuril'); // 幌筵島（千島）
});

test('地域ラベル: 日本語名が返る', () => {
  assert.equal(regionLabel(24.7, 121.79), '台湾');
  assert.equal(regionLabel(53.6, 158.2), 'カムチャツカ・千島列島');
  assert.equal(regionLabel(-5.2, 102.3), 'インドネシア');
  assert.equal(regionLabel(null, null), 'その他');
  assert.equal(REGION_LABELS.pacific, '太平洋');
  assert.equal(REGION_LABELS.asia, 'アジア（その他）');
});

test('座標ラベル: 緯度経度の向きと小数1桁', () => {
  assert.equal(coordsLabel(24.7, 121.79), '北緯24.7度・東経121.8度');
  assert.equal(coordsLabel(-5.2, 102.3), '南緯5.2度・東経102.3度');
  assert.equal(coordsLabel(13.5, -122.4), '北緯13.5度・西経122.4度');
});

// ------------------------------------------
// 📝 Embed（見出し・地域・出典・震度なし）
// ------------------------------------------
test('国外 Embed: 見出しに地域を併記し、地域の項目を持つ', () => {
  const embed = buildQuakeEmbed(cwaQuake());
  const json = embed.toJSON();
  assert.equal(
    json.title,
    '国外地震情報（台湾） 宜蘭県政府の東南方 3.7km（宜蘭県五結郷）',
  );
  assert.equal(field(embed, '地域'), '台湾');
  assert.equal(field(embed, '最大震度'), '2');
});

test('国外 Embed: 震源地名が未判明なら見出しは地域まで', () => {
  const embed = buildQuakeEmbed(usgsQuake({hypocenter: '不明'}));
  assert.equal(embed.toJSON().title, '国外地震情報（インドネシア）');
});

test('国外 Embed: 震度観測が無いイベントは最大震度の項目を出さない', () => {
  const embed = buildQuakeEmbed(usgsQuake());
  assert.equal(field(embed, '最大震度'), undefined);
  assert.equal(field(embed, '地域'), 'インドネシア');
  assert.equal(field(embed, 'マグニチュード'), 'M6.4');
  assert.equal(field(embed, '津波'), '情報なし');
});

test('国内 Embed: （地域の項目なし、出典は既定）', () => {
  const embed = buildQuakeEmbed(
    cwaQuake({foreign: false, source: 'p2p', sources: ['p2p']}),
  );
  assert.equal(field(embed, '地域'), undefined);
  assert.equal(
    embed.toJSON().footer?.text,
    '出典: 気象庁・P2P地震情報｜ATLAS 編集電文',
  );
});

// ------------------------------------------
// 📝 出典（提供機関）
// ------------------------------------------
test('出典: 国外機関を実際の名前で表示する', () => {
  assert.equal(quakeAgencyText(cwaQuake()), '台湾中央気象署（CWA）');
  assert.equal(quakeAgencyText(usgsQuake()), 'アメリカ地質調査所（USGS）');
  assert.equal(
    quakeAgencyText(usgsQuake({source: 'emsc', sources: ['emsc']})),
    'EMSC-CSEM',
  );
  assert.equal(
    quakeAgencyText(usgsQuake({source: 'bmkg', sources: ['bmkg']})),
    'インドネシア気象気候地球物理庁（BMKG）',
  );
  assert.equal(
    quakeFooterText(cwaQuake()),
    '出典: 台湾中央気象署（CWA）｜ATLAS 編集電文',
  );
});

test('出典: 統合された国外イベントは全機関を併記する', () => {
  assert.equal(
    quakeAgencyText(usgsQuake({sources: ['usgs', 'emsc']})),
    'アメリカ地質調査所（USGS）・EMSC-CSEM',
  );
  // 📌 気象庁経路が混ざる場合は「気象庁」も併記する
  assert.equal(
    quakeAgencyText(cwaQuake({sources: ['p2p', 'cwa']})),
    '気象庁・台湾中央気象署（CWA）',
  );
  // 📌 重複は1回だけ
  assert.equal(
    quakeAgencyText(cwaQuake({sources: ['cwa', 'cwa']})),
    '台湾中央気象署（CWA）',
  );
});

test('出典: 国外でも機関が無ければ気象庁表記、国内は常に既定', () => {
  assert.equal(
    quakeAgencyText(usgsQuake({source: 'p2p', sources: ['p2p']})),
    '気象庁・P2P地震情報',
  );
  // 📌 国内扱いの統合イベント（カムチャツカ M6.8 の実形）は既定のまま
  assert.equal(
    quakeAgencyText(
      cwaQuake({
        foreign: false,
        source: 'usgs',
        sources: ['p2p', 'usgs', 'emsc'],
      }),
    ),
    '気象庁・P2P地震情報',
  );
});

test('地図クレジット: 国内は既定文字列、国外は実際の機関', () => {
  assert.equal(
    quakeMapCredit(cwaQuake({foreign: false, source: 'p2p', sources: ['p2p']})),
    '地図: 国土地理院 / 震度: 気象庁（P2P地震情報）｜ATLAS 編集電文',
  );
  assert.equal(
    quakeMapCredit(cwaQuake()),
    '地図: 国土地理院 / 震度: 台湾中央気象署（CWA）｜ATLAS 編集電文',
  );
});

// ------------------------------------------
// 🗾 全国概観図のビュー選択
// ------------------------------------------
test('概観図: 震源なし・国内の震源は標準ビューのまま', () => {
  assert.equal(overviewViewFor(null).wide, false);
  const plan = overviewViewFor({lat: 35.6, lon: 138.7});
  assert.equal(plan.wide, false);
  assert.deepEqual(plan.hypo, {lat: 35.6, lon: 138.7});
});

test('概観図: 枠外の震源は広域ビューへ切り替え、日本と震源の両方が収まる', () => {
  for (const hypo of [
    {lat: 24.7, lon: 121.79}, // 台湾（枠の下端より南）
    {lat: 53.6, lon: 158.2}, // カムチャツカ（枠の北東）
    {lat: -5.2, lon: 102.3}, // インドネシア（枠の南西）
  ]) {
    const plan = overviewViewFor(hypo);
    assert.equal(plan.wide, true, `wide: ${hypo.lat},${hypo.lon}`);
    const hp = projectInView(plan.view, plan.hypo!.lat, plan.hypo!.lon);
    assert.ok(
      hp.x >= 0 && hp.x <= OVERVIEW_W && hp.y >= 0 && hp.y <= OVERVIEW_H,
      `hypo -> ${hp.x},${hp.y}`,
    );
    for (const corner of [
      {lat: 24.0, lon: 124.0},
      {lat: 46.0, lon: 146.5},
    ]) {
      const cp = projectInView(plan.view, corner.lat, corner.lon);
      assert.ok(
        cp.x >= 0 && cp.x <= OVERVIEW_W && cp.y >= 0 && cp.y <= OVERVIEW_H,
        `japan corner ${corner.lat},${corner.lon} -> ${cp.x},${cp.y}`,
      );
    }
  }
});

test('概観図: 日付変更線を跨ぐ震源は短い側へ正規化して収める', () => {
  const plan = overviewViewFor({lat: -23.5, lon: -179.8});
  assert.equal(plan.wide, true);
  assert.equal(plan.hypo!.lon, 180.2);
  const hp = projectInView(plan.view, plan.hypo!.lat, plan.hypo!.lon);
  assert.ok(hp.x >= 0 && hp.x <= OVERVIEW_W && hp.y >= 0 && hp.y <= OVERVIEW_H);
});

// ------------------------------------------
// 📋 パネル（ヒーロー・地域・座標）
// ------------------------------------------
test('パネル: 震度観測の無い国外地震はマグニチュードがヒーローになる', () => {
  const items = quakePanelItems(usgsQuake());
  assert.equal(items[0].label, '規模');
  assert.equal(items[0].kind, 'big');
  assert.equal(items[0].values[0], 'M6.4');
  // 📌 規模の項目は重複させない
  assert.equal(items.filter(i => i.label === '規模').length, 1);
  // 📌 最大震度「不明」は出ない
  assert.ok(!items.some(i => i.label === '最大震度'));
  const region = items.find(i => i.label === '地域');
  assert.equal(region?.values[0], 'インドネシア');
  assert.equal(region?.note, '南緯5.2度・東経102.3度');
  // 📌 津波は「調査中」ではなく「情報なし」
  assert.equal(items.find(i => i.label === '津波')?.values[0], '情報なし');
  assert.ok(panelLayout(items).bottom <= OVERVIEW_Y);
});

test('パネル: 震度観測のある国外地震は震度ヒーローのまま地域の行が付く', () => {
  const items = quakePanelItems(cwaQuake());
  assert.equal(items[0].label, '最大震度');
  assert.equal(items[0].values[0], '2');
  assert.equal(items.find(i => i.label === '地域')?.values[0], '台湾');
  // 📌 「調査中」は出ない（国外の Unknown は情報なし側の扱い）
  assert.ok(!items.some(i => i.values.includes('調査中')));
  // 📌 概観図へはみ出さない
  assert.ok(
    panelLayout(items).bottom <= OVERVIEW_Y,
    `bottom=${panelLayout(items).bottom}`,
  );
});

test('パネル: 国内は項目構成のまま', () => {
  const items = quakePanelItems(
    cwaQuake({foreign: false, source: 'p2p', sources: ['p2p']}),
  );
  assert.deepEqual(
    items.map(i => i.label),
    ['最大震度', '規模', '発生時刻', '震源地', '津波'],
  );
  assert.equal(items.find(i => i.label === '津波')?.values[0], '情報なし');
});

// ------------------------------------------
// 🌊 国外の津波 "Unknown"（Embed とパネルの一致）
// ------------------------------------------
test('津波文言: 国内は両面一致、国外の Unknown は両面とも情報なし', () => {
  for (const [kind, texts] of Object.entries(TSUNAMI_KIND_TEXTS)) {
    assert.equal(
      reportTsunamiText(kind),
      texts.term,
      `domestic panel: ${kind}`,
    );
    assert.equal(
      tsunamiKindLabel(kind),
      texts.embed,
      `domestic embed: ${kind}`,
    );
    if (kind === 'Unknown') {
      assert.equal(reportTsunamiText(kind, true), '情報なし');
      assert.equal(tsunamiKindLabel(kind, true), '情報なし');
    } else {
      assert.equal(
        reportTsunamiText(kind, true),
        texts.term,
        `foreign panel: ${kind}`,
      );
      assert.equal(
        tsunamiKindLabel(kind, true),
        texts.embed,
        `foreign embed: ${kind}`,
      );
    }
  }
  // 📌 国内の Checking は「調査中」のまま（国外でも Checking は
  // 気象庁の語彙なので振り替えない）
  assert.equal(reportTsunamiText('Checking', true), '調査中');
  assert.equal(tsunamiKindLabel('Checking', true), '調査中');
});

// ------------------------------------------
// 🌊 ハブが出しうる tsunamiKind の全値（網羅の固定）
// ------------------------------------------
// 📌 ハブ（ATLAS）の変換器が出す値の和集合。P2P 経路は P2P の
// domesticTsunami を原文のまま通す（None / Checking /
// NonEffective / Forecast / Advisory / Warning / Unknown）、
// DMDSS 経路は本文判定で None / Checking / Forecast /
// Advisory / Warning / Unknown、国外経路（USGS / EMSC /
// BMKG / CWA）は None / Warning / Unknown を出す。ここに
// 列挙した全値が正規対応表にあり、Embed は原文（英語の列挙値）
// を漏らさず、パネルにも津波の行が出ることを固定する。
// ハブに新しい値が増えたら、この列挙と対応表を一緒に直すこと
const HUB_TSUNAMI_KINDS: readonly {
  kind: string;
  term: string;
  embed: string;
}[] = [
  {kind: 'None', term: '心配なし', embed: '津波の心配はありません'},
  {
    kind: 'NonEffective',
    term: '若干の海面変動（心配なし）',
    embed: '若干の海面変動が予想されますが、津波被害の心配はありません',
  },
  {
    kind: 'Forecast',
    term: '若干の海面変動',
    embed: '若干の海面変動の可能性があります',
  },
  {kind: 'Advisory', term: '津波注意報', embed: '津波注意報が発表されています'},
  {kind: 'Warning', term: '津波警報', embed: '津波警報が発表されています'},
  {kind: 'Unknown', term: '情報なし', embed: '情報なし'},
  {kind: 'Checking', term: '調査中', embed: '調査中'},
];

test('津波文言: ハブが出しうる全値が対応表にあり Embed とパネルで一致する', () => {
  for (const {kind, term, embed} of HUB_TSUNAMI_KINDS) {
    assert.ok(TSUNAMI_KIND_TEXTS[kind], `対応表に ${kind} がある`);
    // 📌 Embed は原文の列挙値を漏らさず、対応表の文を出す
    assert.equal(tsunamiKindLabel(kind), embed, `embed: ${kind}`);
    assert.notEqual(tsunamiKindLabel(kind), kind, `embed が原文漏れ: ${kind}`);
    // 📌 パネルにも行が出て（null でない）、同じ行の短い語になる
    assert.equal(reportTsunamiText(kind), term, `panel: ${kind}`);
    // 📌 国外でも（Unknown の「情報なし」振替を除き）同じ文言
    if (kind === 'Unknown') {
      assert.equal(tsunamiKindLabel(kind, true), '情報なし');
      assert.equal(reportTsunamiText(kind, true), '情報なし');
    } else {
      assert.equal(
        tsunamiKindLabel(kind, true),
        embed,
        `foreign embed: ${kind}`,
      );
      assert.equal(
        reportTsunamiText(kind, true),
        term,
        `foreign panel: ${kind}`,
      );
    }
  }
});

test('回帰: アリューシャン M7.5（NonEffective）は津波が両面に出て地域はアメリカ', () => {
  // 📌 2026-11-30 12:08 アリューシャン列島ラット諸島 M7.5 の形。
  // 実運用では Embed の津波欄に原文 "NonEffective" が漏れ、地図
  // パネルには津波の行自体が出ず、地域は「アジア（その他）」
  // になっていた
  const e = usgsQuake({
    key: '551:2026/11/30 12:08:00|@51.6,177.0',
    telegramId: '6b0ceea671973906912546c4',
    time: '2026/11/30 12:33:57',
    announcedTime: '2026/11/30 12:33:57',
    originTime: '2026/11/30 12:08:00',
    hypocenter: 'アリューシャン列島ラット諸島',
    magnitude: 7.5,
    depthKm: null,
    tsunamiKind: 'NonEffective',
    tsunamiText: 'ＰＴＷＣでは３０日１２時１５分に津波情報を発表しています。',
    lat: 51.6,
    lon: 177.0,
    source: 'p2p',
    sources: ['dmdss', 'p2p'],
  });
  // 📌 Embed: 津波欄は日本語の正規文、地域はアメリカ
  const embed = buildQuakeEmbed(e);
  assert.equal(
    field(embed, '津波'),
    '若干の海面変動が予想されますが、津波被害の心配はありません',
  );
  assert.equal(field(embed, '地域'), 'アメリカ');
  // 📌 パネル: 津波の行があり、地域の行もアメリカ
  const items = quakePanelItems(e);
  assert.equal(
    items.find(i => i.label === '津波')?.values[0],
    '若干の海面変動（心配なし）',
  );
  assert.equal(items.find(i => i.label === '地域')?.values[0], 'アメリカ');
  assert.ok(panelLayout(items).bottom <= OVERVIEW_Y);
});

test('レポート図タイトル: 震度点がある場合だけ「各地域の震度情報」、震源のみは「震源情報」', () => {
  assert.equal(quakeMapTitle(true).titleMain, '各地域の震度情報');
  assert.equal(quakeMapTitle(false).titleMain, '震源情報');
  assert.equal(quakeMapTitle(false).titleSub, 'Epicenter Report');
});

test('概観図: 標準ビューには日本全域（北海道北部を含む）が必ず収まる', () => {
  const plan = overviewViewFor(null);
  assert.equal(plan.wide, false);
  for (const corner of [
    {lat: 46.0, lon: 124.0},
    {lat: 46.0, lon: 146.5},
    {lat: 24.0, lon: 124.0},
    {lat: 24.0, lon: 146.5},
    {lat: 45.4, lon: 141.9}, // 稚内
    {lat: 43.06, lon: 141.35}, // 札幌
  ]) {
    const p = projectInView(plan.view, corner.lat, corner.lon);
    assert.ok(
      p.x >= 0 && p.x <= OVERVIEW_W && p.y >= 0 && p.y <= OVERVIEW_H,
      `corner ${corner.lat},${corner.lon} -> ${p.x},${p.y}`,
    );
  }
  // 📌 北海道の震源は広域ビューへ切り替わらず標準ビューのまま
  const hokkaido = overviewViewFor({lat: 45.4, lon: 141.9});
  assert.equal(hokkaido.wide, false);
});

test('震度点の画角アンカー: 狭い点群は最小画角まで中心から広がる', () => {
  const anchors = quakeViewAnchors([
    {lat: 36.26, lon: 138.89},
    {lat: 36.63, lon: 139.33},
  ]);
  const lats = anchors.map(a => a.lat);
  const lons = anchors.map(a => a.lon);
  assert.ok(Math.abs(Math.max(...lats) - Math.min(...lats) - 1.3) < 1e-9);
  assert.ok(Math.abs(Math.max(...lons) - Math.min(...lons) - 1.6) < 1e-9);
  assert.ok(
    Math.abs((Math.max(...lats) + Math.min(...lats)) / 2 - 36.445) < 1e-9,
  );
  // 📌 大きな点群では外接矩形そのものが画角になる
  const wide = quakeViewAnchors([
    {lat: 35.0, lon: 138.0},
    {lat: 39.0, lon: 142.0},
  ]);
  assert.equal(Math.min(...wide.map(a => a.lat)), 35.0);
  assert.equal(Math.max(...wide.map(a => a.lon)), 142.0);
  assert.deepEqual(quakeViewAnchors([]), []);
});

test('震源のみの画角アンカー: 震源を中心に緯度±1.7°・経度±2.1°の枠になる', () => {
  const anchors = quakeHypoFrameAnchors({lat: 49.154, lon: 156.201});
  assert.equal(anchors.length, 4);
  const lats = anchors.map(a => a.lat);
  const lons = anchors.map(a => a.lon);
  assert.ok(Math.abs(Math.min(...lats) - (49.154 - 1.7)) < 1e-9);
  assert.ok(Math.abs(Math.max(...lats) - (49.154 + 1.7)) < 1e-9);
  assert.ok(Math.abs(Math.min(...lons) - (156.201 - 2.1)) < 1e-9);
  assert.ok(Math.abs(Math.max(...lons) - (156.201 + 2.1)) < 1e-9);
});

test('国外地震レポート図: 震度観測なしでも震源のみで PNG が生成できる', async () => {
  const png = await buildQuakeMapPng(usgsQuake(), new Map());
  assert.ok(png);
  assert.equal(png[0], 0x89);
  assert.equal(png[1], 0x50);
});
