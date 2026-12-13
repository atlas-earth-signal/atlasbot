// ==========================================
// 🧪 地震の震度速報段階の Embed 表記のテスト
// ==========================================
// 📌 震度速報（ScalePrompt）の段階では震源・マグニチュード・深さが
// まだ無く、ハブ側変換は震源地名にプレースホルダ「不明」を入れ、
// 津波の見通しは未確定値 "Checking" で届く（2026-11-29 21:50
// 天草灘の実イベント）。Embed に「不明」や原文の "Checking" を
// そのまま出さないことを固定する。
import assert from 'node:assert/strict';
import test from 'node:test';
import {buildQuakeEmbed, quakeKindLabel} from '../src/discord/embeds/quake.js';
import type {QuakeEvent} from '../src/domain/types.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-11-29T12:50:30.000Z',
  updatedAt: '2026-11-29T12:50:30.000Z',
};

// 📌 2026-11-29 21:50 天草灘の震度速報段階の形（震源はプレース
// ホルダ、規模・深さは null、津波は確認中）
function promptQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: '551:2026/11/29 21:50:00|不明',
    telegramId: 't1',
    time: '2026/11/29 21:50:00',
    announcedTime: '2026/11/29 21:51:00',
    originTime: null,
    hypocenter: '不明',
    magnitude: null,
    depthKm: null,
    maxScale: 30,
    tsunamiKind: 'Checking',
    tsunamiText: null,
    foreign: false,
    issueType: 'ScalePrompt',
    issueCorrect: '',
    lat: null,
    lon: null,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [{pref: '熊本県', scale: 30}],
    points: [
      {pref: '熊本県', name: '熊本県天草・芦北', scale: 30, isArea: true},
    ],
    ...over,
  } as QuakeEvent;
}

// 📌 同じイベントの詳細報（震源・震度情報）の形
function detailQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return promptQuake({
    key: '551:2026/11/29 21:50:00|@32.5,130.0',
    issueType: 'DetailScale',
    hypocenter: '天草灘',
    magnitude: 3.8,
    depthKm: 10,
    tsunamiKind: 'None',
    lat: 32.5,
    lon: 130.0,
    ...over,
  });
}

test('震度速報の Embed: 「不明」も "Checking" も出さず、見出しは「震度速報」', () => {
  const embed = buildQuakeEmbed(promptQuake()).toJSON();
  const text = JSON.stringify(embed);
  assert.ok(!text.includes('不明'), 'プレースホルダ「不明」を出さない');
  assert.ok(!text.includes('Checking'), '津波の原文 "Checking" を出さない');
  assert.equal(embed.title, '震度速報');
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['最大震度'], '3');
  assert.equal(fields['津波'], '調査中');
  // 📌 未判明の項目は項目ごと出さない
  assert.equal(fields['マグニチュード'], undefined);
  assert.equal(fields['深さ'], undefined);
});

test('震度速報の Embed: 震源地名が空でも見出しに付けない', () => {
  const embed = buildQuakeEmbed(promptQuake({hypocenter: ''})).toJSON();
  assert.equal(embed.title, '震度速報');
});

test('詳細報の Embed: 見出しは「震源・震度情報＋震源地名」で、規模・深さの項目がある', () => {
  const embed = buildQuakeEmbed(detailQuake()).toJSON();
  assert.equal(embed.title, '震源・震度情報 天草灘');
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['マグニチュード'], 'M3.8');
  assert.equal(fields['深さ'], '約10km');
  assert.equal(fields['津波'], '津波の心配はありません');
});

test('quakeKindLabel: 段階と国外で見出しを切り替える', () => {
  assert.equal(quakeKindLabel(promptQuake()), '震度速報');
  assert.equal(quakeKindLabel(detailQuake()), '震源・震度情報');
  assert.equal(
    quakeKindLabel(detailQuake({issueType: 'ScaleAndDestination'})),
    '震源・震度情報',
  );
  assert.equal(
    quakeKindLabel(
      detailQuake({
        foreign: true,
        issueType: 'Foreign',
        originTime: '2026/11/29 21:48:00',
      }),
    ),
    '国外地震情報',
  );
});

test('国外地震の Embed: 見出しに地域を併記する（Issue #30）', () => {
  const embed = buildQuakeEmbed(
    detailQuake({
      foreign: true,
      issueType: 'Foreign',
      originTime: '2026/11/29 21:48:00',
      hypocenter: 'インドネシア付近',
      lat: -5.2,
      lon: 102.3,
    }),
  ).toJSON();
  assert.equal(embed.title, '国外地震情報（インドネシア） インドネシア付近');
});
