// ==========================================
// 🧪 河川・ダムの通知量抑制のテスト
// ==========================================
// 📌 方針（河川: 氾濫注意以上での変化と回復を全て通知／ダム:
// 放流の開始・停止を全て通知）と新方針を同じイベント列へ流し、
// 送信メッセージ数の前後比較で削減を固定する。方針は当時の
// applyRiver の複写と「ダムは遷移イベントを全て投稿」で再現する。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  Notifier,
  type ChannelSender,
  type OutgoingMessage,
} from '../src/discord/notify.js';
import {buildRiverBatchEmbed} from '../src/discord/embeds/river.js';
import {
  DEFAULT_RIVER_DAM_POLICY,
  EventStateTracker,
  riverDamPolicyFromEnv,
} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {DamEvent, RiverEvent} from '../src/domain/types.js';

const T0 = Date.parse('2026-11-28T00:00:00.000Z');
const MIN = 60 * 1000;

const LEVEL_STATES: Record<number, string> = {
  [-1]: '欠測',
  0: '平常',
  1: '水防団待機水位超過',
  2: '氾濫注意水位超過',
  3: '避難判断水位超過',
  4: '氾濫危険水位超過',
  5: '氾濫発生水位超過',
};

function riverEvent(
  stationCode: string,
  sev: number,
  atMs: number,
  over: Partial<RiverEvent> = {},
): RiverEvent {
  const iso = new Date(atMs).toISOString();
  return {
    source: 'test',
    sources: ['test'],
    receivedAt: iso,
    updatedAt: iso,
    kind: 'river',
    key: `river:${stationCode}`,
    metric: 'level',
    stationCode,
    stationName: `観測所${stationCode}`,
    riverName: '利根川',
    systemName: '利根川水系',
    value: sev < 0 ? null : 1 + sev,
    observedAt: '2026/11/28 07:00',
    time: '2026/11/28 07:10:00',
    levelState: LEVEL_STATES[sev],
    stateSeverity: sev,
    thresholds: {standby: 2, caution: 3, refuge: 4, danger: 5, flood: 6},
    ...over,
  } as RiverEvent;
}

function damEvent(
  discharging: boolean,
  atMs: number,
  over: Partial<DamEvent> = {},
): DamEvent {
  const iso = new Date(atMs).toISOString();
  return {
    source: 'test',
    sources: ['test'],
    receivedAt: iso,
    updatedAt: iso,
    kind: 'dam',
    key: 'dam:D1',
    damCode: 'D1',
    name: '下久保ダム',
    riverName: '神流川',
    systemName: '利根川水系',
    storageLevel: 100,
    storageRate: 80,
    inflow: 10,
    outflow: discharging ? 20 : 0,
    discharging,
    observedAt: '2026/11/28 07:00',
    time: '2026/11/28 07:10:00',
    ...over,
  } as DamEvent;
}

// ------------------------------------------
// 📌 素朴な全件通知の複写（削減量の基準）
// ------------------------------------------
// 📌 抑制なしの規則: 氾濫注意以上での変化（低下・横ばい移動を
// 含む）と、そこからの回復を全て通知する
function naiveRiverPostCount(sevs: number[]): number {
  let prev = 0;
  let count = 0;
  for (const sev of sevs) {
    const p = prev;
    prev = sev;
    if (sev >= 2 && sev !== p) count++;
    else if (p >= 2 && sev >= 0 && sev < 2) count++;
  }
  return count;
}

// ------------------------------------------
// 📌 Notifier のハーネス（フェイク送信境界＋可変時計）
// ------------------------------------------
function makeHarness(notifyKinds?: Record<string, boolean>) {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-volume-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1', notifyKinds});
  const sent: {channelId: string; title: string}[] = [];
  const sender: ChannelSender = {
    send: async (channelId: string, message: OutgoingMessage) => {
      sent.push({channelId, title: message.embed.toJSON().title ?? ''});
      return 'm1';
    },
    edit: async () => {},
  };
  let nowMs = T0;
  const notifier = new Notifier(
    store,
    sender,
    undefined,
    undefined,
    () => nowMs,
    DEFAULT_RIVER_DAM_POLICY,
  );
  return {
    notifier,
    sent,
    setNow: (ms: number) => {
      nowMs = ms;
    },
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

// ------------------------------------------
// 🌊 トラッカー: 河川
// ------------------------------------------
test('river トラッカー: 下限・低下・回復は通知せず、悪化だけを通す', () => {
  let nowMs = T0;
  const t = new EventStateTracker(() => nowMs);
  const ev = (sev: number) => riverEvent('S1', sev, nowMs);
  assert.equal(t.applyRiver(ev(1), false).type, 'skip'); // 📌 水防団待機への上昇は下限未満
  assert.equal(t.applyRiver(ev(2), false).type, 'notify'); // 📌 氾濫注意への悪化
  nowMs += 10 * MIN;
  assert.equal(t.applyRiver(ev(2), false).type, 'skip'); // 📌 横ばい
  assert.equal(t.applyRiver(ev(1), false).type, 'skip'); // 📌 低下
  assert.equal(t.applyRiver(ev(0), false).type, 'skip'); // 📌 回復
});

test('river トラッカー: クールダウン中は最上位（氾濫危険以上）だけ即時通知する', () => {
  let nowMs = T0;
  const t = new EventStateTracker(() => nowMs);
  const ev = (sev: number) => riverEvent('S1', sev, nowMs);
  assert.equal(t.applyRiver(ev(2), false).type, 'notify');
  nowMs += 10 * MIN;
  assert.equal(t.applyRiver(ev(3), false).type, 'skip'); // 📌 避難判断はクールダウン対象
  nowMs += 10 * MIN;
  assert.equal(t.applyRiver(ev(4), false).type, 'notify'); // 📌 氾濫危険は即時
  nowMs += 10 * MIN;
  assert.equal(t.applyRiver(ev(5), false).type, 'notify'); // 📌 氾濫発生も即時
});

test('river トラッカー: クールダウン経過後の悪化は再び通知する', () => {
  let nowMs = T0;
  const t = new EventStateTracker(() => nowMs);
  const ev = (sev: number) => riverEvent('S1', sev, nowMs);
  assert.equal(t.applyRiver(ev(2), false).type, 'notify');
  nowMs += 30 * MIN;
  assert.equal(t.applyRiver(ev(1), false).type, 'skip');
  nowMs += 3 * 60 * MIN; // 📌 初回通知から3時間30分後
  assert.equal(t.applyRiver(ev(2), false).type, 'notify');
});

test('river トラッカー: 再生分は前回状態の構築だけに使う', () => {
  const t = new EventStateTracker(() => T0);
  assert.equal(t.applyRiver(riverEvent('S1', 3, T0), true).type, 'skip');
  assert.equal(t.applyRiver(riverEvent('S1', 3, T0), false).type, 'skip'); // 📌 悪化でない
  assert.equal(t.applyRiver(riverEvent('S1', 4, T0), false).type, 'notify'); // 📌 最上位への悪化
});

// ------------------------------------------
// 🏞️ トラッカー: ダム
// ------------------------------------------
test('dam トラッカー: 放流開始だけを通知し、停止・継続・クールダウン中の再開を抑える', () => {
  let nowMs = T0;
  const t = new EventStateTracker(() => nowMs);
  const ev = (d: boolean) => damEvent(d, nowMs);
  assert.equal(t.applyDam(ev(false), false).type, 'skip'); // 📌 非放流の初回観測
  assert.equal(t.applyDam(ev(true), false).type, 'notify'); // 📌 放流開始
  nowMs += 30 * MIN;
  assert.equal(t.applyDam(ev(true), false).type, 'skip'); // 📌 放流継続中の更新
  nowMs += 30 * MIN;
  assert.equal(t.applyDam(ev(false), false).type, 'skip'); // 📌 放流停止
  nowMs += 30 * MIN;
  assert.equal(t.applyDam(ev(true), false).type, 'skip'); // 📌 クールダウン中の再開
  nowMs += 2 * 60 * MIN; // 📌 初回通知から3時間30分後
  assert.equal(t.applyDam(ev(false), false).type, 'skip');
  assert.equal(t.applyDam(ev(true), false).type, 'notify'); // 📌 クールダウン経過後の再開
});

test('dam トラッカー: 再生分は前回状態の構築だけに使う', () => {
  const t = new EventStateTracker(() => T0);
  assert.equal(t.applyDam(damEvent(true, T0), true).type, 'skip');
  assert.equal(t.applyDam(damEvent(true, T0), false).type, 'skip'); // 📌 放流継続として扱う
  assert.equal(t.applyDam(damEvent(false, T0), false).type, 'skip');
  assert.equal(t.applyDam(damEvent(true, T0), false).type, 'notify'); // 📌 停止を挟んだ開始
});

// ------------------------------------------
// 📌 ポリシーの環境変数上書き
// ------------------------------------------
test('riverDamPolicyFromEnv: 上書きと不正値の既定フォールバック', () => {
  const p = riverDamPolicyFromEnv({
    RIVER_COOLDOWN_MS: '1000',
    RIVER_MIN_SEVERITY: '3',
    RIVER_BATCH_WINDOW_MS: '5000',
    DAM_COOLDOWN_MS: '2000',
  });
  assert.equal(p.riverCooldownMs, 1000);
  assert.equal(p.riverMinSeverity, 3);
  assert.equal(p.riverBatchWindowMs, 5000);
  assert.equal(p.damCooldownMs, 2000);
  const bad = riverDamPolicyFromEnv({
    RIVER_COOLDOWN_MS: 'abc',
    DAM_COOLDOWN_MS: '-5',
  });
  assert.equal(bad.riverCooldownMs, DEFAULT_RIVER_DAM_POLICY.riverCooldownMs);
  assert.equal(bad.damCooldownMs, DEFAULT_RIVER_DAM_POLICY.damCooldownMs);
});

// ------------------------------------------
// 🌊 集約 Embed
// ------------------------------------------
test('buildRiverBatchEmbed: 全観測所を深刻度順に載せ、上限を超えたら件数を明示する', () => {
  const three = [
    riverEvent('S1', 2, T0),
    riverEvent('S2', 4, T0),
    riverEvent('S3', 3, T0),
  ];
  const json = buildRiverBatchEmbed(three).toJSON();
  assert.match(json.title ?? '', /3観測所/);
  assert.equal(json.color, 0xd32f2f); // 📌 最も深刻な観測所（氾濫危険）の色
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  const list = fields['対象観測所'];
  assert.ok(list.indexOf('観測所S2') < list.indexOf('観測所S3'));
  assert.ok(list.indexOf('観測所S3') < list.indexOf('観測所S1'));

  const many = Array.from({length: 20}, (_, i) => riverEvent(`S${i}`, 2, T0));
  const manyFields = Object.fromEntries(
    (buildRiverBatchEmbed(many).toJSON().fields ?? []).map(f => [
      f.name,
      f.value,
    ]),
  );
  assert.match(manyFields['対象観測所'], /ほか5観測所/);
});

// ------------------------------------------
// 📬 Notifier 経由の前後比較（メッセージ数）
// ------------------------------------------
test('Notifier river: 雨の波（40観測所の悪化と回復）で素朴な全件通知170件 → 抑制後2件', async () => {
  const h = makeHarness();
  try {
    const stations = Array.from({length: 40}, (_, i) => `S${i + 1}`);
    const topStations = stations.slice(0, 10);
    const steps: {at: number; sevOf: (s: string) => number}[] = [
      {at: T0, sevOf: () => 0},
      {at: T0 + 10 * MIN, sevOf: () => 1},
      {at: T0 + 20 * MIN, sevOf: () => 2},
      {at: T0 + 30 * MIN, sevOf: () => 3},
      {at: T0 + 40 * MIN, sevOf: s => (topStations.includes(s) ? 4 : 3)},
      {at: T0 + 120 * MIN, sevOf: () => 2},
      {at: T0 + 180 * MIN, sevOf: () => 1},
      {at: T0 + 240 * MIN, sevOf: () => 0},
    ];
    for (const step of steps) {
      h.setNow(step.at);
      for (const s of stations) {
        await h.notifier.handleEvent(riverEvent(s, step.sevOf(s), step.at), {
          replay: false,
        });
      }
      await h.notifier.flushRiverBatches();
    }
    // 📌 方針: 観測所ごとの遷移のたびに1件（集約なし）
    let naive = 0;
    for (const s of stations)
      naive += naiveRiverPostCount(steps.map(st => st.sevOf(s)));
    assert.equal(naive, 170);
    // 📌 新方針: 氾濫注意への悪化を水系で1件＋氾濫危険への到達を1件
    assert.equal(h.sent.length, 2);
    assert.match(h.sent[0].title, /40観測所/);
    assert.match(h.sent[1].title, /10観測所/);
  } finally {
    h.cleanup();
  }
});

test('Notifier river: 基準水位付近の振動（6時間）で素朴な全件通知37件 → 抑制後3件', async () => {
  const h = makeHarness();
  try {
    let naive = 0;
    let prev = 0;
    for (let m = 0; m <= 360; m += 10) {
      const sev = m % 20 === 0 ? 2 : 1;
      // 📌 方針の複写（振動のたびに悪化と回復の両方が投稿される）
      if (sev >= 2 && sev !== prev) naive++;
      else if (prev >= 2 && sev >= 0 && sev < 2) naive++;
      prev = sev;
      const at = T0 + m * MIN;
      h.setNow(at);
      await h.notifier.handleEvent(
        riverEvent('S1', sev, at, {
          systemName: '那珂川水系',
          riverName: '那珂川',
        }),
        {replay: false},
      );
      await h.notifier.flushRiverBatches();
    }
    assert.equal(naive, 37);
    // 📌 新方針: 初回＋クールダウン（3時間）経過ごとの再悪化だけ
    assert.equal(h.sent.length, 3);
  } finally {
    h.cleanup();
  }
});

test('Notifier dam: 開始/停止の繰り返しで素朴な全件通知6件 → 抑制後2件', async () => {
  const h = makeHarness();
  try {
    const seq: {at: number; discharging: boolean}[] = [
      {at: T0, discharging: true}, // 📌 開始
      {at: T0 + 30 * MIN, discharging: true}, // 📌 継続中の更新
      {at: T0 + 60 * MIN, discharging: false}, // 📌 停止
      {at: T0 + 90 * MIN, discharging: true}, // 📌 再開（クールダウン中）
      {at: T0 + 200 * MIN, discharging: false}, // 📌 停止
      {at: T0 + 210 * MIN, discharging: true}, // 📌 再開（クールダウン経過後）
    ];
    for (const step of seq) {
      h.setNow(step.at);
      await h.notifier.handleEvent(damEvent(step.discharging, step.at), {
        replay: false,
      });
    }
    // 📌 方針は遷移・更新のたびに投稿していた（6件）
    assert.equal(seq.length, 6);
    assert.equal(h.sent.length, 2);
    assert.ok(h.sent.every(s => s.title.includes('放流開始')));
  } finally {
    h.cleanup();
  }
});

test('Notifier river バッチ: 水系が違えば分かれ、同一観測所は最も深刻な版だけが残る', async () => {
  const h = makeHarness();
  try {
    h.setNow(T0);
    await h.notifier.handleEvent(riverEvent('S1', 2, T0), {replay: false});
    await h.notifier.handleEvent(riverEvent('S2', 3, T0), {replay: false});
    await h.notifier.handleEvent(
      riverEvent('S9', 2, T0, {systemName: '那珂川水系', riverName: '那珂川'}),
      {replay: false},
    );
    await h.notifier.flushRiverBatches();
    assert.equal(h.sent.length, 2);
    const tone = h.sent.find(s => s.title.includes('利根川水系'));
    assert.match(tone?.title ?? '', /2観測所/);
    // 📌 同一観測所が窓内で 2→4 と悪化したら1件（単独 Embed）になる
    h.setNow(T0 + 10 * MIN);
    await h.notifier.handleEvent(
      riverEvent('S7', 2, T0 + 10 * MIN, {
        systemName: '久慈川水系',
        riverName: '久慈川',
      }),
      {replay: false},
    );
    await h.notifier.handleEvent(
      riverEvent('S7', 4, T0 + 10 * MIN, {
        systemName: '久慈川水系',
        riverName: '久慈川',
      }),
      {replay: false},
    );
    await h.notifier.flushRiverBatches();
    const kuji = h.sent.filter(s => s.title.includes('久慈川'));
    assert.equal(kuji.length, 1);
    assert.match(kuji[0].title, /観測所S7/); // 📌 単独 Embed のタイトル形式
  } finally {
    h.cleanup();
  }
});

test('Notifier river/dam: 購読で種別 OFF のチャンネルには集約後も送らない', async () => {
  const h = makeHarness({river: false, dam: false});
  try {
    h.setNow(T0);
    await h.notifier.handleEvent(riverEvent('S1', 4, T0), {replay: false});
    await h.notifier.flushRiverBatches();
    await h.notifier.handleEvent(damEvent(true, T0), {replay: false});
    assert.equal(h.sent.length, 0);
  } finally {
    h.cleanup();
  }
});
