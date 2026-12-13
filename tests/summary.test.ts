// ==========================================
// 🧪 日刊サマリーの状態管理のテスト
// ==========================================
import assert from 'node:assert/strict';
import type {EmbedBuilder} from 'discord.js';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {SubscriptionStore} from '../src/domain/store.js';
import {aggregateQuakesByOrigin, quakeOrigin} from '../src/domain/stats.js';
import {
  buildDailySummaryEmbed,
  DailySummaryScheduler,
  loadLastPostedDate,
  saveLastPostedDate,
  summaryStatePath,
  type DailySummaryDeps,
} from '../src/discord/summary.js';
import type {QuakeEvent} from '../src/domain/types.js';

function quake(key: string, time: string): QuakeEvent {
  return {
    kind: 'quake',
    key,
    source: 'test',
    sources: ['test'],
    receivedAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
    telegramId: 't',
    time,
    announcedTime: time,
    originTime: null,
    hypocenter: '群馬県南部',
    magnitude: 4.0,
    depthKm: 40,
    maxScale: 40,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'ScalePromptReport',
    issueCorrect: '',
    lat: 36.3,
    lon: 139.0,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
  } as QuakeEvent;
}

function makeScheduler(
  dir: string,
  nowIso: string,
  events: QuakeEvent[],
): {scheduler: DailySummaryScheduler; sent: unknown[]; stateFile: string} {
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1'});
  const sent: unknown[] = [];
  const stateFile = join(dir, 'summary-state.json');
  const deps: DailySummaryDeps = {
    atlas: {
      getAllEvents: async () => events,
    } as unknown as DailySummaryDeps['atlas'],
    store,
    sender: {
      send: async (_channelId, message) => {
        sent.push(message);
        return 'm1';
      },
      edit: async () => {},
    },
    now: () => new Date(nowIso),
    stateFile,
  };
  return {scheduler: new DailySummaryScheduler(deps), sent, stateFile};
}

test('投稿済み日付の保存と読み戻し', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-summary-'));
  try {
    const file = join(dir, 'summary-state.json');
    assert.equal(loadLastPostedDate(file), null);
    saveLastPostedDate(file, '2026/11/27');
    assert.equal(loadLastPostedDate(file), '2026/11/27');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('summaryStatePath は購読ファイルと同じ場所に置く', () => {
  assert.equal(
    summaryStatePath('/data/subscriptions.json'),
    '/data/summary-state.json',
  );
  assert.equal(
    summaryStatePath('data/subscriptions.json'),
    'data/summary-state.json',
  );
});

test('再起動しても同じ日は再送しない', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-summary-'));
  try {
    // 🕐 2026-11-28 08:00 JST（= 2026-11-27T23:00Z）。昨日は 2026/11/27
    const events = [quake('q1', '2026/11/27 10:00:00')];
    const first = makeScheduler(dir, '2026-11-27T23:00:00.000Z', events);
    await first.scheduler.tick();
    assert.equal(first.sent.length, 1);
    // 📌 新しいスケジューラ（= 再起動相当）でも同日は送らない
    const second = makeScheduler(dir, '2026-11-27T23:30:00.000Z', events);
    await second.scheduler.tick();
    assert.equal(second.sent.length, 0);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

// ------------------------------------------
// 🌍 出自分類と国内／国外を分けた集計（2026-12-02 の実事例）
// ------------------------------------------
// 📌 国外分を国内集計へ混ぜると、「震度不明」はすべて国外
// （千島・スマトラ等）になり、「最大震度の地震」に台湾の地震
// （CWA の震度4。気象庁の震度階級とは別の物差し）が選ばれて
// しまう。台湾分は国外へ含める。同日の構成を再現して固定する
function dayQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    kind: 'quake',
    key: 'q',
    source: 'p2p',
    sources: ['p2p'],
    receivedAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    telegramId: 't',
    time: '2026/12/02 00:00:00',
    announcedTime: '2026/12/02 00:02:00',
    originTime: null,
    hypocenter: '群馬県南部',
    magnitude: 4.0,
    depthKm: 40,
    maxScale: 20,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'DetailScale',
    issueCorrect: '',
    lat: 36.3,
    lon: 139.0,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
    ...over,
  } as QuakeEvent;
}

// 🗓️ 2026-12-02 の再現（ハブの実イベント7件、そのまま）:
// 国内1件（青森県東方沖 M3.5・震度1）+ 国外4件（千島 M5.0/M5.1/
// M5.2、スマトラ M5.5）+ 台湾2件（TAIWAN M4.5・CWA 震度4、
// 宜蘭縣 M4.1・CWA 震度2）。当時の実際のサマリーは 震度4=台湾
// 13:32、震度2=宜蘭、震度1=青森、震度不明4件=国外4件 と数えて
// いた（その混ざり方が直す対象の不具合そのもの）
const DEC2: QuakeEvent[] = [
  dayQuake({
    key: 'd1',
    time: '2026/12/02 03:06:00',
    announcedTime: '2026/12/02 03:09:00',
    hypocenter: '青森県東方沖',
    maxScale: 10,
    magnitude: 3.5,
    source: 'dmdss',
    sources: ['dmdss', 'p2p'],
  }),
  dayQuake({
    key: 'f1',
    foreign: true,
    source: 'emsc',
    sources: ['emsc'],
    hypocenter: 'KURIL ISLANDS',
    maxScale: -1,
    magnitude: 5.0,
    time: '2026/12/02 13:10:00',
    originTime: '2026/12/02 13:10:00',
  }),
  dayQuake({
    key: 't1',
    foreign: true,
    source: 'cwa',
    sources: ['cwa', 'emsc'],
    hypocenter: 'TAIWAN',
    maxScale: 40,
    magnitude: 4.5,
    time: '2026/12/02 13:32:19',
    originTime: '2026/12/02 13:32:19',
  }),
  dayQuake({
    key: 'f2',
    foreign: true,
    source: 'emsc',
    sources: ['emsc', 'usgs'],
    hypocenter: 'KURIL ISLANDS',
    maxScale: -1,
    magnitude: 5.1,
    time: '2026/12/02 19:01:00',
    originTime: '2026/12/02 19:01:00',
  }),
  dayQuake({
    key: 'f3',
    foreign: true,
    source: 'emsc',
    sources: ['emsc', 'usgs'],
    hypocenter: 'KURIL ISLANDS',
    maxScale: -1,
    magnitude: 5.2,
    time: '2026/12/02 20:07:00',
    originTime: '2026/12/02 20:07:00',
  }),
  dayQuake({
    key: 't2',
    foreign: true,
    source: 'cwa',
    sources: ['cwa'],
    hypocenter: '宜蘭縣',
    maxScale: 20,
    magnitude: 4.1,
    time: '2026/12/02 21:03:00',
    originTime: '2026/12/02 21:03:00',
  }),
  dayQuake({
    key: 'f4',
    foreign: true,
    source: 'bmkg',
    sources: ['bmkg', 'emsc'],
    hypocenter: 'SOUTHERN SUMATRA, INDONESIA',
    maxScale: -1,
    magnitude: 5.5,
    time: '2026/12/02 22:17:00',
    originTime: '2026/12/02 22:17:00',
  }),
];

function fieldsByName(
  embed: ReturnType<EmbedBuilder['toJSON']>,
): Map<string, string> {
  return new Map((embed.fields ?? []).map(f => [f.name, f.value]));
}

test('出自分類: 国内 / 国外を分け、台湾（CWA）も国外に統合する', () => {
  assert.equal(quakeOrigin(dayQuake({foreign: false})), 'domestic');
  // 📌 台湾 CWA 経路も国外として扱う
  assert.equal(
    quakeOrigin(dayQuake({foreign: true, source: 'cwa', sources: ['cwa']})),
    'foreign',
  );
  assert.equal(
    quakeOrigin(
      dayQuake({foreign: true, source: 'cwa', sources: ['cwa', 'emsc']}),
    ),
    'foreign',
  );
  assert.equal(
    quakeOrigin(dayQuake({foreign: true, source: 'usgs', sources: ['usgs']})),
    'foreign',
  );
  assert.equal(
    quakeOrigin(dayQuake({foreign: true, source: 'emsc', sources: ['emsc']})),
    'foreign',
  );
  // 📌 実イベントでも確認: 千島 M5.0（emsc 単独）も宜蘭縣
  // （cwa 単独）も foreign
  const byKey = new Map(DEC2.map(e => [e.key, e]));
  assert.equal(quakeOrigin(byKey.get('f1')!), 'foreign');
  assert.equal(quakeOrigin(byKey.get('t2')!), 'foreign');
});

test('出自別集計: 2026-12-02 の実イベントで国内と国外（台湾込み）に分かれる', () => {
  const s = aggregateQuakesByOrigin(DEC2);
  assert.equal(s.total, 7);
  assert.equal(s.domestic.count, 1);
  assert.equal(s.domestic.strongCount, 0);
  assert.equal(s.domestic.bigMagnitudeCount, 0);
  assert.equal(s.domestic.maxEvent?.key, 'd1');
  // 📌 国外は台湾2件込みの6件。M5.0以上は4件のまま
  // （台湾は M4.5 / M4.1）、最大はスマトラ M5.5
  assert.equal(s.foreignCount, 6);
  assert.equal(s.foreignBigMagnitudeCount, 4);
  assert.equal(s.foreignLargest?.key, 'f4');
});

test('サマリー: 2026-12-02 の再現では見出しが国内分だけになり、国外（台湾込み）は別枠', () => {
  const embed = buildDailySummaryEmbed(DEC2, '2026/12/02').toJSON();
  assert.equal(embed.title, '昨日の地震まとめ（12月2日）');
  const fields = fieldsByName(embed);
  assert.equal(fields.get('地震の件数'), '1件');
  assert.equal(fields.get('震度5弱以上'), '0件');
  assert.equal(fields.get('M5.0以上'), '0件');
  // 📌 国外分が「震度不明」に積まれず、台湾の震度も混ざらない
  assert.equal(fields.get('震度別の件数'), '震度1: 1件');
  // 📌 最大震度は国内分（この日は青森の1件だけ）から選ばれる
  assert.equal(
    fields.get('最大震度の地震'),
    '青森県東方沖（最大震度 1 / M3.5 / 発生 2026/12/02 03:06:00）',
  );
  // 📌 台湾2件は国外の件数に含まれ、「台湾の地震」の節は出ない
  assert.equal(
    fields.get('国外の地震'),
    '全6件（M5.0以上 4件）\n最大の地震: SOUTHERN SUMATRA, INDONESIA（M5.5 / 発生 2026/12/02 22:17:00）',
  );
  assert.ok(!fields.has('台湾の地震'));
  for (const value of fields.values()) {
    assert.ok(!value.includes('震度不明'), `震度不明が残っている: ${value}`);
  }
});

test('サマリー: 国内0件の日は国外分だけが正しく出る', () => {
  const foreignOnly = DEC2.filter(e => e.foreign);
  const embed = buildDailySummaryEmbed(foreignOnly, '2026/12/02').toJSON();
  const fields = fieldsByName(embed);
  assert.equal(
    fields.get('国内の地震'),
    '昨日、国内の地震情報はありませんでした。',
  );
  assert.ok(!fields.has('地震の件数'));
  assert.ok(!fields.has('最大震度の地震'));
  assert.equal(
    fields.get('国外の地震'),
    '全6件（M5.0以上 4件）\n最大の地震: SOUTHERN SUMATRA, INDONESIA（M5.5 / 発生 2026/12/02 22:17:00）',
  );
  assert.ok(!fields.has('台湾の地震'));
  assert.equal(embed.description, undefined);
});

test('サマリー: 国外最大が台湾の地震なら国外の節の「最大の地震」に選ばれる', () => {
  const events = [
    dayQuake({
      key: 'f1',
      foreign: true,
      source: 'emsc',
      sources: ['emsc'],
      hypocenter: 'KURIL ISLANDS',
      maxScale: -1,
      magnitude: 5.0,
      time: '2026/12/02 13:10:00',
      originTime: '2026/12/02 13:10:00',
    }),
    dayQuake({
      key: 't1',
      foreign: true,
      source: 'cwa',
      sources: ['cwa', 'emsc'],
      hypocenter: 'TAIWAN',
      maxScale: 40,
      magnitude: 6.2,
      time: '2026/12/02 13:32:19',
      originTime: '2026/12/02 13:32:19',
    }),
  ];
  const s = aggregateQuakesByOrigin(events);
  assert.equal(s.foreignCount, 2);
  // 📌 台湾の M6.2 も M5.0以上に数える
  assert.equal(s.foreignBigMagnitudeCount, 2);
  assert.equal(s.foreignLargest?.key, 't1');
  const fields = fieldsByName(
    buildDailySummaryEmbed(events, '2026/12/02').toJSON(),
  );
  // 📌 国外分はマグニチュード基準のため、CWA の震度は出ない
  assert.equal(
    fields.get('国外の地震'),
    '全2件（M5.0以上 2件）\n最大の地震: TAIWAN（M6.2 / 発生 2026/12/02 13:32:19）',
  );
  assert.ok(!fields.has('台湾の地震'));
});

test('サマリー: 国外分が台湾だけの日は国外の節に統合されて出る', () => {
  const taiwanOnly = DEC2.filter(e => e.key === 't1' || e.key === 't2');
  const fields = fieldsByName(
    buildDailySummaryEmbed(taiwanOnly, '2026/12/02').toJSON(),
  );
  assert.equal(
    fields.get('国内の地震'),
    '昨日、国内の地震情報はありませんでした。',
  );
  assert.equal(
    fields.get('国外の地震'),
    '全2件（M5.0以上 0件）\n最大の地震: TAIWAN（M4.5 / 発生 2026/12/02 13:32:19）',
  );
  assert.ok(!fields.has('台湾の地震'));
});

test('サマリー: 台湾の無い日は通常の国外の節になる', () => {
  const noTaiwan = DEC2.filter(e => e.key !== 't1' && e.key !== 't2');
  const fields = fieldsByName(
    buildDailySummaryEmbed(noTaiwan, '2026/12/02').toJSON(),
  );
  assert.equal(fields.get('地震の件数'), '1件');
  assert.equal(
    fields.get('国外の地震'),
    '全4件（M5.0以上 4件）\n最大の地震: SOUTHERN SUMATRA, INDONESIA（M5.5 / 発生 2026/12/02 22:17:00）',
  );
  assert.ok(!fields.has('台湾の地震'));
});

test('サマリー: 国外0件の日は国外の節自体を出さない', () => {
  const domesticOnly = DEC2.filter(e => !e.foreign);
  const embed = buildDailySummaryEmbed(domesticOnly, '2026/12/02').toJSON();
  const fields = fieldsByName(embed);
  assert.equal(fields.get('地震の件数'), '1件');
  assert.ok(!fields.has('国外の地震'));
  assert.ok(!fields.has('台湾の地震'));
  assert.ok(!fields.has('国内の地震'));
});

test('サマリー: 全0件の日は「ありませんでした」になる', () => {
  const embed = buildDailySummaryEmbed([], '2026/12/02').toJSON();
  assert.equal(
    embed.description,
    '昨日、記録された地震情報はありませんでした。',
  );
  assert.equal((embed.fields ?? []).length, 0);
});

test('07:00 JST より前は投稿しない', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-summary-'));
  try {
    // 🕐 2026-11-28 06:30 JST（= 2026-11-27T21:30Z）
    const events = [quake('q1', '2026/11/27 10:00:00')];
    const {scheduler, sent} = makeScheduler(
      dir,
      '2026-11-27T21:30:00.000Z',
      events,
    );
    await scheduler.tick();
    assert.equal(sent.length, 0);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
