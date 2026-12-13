// ==========================================
// 🧪 Embed ビルダー（全種別）のテスト
// ==========================================
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEewEmbed,
  eewActionGuide,
  areaScaleLine,
} from '../src/discord/embeds/eew.js';
import {buildFloodEmbed} from '../src/discord/embeds/flood.js';
import {buildHeatEmbed} from '../src/discord/embeds/heat.js';
import {buildLinearRainEmbed} from '../src/discord/embeds/linear-rain.js';
import {
  buildQuakeEmbed,
  prefScaleLine,
  tsunamiKindLabel,
} from '../src/discord/embeds/quake.js';
import {buildRecordRainEmbed} from '../src/discord/embeds/record-rain.js';
import {buildDamEmbed} from '../src/discord/embeds/dam.js';
import {buildRiverEmbed} from '../src/discord/embeds/river.js';
import {buildSedimentEmbed} from '../src/discord/embeds/sediment.js';
import {buildTornadoEmbed} from '../src/discord/embeds/tornado.js';
import {buildTsunamiEmbed} from '../src/discord/embeds/tsunami.js';
import {buildTyphoonEmbed} from '../src/discord/embeds/typhoon.js';
import {buildVolcanoEmbed} from '../src/discord/embeds/volcano.js';
import {buildWarningEmbed} from '../src/discord/embeds/warning.js';
import {warningAreaLabel} from '../src/domain/presentation/warning.js';
import type {
  EewEvent,
  QuakeEvent,
  TsunamiEvent,
  WarningEvent,
} from '../src/domain/types.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
};

function quake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: 'q1',
    telegramId: 't1',
    time: '2026/11/28 07:31:00',
    announcedTime: '2026/11/28 07:33:00',
    originTime: null,
    hypocenter: '群馬県南部',
    magnitude: 5.4,
    depthKm: 40,
    maxScale: 50,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'DetailScale',
    issueCorrect: '',
    lat: 36.32,
    lon: 139.02,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [
      {pref: '群馬県', scale: 50},
      {pref: '埼玉県', scale: 45},
    ],
    points: [],
    ...over,
  } as QuakeEvent;
}

function eew(over: Partial<EewEvent> = {}): EewEvent {
  return {
    ...BASE,
    kind: 'eew',
    key: 'e1',
    baseKey: 'e1',
    time: '2026/11/28 07:31:10',
    originTime: '2026/11/28 07:31:00',
    cancel: false,
    isWarn: true,
    isFinal: false,
    serial: 2,
    eventId: null,
    isAssumption: false,
    hypocenter: '群馬県南部',
    estScale: 50,
    estMagnitude: 5.4,
    prefs: ['群馬県'],
    lat: 36.32,
    lon: 139.02,
    depthKm: 40,
    areaArrivals: [],
    areaScales: [
      {pref: '群馬県', name: '群馬県南部', scale: 50, scaleTo: null},
      {pref: '埼玉県', name: '埼玉県北部', scale: 45, scaleTo: null},
      {pref: '栃木県', name: '栃木県南部', scale: 40, scaleTo: 45},
    ],
    ...over,
  } as EewEvent;
}

test('地震 Embed: 震度表記と出典フッター（｜区切り・括弧なし）', () => {
  const embed = buildQuakeEmbed(quake()).toJSON();
  assert.equal(embed.title, '震源・震度情報 群馬県南部');
  assert.equal(embed.footer?.text, '出典: 気象庁・P2P地震情報｜ATLAS 編集電文');
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['最大震度'], '5+');
  assert.equal(fields['各地の最大震度'], '群馬県 5+ / 埼玉県 5-');
});

test('Embed タイムスタンプ: 発生時刻（JST）を設定する', () => {
  // 🧪 地震は time、EEW は originTime、津波は time（発表時刻）
  assert.equal(
    buildQuakeEmbed(quake()).toJSON().timestamp,
    '2026-11-27T22:31:00.000Z',
  );
  assert.equal(
    buildEewEmbed(eew()).toJSON().timestamp,
    '2026-11-27T22:31:00.000Z',
  );
  assert.equal(
    buildTsunamiEmbed(tsunami()).toJSON().timestamp,
    '2026-11-27T22:35:00.000Z',
  );
  // 🧪 海外地震は originTime を優先する
  const foreign = buildQuakeEmbed(
    quake({
      foreign: true,
      originTime: '2026/11/28 07:30:00',
      time: '2026/11/28 07:35:00',
    }),
  ).toJSON();
  assert.equal(foreign.timestamp, '2026-11-27T22:30:00.000Z');
  // 🧪 解釈できない時刻はタイムスタンプを設定しない
  assert.equal(
    buildQuakeEmbed(quake({time: '不明'})).toJSON().timestamp,
    undefined,
  );
});

test('地震 Embed: 国外地震の有感情報は津波コメントと分け、専用項目で出す', () => {
  // 📌 2026-12-03 の実事象の回帰: BMKG の有感文が津波の見出しで
  // 表示された。feltText は「有感情報」項目へ、説明文 (津波コメント)
  // には入れない
  const felt = 'Gempa ini dirasakan untuk diteruskan pada masyarakat';
  const embed = buildQuakeEmbed(
    quake({
      foreign: true,
      hypocenter: 'インドネシア付近',
      tsunamiKind: 'Unknown',
      tsunamiText: null,
      feltText: felt,
    }),
  ).toJSON();
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['有感情報'], felt);
  assert.equal(embed.description, undefined);
  // 📌 津波コメントがある場合は説明文が津波側、有感は項目側で共存する
  const both = buildQuakeEmbed(
    quake({
      foreign: true,
      hypocenter: 'インドネシア付近',
      tsunamiText: '津波の可能性を調査中',
      feltText: felt,
    }),
  ).toJSON();
  const f2 = Object.fromEntries(
    (both.fields ?? []).map(x => [x.name, x.value]),
  );
  assert.equal(both.description, '津波の可能性を調査中');
  assert.equal(f2['有感情報'], felt);
});

test('地震 Embed: 深さ 0 は「ごく浅い」、未判明（null）の項目は出さない', () => {
  const shallow = buildQuakeEmbed(quake({depthKm: 0})).toJSON();
  const f1 = Object.fromEntries(
    (shallow.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(f1['深さ'], 'ごく浅い');
  const unknown = buildQuakeEmbed(
    quake({depthKm: null, magnitude: null}),
  ).toJSON();
  const f2 = Object.fromEntries(
    (unknown.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(f2['深さ'], undefined);
  assert.equal(f2['マグニチュード'], undefined);
});

test('prefScaleLine: 上位を超えた分は「ほかN都道府県」', () => {
  const prefs = Array.from({length: 12}, (_, i) => ({
    pref: `県${i}`,
    scale: 30,
  }));
  const e = quake({prefScales: prefs});
  const line = prefScaleLine(e);
  assert.ok(line.endsWith('ほか2都道府県'));
  assert.equal(line.split(' / ').length, 10);
});

test('tsunamiKindLabel の対応', () => {
  assert.equal(tsunamiKindLabel('None'), '津波の心配はありません');
  assert.equal(
    tsunamiKindLabel('Forecast'),
    '若干の海面変動の可能性があります',
  );
  assert.equal(tsunamiKindLabel('Advisory'), '津波注意報が発表されています');
  assert.equal(tsunamiKindLabel('Warning'), '津波警報が発表されています');
  assert.equal(
    tsunamiKindLabel('MajorWarning'),
    '大津波警報が発表されています',
  );
  assert.equal(tsunamiKindLabel('Unknown'), '情報なし');
  assert.equal(tsunamiKindLabel('Checking'), '調査中');
});

test('tsunamiKindLabel: 表に無い値は原文を出さず Unknown と同じ文にする', () => {
  for (const bogus of ['???', 'SuperWarning', 'unknown', '']) {
    assert.equal(
      tsunamiKindLabel(bogus),
      '情報なし',
      `国内: ${JSON.stringify(bogus)}`,
    );
    assert.equal(
      tsunamiKindLabel(bogus, true),
      '情報なし',
      `国外: ${JSON.stringify(bogus)}`,
    );
    assert.notEqual(tsunamiKindLabel(bogus), bogus, '原文漏れ');
    assert.notEqual(tsunamiKindLabel(bogus, true), bogus, '原文漏れ（国外）');
  }
});

test('EEW 行動ガイド: 推定最大震度で3段階', () => {
  assert.ok(
    eewActionGuide({cancel: false, isWarn: true, estScale: 50}).includes(
      '強い揺れに備え',
    ),
  );
  assert.ok(
    eewActionGuide({cancel: false, isWarn: false, estScale: 40}).length > 0,
  );
  assert.ok(
    eewActionGuide({cancel: false, isWarn: false, estScale: 30}).length > 0,
  );
  assert.notEqual(
    eewActionGuide({cancel: false, isWarn: true, estScale: 50}),
    eewActionGuide({cancel: false, isWarn: false, estScale: 30}),
  );
});

test('EEW 行動ガイド: 不明時は警報なら強い側、予報なら注意のみ', () => {
  const warnUnknown = eewActionGuide({
    cancel: false,
    isWarn: true,
    estScale: -1,
  });
  const forecastUnknown = eewActionGuide({
    cancel: false,
    isWarn: false,
    estScale: -1,
  });
  assert.equal(
    warnUnknown,
    eewActionGuide({cancel: false, isWarn: true, estScale: 50}),
  );
  assert.notEqual(warnUnknown, forecastUnknown);
});

test('EEW 行動ガイド: 取消報では出さない', () => {
  assert.equal(eewActionGuide({cancel: true, isWarn: true, estScale: 50}), '');
  const embed = buildEewEmbed(eew({cancel: true})).toJSON();
  assert.equal(embed.title, '緊急地震速報（取消）');
});

test('EEW Embed: 警報の出典フッターと報番号', () => {
  const embed = buildEewEmbed(eew()).toJSON();
  assert.equal(embed.title, '緊急地震速報（警報） 第2報');
  assert.equal(
    embed.footer?.text,
    '出典: 気象庁 緊急地震速報（警報）｜ATLAS 編集電文',
  );
  const final = buildEewEmbed(eew({isFinal: true})).toJSON();
  assert.equal(final.title, '緊急地震速報（警報） 第2報（最終報）');
});

test('EEW Embed: 予報の出典フッターと色', () => {
  const embed = buildEewEmbed(eew({isWarn: false, estScale: 40})).toJSON();
  assert.equal(
    embed.footer?.text,
    '出典: 気象庁 緊急地震速報（予報）｜ATLAS 編集電文',
  );
  assert.equal(embed.color, 0xef6c00);
});

test('areaScaleLine: 予想の高い順に並ぶ', () => {
  const line = areaScaleLine(eew());
  assert.equal(line, '群馬県南部 5+ / 埼玉県北部 5- / 栃木県南部 4〜5-');
});

function tsunami(over: Partial<TsunamiEvent> = {}): TsunamiEvent {
  return {
    ...BASE,
    kind: 'tsunami',
    key: 'ts1',
    time: '2026/11/28 07:35:00',
    cancelled: false,
    grade: 'Warning',
    areas: [
      {
        name: '宮城県沿岸',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: '第1波到達を確認',
        firstHeightCondition: null,
      },
      {
        name: '岩手県沿岸',
        grade: 'Watch',
        maxHeightLabel: '1m',
        maxHeightValue: 1,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
    ],
    ...over,
  } as TsunamiEvent;
}

test('津波 Embed: グレード・区域・出典フッター', () => {
  const embed = buildTsunamiEmbed(tsunami()).toJSON();
  assert.equal(embed.title, '津波警報');
  assert.equal(embed.color, 0xd32f2f);
  assert.equal(
    embed.footer?.text,
    '出典: 気象庁・P2P地震情報（津波情報）｜ATLAS 編集電文',
  );
  const areaField = (embed.fields ?? []).find(f => f.name === '対象区域');
  assert.ok(
    areaField?.value.includes(
      '宮城県沿岸: 津波警報 / 予想 3m / 第1波到達 第1波到達を確認',
    ),
  );
});

test('津波 Embed: 解除は解除タイトルと説明', () => {
  const embed = buildTsunamiEmbed(tsunami({cancelled: true})).toJSON();
  assert.equal(embed.title, '津波情報（解除）');
  assert.equal(embed.description, '津波警報・注意報は解除されました。');
  assert.equal(embed.color, 0x43a047);
});

function warning(over: Partial<WarningEvent> = {}): WarningEvent {
  return {
    ...BASE,
    kind: 'warning',
    key: 'w1',
    officeCode: '441000',
    prefName: '群馬県',
    areaCode: '200010',
    areaName: '南部',
    reportDatetime: '2026-11-28T07:00:00+09:00',
    headline: '大雨警報が発表されました',
    warnings: [
      {code: '03', name: '大雨警報', status: '発表', severity: 3},
      {code: '10', name: '洪水注意報', status: '継続', severity: 2},
    ],
    maxSeverity: 3,
    time: '2026/11/28 07:00:00',
    ...over,
  } as WarningEvent;
}

test('warning Embed: 発表はタイトル・色・フッター・警報一覧を持つ', () => {
  const embed = buildWarningEmbed(warning(), 'publish').toJSON();
  assert.equal(embed.title, '気象警報・注意報（発表） 群馬県 南部');
  assert.equal(embed.color, 0xd32f2f);
  assert.equal(embed.footer?.text, '出典: 気象庁｜ATLAS 編集電文');
  const listField = (embed.fields ?? []).find(
    f => f.name === '発表中の警報・注意報',
  );
  assert.ok(listField?.value.includes('大雨警報'));
  assert.ok(listField?.value.includes('洪水注意報'));
});

test('warningAreaLabel: 区域名が都道府県名と同じなら1回だけ、違えば両方出す', () => {
  // 📌 一次細分区域が1つだけの都道府県（大阪府）は区域名＝
  // 都道府県名で「大阪府 大阪府」と重複していた
  assert.equal(warningAreaLabel('大阪府', '大阪府'), '大阪府');
  assert.equal(warningAreaLabel('和歌山県', '北部'), '和歌山県 北部');
  assert.equal(warningAreaLabel('群馬県', '南部'), '群馬県 南部');
});

test('warning Embed: 大阪府（区域名＝都道府県名）はタイトルで重複しない', () => {
  const embed = buildWarningEmbed(
    warning({prefName: '大阪府', areaName: '大阪府'}),
    'publish',
  ).toJSON();
  assert.equal(embed.title, '気象警報・注意報（発表） 大阪府');
});

test('warning Embed: 特別警報は紫、切替はタイトルに反映される', () => {
  const special = buildWarningEmbed(
    warning({
      maxSeverity: 4,
      warnings: [
        {code: '01', name: '大雨特別警報', status: '発表', severity: 4},
      ],
    }),
    'publish',
  ).toJSON();
  assert.equal(special.color, 0x8e24aa);
  const changed = buildWarningEmbed(warning(), 'change').toJSON();
  assert.equal(changed.title, '気象警報・注意報（切替） 群馬県 南部');
});

test('typhoon Embed: 台風番号と英語名がタイトルに入る', () => {
  const embed = buildTyphoonEmbed({
    ...BASE,
    kind: 'typhoon',
    key: 'ty1',
    number: 12,
    name: '第12号',
    englishName: 'KROSA',
    lines: ['台風第12号が発生しました。'],
    fields: [],
    time: '2026/11/28 07:00:00',
  } as never).toJSON();
  assert.equal(embed.title, '台風情報 第12号（KROSA）');
  assert.equal(embed.color, 0x00838f);
});

test('flood Embed: 解除は緑でタイトルに（解除）が付く', () => {
  const embed = buildFloodEmbed({
    ...BASE,
    kind: 'flood',
    key: 'f1',
    office: '気象庁',
    river: '利根川',
    rivers: ['利根川'],
    area: '群馬県',
    category: '洪水警報',
    categoryCode: '03',
    severity: 3,
    cancelled: true,
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    title: '',
    headline: '',
    text: '',
    stations: [],
  } as never).toJSON();
  assert.ok(embed.title?.endsWith('（解除）'));
  assert.equal(embed.color, 0x43a047);
});

test('sediment / tornado / record-rain / linear-rain / volcano Embed の基本形', () => {
  const sediment = buildSedimentEmbed({
    ...BASE,
    kind: 'sediment',
    key: 's1',
    prefName: '群馬県',
    cityName: '前橋市',
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    headline: '土砂災害警戒情報が発表されました',
    released: false,
  } as never).toJSON();
  assert.equal(sediment.title, '土砂災害警戒情報 群馬県前橋市');
  assert.equal(sediment.color, 0xd32f2f);

  const tornado = buildTornadoEmbed({
    ...BASE,
    kind: 'tornado',
    key: 'to1',
    office: '前橋地方気象台',
    areas: ['群馬県南部'],
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    validUntil: '2026/11/28 08:00:00',
    headline: '竜巻注意情報',
    text: '竜巻などの激しい突風に注意してください。',
    witnessed: true,
  } as never).toJSON();
  assert.ok(tornado.title?.includes('目撃情報あり'));

  const recordRain = buildRecordRainEmbed({
    ...BASE,
    kind: 'record-rain',
    key: 'rr1',
    office: '前橋地方気象台',
    areas: ['群馬県'],
    station: '前橋',
    rainfallMm: 112,
    rainfallLabel: '112ミリ',
    rainfallType: '解析雨量',
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    headline: '',
    text: '',
  } as never).toJSON();
  // 📌 対象地域をタイトルに併記する形
  assert.equal(recordRain.title, '記録的短時間大雨情報 群馬県');

  const linearRain = buildLinearRainEmbed({
    ...BASE,
    kind: 'linear-rain',
    key: 'lr1',
    office: '気象庁',
    title: '線状降水帯に関する情報',
    areas: ['群馬県'],
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    headline: '線状降水帯が発生しています',
    text: '非常に激しい雨が同じ場所で降り続いています。',
  } as never).toJSON();
  // 📌 対象地域をタイトルに併記する形
  assert.equal(linearRain.title, '線状降水帯に関する情報 群馬県');

  const volcano = buildVolcanoEmbed({
    ...BASE,
    kind: 'volcano',
    key: 'v1',
    volcanoName: '浅間山',
    category: '噴火警報',
    level: 2,
    levelName: '火口周辺規制',
    areas: ['嬬恋村'],
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    title: '火口周辺警報',
    headline: '噴火警報が発表されました',
    text: '火口周辺では警戒してください。',
  } as never).toJSON();
  assert.ok(volcano.title?.includes('浅間山'));
});

test('river / dam Embed: 出典は川の防災情報で速報値の注記がある', () => {
  const river = buildRiverEmbed({
    ...BASE,
    kind: 'river',
    key: 'r1',
    metric: 'water',
    stationCode: '1',
    stationName: '八斗島',
    riverName: '利根川',
    systemName: '利根川水系',
    value: 3.2,
    observedAt: '2026/11/28 07:00',
    time: '2026/11/28 07:10:00',
    levelState: '氾濫注意水位',
    stateSeverity: 2,
    thresholds: {
      standby: 2.0,
      caution: 3.0,
      refuge: 4.0,
      danger: 5.0,
      flood: null,
    },
  } as never).toJSON();
  assert.equal(
    river.footer?.text,
    '出典: 国土交通省 川の防災情報｜ATLAS 編集電文',
  );
  assert.ok(river.description?.includes('速報値'));

  const dam = buildDamEmbed({
    ...BASE,
    kind: 'dam',
    key: 'd1',
    damCode: '1',
    name: '下久保ダム',
    riverName: '神流川',
    systemName: '利根川水系',
    storageLevel: 100.5,
    storageRate: 82.1,
    inflow: 12.3,
    outflow: 45.6,
    discharging: true,
    observedAt: '2026/11/28 07:00',
    time: '2026/11/28 07:10:00',
  } as never).toJSON();
  assert.ok(dam.title?.includes('放流開始'));
  assert.ok(dam.description?.includes('速報値'));
});

test('heat Embed: 出典は環境省の提供情報明記、対象日と WBGT を持つ', () => {
  const embed = buildHeatEmbed({
    ...BASE,
    kind: 'heat',
    key: 'h1',
    areaCode: '100000',
    areaName: '群馬県',
    prefName: '群馬県',
    level: 2,
    levelName: '熱中症警戒アラート',
    maxWbgt: 31.5,
    maxWbgtStation: '前橋',
    target1: {date: '2026-11-28', flag: 1},
    target2: {date: '2026-11-29', flag: 0},
    reportDatetime: '2026-11-28T05:00:00+09:00',
    time: '2026/11/28 05:00:00',
    released: false,
  } as never).toJSON();
  assert.equal(
    embed.footer?.text,
    '出典: 環境省熱中症予防情報サイトからの提供情報を利用｜ATLAS 編集電文',
  );
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.ok(fields['対象日']?.includes('当日'));
  assert.ok(fields['日最高の暑さ指数（WBGT）']?.includes('31.5'));
});
