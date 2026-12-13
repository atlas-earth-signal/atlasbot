// ==========================================
// テスト: PTWC 津波速報の表示
// ==========================================
// イベントのフィクスチャは、ハブの実変換器が tsunami.gov の
// 実 CAP 文書を変換した
// 出力をそのまま使う（tests/fixtures/ptwc/。出所はハブ
// tests/fixtures/ptwc/ の実物フィクスチャ）。
// 確認する点:
// - 日本語プロファイル: 出典フッターが経路で出し分けられ、
//   PTWC では CAP の見出し・震源・本文が原文のまま載る
// - 気象庁経路の Embed は仕様どおりの文面になる
// - 英語プロファイル: PTWC 速報が取り込まれ、購読判定（規模・
//   地域）を通って英語 Embed で届く
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import type {EmbedBuilder} from 'discord.js';
import {
  buildTsunamiEmbed,
  isPtwcTsunami,
  ptwcInstructionText,
  ptwcQuakeLine,
  TSUNAMI_FOOTER,
  TSUNAMI_PTWC_FOOTER,
  tsunamiFooterText,
} from '../src/discord/embeds/tsunami.js';
import {
  buildTsunamiAlertEmbed,
  sourceNames,
  tsunamiGradeLabelEn,
} from '../src/discord/global/embeds.js';
import {GlobalNotifier} from '../src/discord/global/profile.js';
import {asPtwcTsunami} from '../src/domain/global/types.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {AtlasEventBase, TsunamiEvent} from '../src/domain/types.js';

function fixture(name: string): TsunamiEvent {
  const raw = readFileSync(
    new URL(`../../tests/fixtures/ptwc/${name}`, import.meta.url),
    'utf-8',
  );
  return JSON.parse(raw) as TsunamiEvent;
}

function field(embed: ReturnType<EmbedBuilder['toJSON']>, name: string) {
  return (embed.fields ?? []).find(f => f.name === name);
}

// ------------------------------------------
// 日本語プロファイル
// ------------------------------------------

test('PTWC 判定: cap を持つイベントだけが PTWC 扱いになる', () => {
  assert.equal(isPtwcTsunami(fixture('wehw40-watch.json')), true);
  const jma = fixture('wehw40-watch.json');
  delete jma.cap;
  jma.source = 'p2p';
  jma.sources = ['p2p'];
  assert.equal(isPtwcTsunami(jma), false);
  assert.equal(tsunamiFooterText(jma), TSUNAMI_FOOTER);
});

test('津波 Embed (PTWC Watch): フッター・見出し・震源・区域が原文で載る', () => {
  const e = fixture('wehw40-watch.json');
  const embed = buildTsunamiEmbed(e).toJSON();
  assert.equal(embed.footer?.text, TSUNAMI_PTWC_FOOTER);
  assert.equal(embed.title, '津波警報');
  assert.equal(embed.color, 0xd32f2f);
  assert.equal(embed.description, 'TSUNAMI WATCH');
  const quake = field(embed, '震源');
  assert.ok(quake?.value.includes('M8.0'));
  assert.ok(quake?.value.includes('深さ 74km'));
  assert.ok(quake?.value.includes('KAMCHATKA'));
  const areas = field(embed, '対象区域');
  assert.ok(
    areas?.value.includes('ALL COUNTIES IN THE STATE OF HAWAII: 津波警報'),
  );
  const body = field(embed, '本文');
  assert.ok(body?.value.includes('Event details: Preliminary magnitude 8.0'));
  // 指示文は CAP の定型 "N/A" のため出ない
  assert.equal(field(embed, '指示'), undefined);
  assert.equal(ptwcInstructionText(e), null);
  assert.ok(ptwcQuakeLine(e)?.includes('M8.0（Mwp）'));
});

test('津波 Embed (PTWC 取消): 解除タイトルと見出しで取消として出る', () => {
  const embed = buildTsunamiEmbed(fixture('wehw40-cancellation.json')).toJSON();
  assert.equal(embed.title, '津波情報（解除）');
  assert.equal(embed.color, 0x43a047);
  // 見出し（原文）が説明文になり、気象庁経路の解除文にはならない
  assert.equal(embed.description, 'FINAL TSUNAMI ADVISORY');
  assert.equal(embed.footer?.text, TSUNAMI_PTWC_FOOTER);
});

test('津波 Embed (PTWC 脅威メッセージ): 級 Unknown は津波情報として出る', () => {
  const embed = buildTsunamiEmbed(fixture('wepa40-undetermined.json')).toJSON();
  assert.equal(embed.title, '津波情報');
  assert.equal(embed.description, 'PTWC TSUNAMI THREAT MESSAGE');
  assert.equal(embed.footer?.text, TSUNAMI_PTWC_FOOTER);
  const quake = field(embed, '震源');
  assert.ok(quake?.value.includes('M7.5'));
  assert.ok(quake?.value.includes('RAT ISLANDS'));
});

test('津波 Embed (PTWC 情報文): 見出しが無い場合は本文が説明文になる', () => {
  const e = fixture('wegm42-information.json');
  const embed = buildTsunamiEmbed(e).toJSON();
  assert.equal(embed.title, '津波情報');
  assert.equal(embed.description, e.cap?.infos[0]?.description);
  assert.equal(embed.footer?.text, TSUNAMI_PTWC_FOOTER);
});

test('津波 Embed (気象庁経路): 仕様どおりの文面になる', () => {
  const jma: TsunamiEvent = {
    kind: 'tsunami',
    key: '552:12345',
    source: 'p2p',
    sources: ['p2p', 'dmdss'],
    receivedAt: '2026-11-28T07:35:00.000Z',
    updatedAt: '2026-11-28T07:35:00.000Z',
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
  };
  const embed = buildTsunamiEmbed(jma).toJSON();
  assert.deepEqual(embed, {
    title: '津波警報',
    color: 0xd32f2f,
    footer: {
      text: '出典: 気象庁・P2P地震情報（津波情報）｜ATLAS 編集電文',
      icon_url: undefined,
    },
    fields: [
      {name: '発表時刻', value: '2026/11/28 07:35:00', inline: true},
      {
        name: '対象区域',
        value:
          '宮城県沿岸: 津波警報 / 予想 3m / 第1波到達 第1波到達を確認\n岩手県沿岸: 津波注意報 / 予想 1m',
      },
    ],
    timestamp: '2026-11-27T22:35:00.000Z',
  });
  const cancelled = buildTsunamiEmbed({...jma, cancelled: true}).toJSON();
  assert.equal(cancelled.title, '津波情報（解除）');
  assert.equal(cancelled.description, '津波警報・注意報は解除されました。');
  assert.equal(cancelled.footer?.text, TSUNAMI_FOOTER);
});

// ------------------------------------------
// 英語プロファイル
// ------------------------------------------

test('sourceNames: ptwc は PTWC と表示される', () => {
  assert.equal(sourceNames(['ptwc']), 'PTWC');
  assert.equal(tsunamiGradeLabelEn('Warning'), 'Tsunami Warning');
  assert.equal(tsunamiGradeLabelEn('Watch'), 'Tsunami Advisory');
  assert.equal(tsunamiGradeLabelEn('Forecast'), 'Tsunami Information');
});

test('asPtwcTsunami: PTWC 津波だけを通し、気象庁津波と他種別を落とす', () => {
  assert.ok(asPtwcTsunami(fixture('wehw40-watch.json')));
  const jma = fixture('wehw40-watch.json');
  delete jma.cap;
  assert.equal(asPtwcTsunami(jma), null);
  assert.equal(asPtwcTsunami({kind: 'quake', key: 'k', updatedAt: 'x'}), null);
});

test('Global tsunami embed (Watch): title, footer, quake, areas, bulletin', () => {
  const e = fixture('wehw40-watch.json');
  const embed = buildTsunamiAlertEmbed(e).toJSON();
  assert.equal(embed.title, 'Tsunami Watch');
  assert.equal(embed.color, 0xd32f2f);
  assert.equal(embed.footer?.text, 'ATLAS Global | Data: PTWC via ATLAS');
  assert.equal(embed.description, 'TSUNAMI WATCH');
  const details = field(embed, 'Details');
  assert.ok(
    details?.value.includes('Event details: Preliminary magnitude 8.0'),
  );
  const quake = field(embed, 'Earthquake');
  assert.ok(quake?.value.includes('M8.0 (Mwp)'));
  assert.ok(quake?.value.includes('KAMCHATKA'));
  assert.equal(field(embed, 'Depth')?.value, '74 km');
  const areas = field(embed, 'Areas');
  assert.ok(
    areas?.value.includes(
      'ALL COUNTIES IN THE STATE OF HAWAII — Tsunami Warning',
    ),
  );
  const bulletin = field(embed, 'Bulletin');
  assert.ok(bulletin?.value.includes('WEHW40 #1'));
  assert.ok(bulletin?.value.includes('tsunami.gov'));
  assert.equal(field(embed, 'Instructions'), undefined);
  assert.equal(embed.timestamp, '2025-07-29T23:34:01.000Z');
});

test('Global tsunami embed (Cancellation): renders as a cancellation', () => {
  const embed = buildTsunamiAlertEmbed(
    fixture('wehw40-cancellation.json'),
  ).toJSON();
  assert.equal(embed.title, 'Tsunami Cancellation');
  assert.equal(embed.color, 0x43a047);
  assert.equal(embed.description, 'FINAL TSUNAMI ADVISORY');
});

test('Global tsunami embed (Information): headline-less bulletin uses its description', () => {
  const e = fixture('wegm42-information.json');
  const embed = buildTsunamiAlertEmbed(e).toJSON();
  assert.equal(embed.title, 'Tsunami Information');
  assert.equal(embed.description, e.cap?.infos[0]?.description);
});

// ------------------------------------------
// 英語プロファイルのパイプライン
// ------------------------------------------

const NOW = Date.parse('2026-11-29T12:00:00Z');

function harness(subs: {minMagnitude?: number; region?: string}[] = [{}]) {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-global-ptwc-'));
  const store = new SubscriptionStore(
    join(dir, 'subscriptions.json'),
    () => {},
  );
  subs.forEach((s, i) =>
    store.upsert({guildId: 'g1', channelId: `c${i + 1}`, ...s}),
  );
  const sent: {channelId: string; title?: string}[] = [];
  const notifier = new GlobalNotifier(
    store,
    async (channelId, embed: EmbedBuilder) => {
      sent.push({channelId, title: embed.data.title});
    },
    () => {},
    () => NOW,
  );
  return {
    notifier,
    sent,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('pipeline: a PTWC bulletin is delivered to matching subscriptions', async () => {
  const {notifier, sent, cleanup} = harness();
  try {
    notifier.handleEvent(
      fixture('wehw40-watch.json') as unknown as AtlasEventBase,
    );
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].title, 'Tsunami Watch');
    assert.equal(notifier.ptwcTsunamiSeen, 1);
    // 同じ updatedAt の再送は重複排除される
    notifier.handleEvent(
      fixture('wehw40-watch.json') as unknown as AtlasEventBase,
    );
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 1);
  } finally {
    cleanup();
  }
});

test('pipeline: magnitude and region filters apply via the source quake', async () => {
  // WEPA40 Rat Islands: M7.5, Aleutians (pacific)。下限 M8.0 と
  // 地域 asia には届かない
  const {notifier, sent, cleanup} = harness([
    {minMagnitude: 8.0},
    {region: 'asia'},
    {},
  ]);
  try {
    notifier.handleEvent(
      fixture('wepa40-undetermined.json') as unknown as AtlasEventBase,
    );
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].channelId, 'c3');
    assert.equal(sent[0].title, 'Tsunami Undetermined');
  } finally {
    cleanup();
  }
});

test('pipeline: replay seeding marks PTWC bulletins as seen without posting', async () => {
  const {notifier, sent, cleanup} = harness();
  try {
    notifier.recordBaseline(
      fixture('wehw40-watch.json') as unknown as AtlasEventBase,
    );
    notifier.handleEvent(
      fixture('wehw40-watch.json') as unknown as AtlasEventBase,
    );
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 0);
    assert.equal(notifier.ptwcTsunamiSeen, 0);
  } finally {
    cleanup();
  }
});

test('pipeline: JMA-source tsunami events are not taken by the global profile', async () => {
  const {notifier, sent, cleanup} = harness();
  try {
    const jma = fixture('wehw40-watch.json');
    delete jma.cap;
    jma.source = 'p2p';
    jma.sources = ['p2p'];
    notifier.handleEvent(jma as unknown as AtlasEventBase);
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 0);
    assert.equal(notifier.ptwcTsunamiSeen, 0);
  } finally {
    cleanup();
  }
});
