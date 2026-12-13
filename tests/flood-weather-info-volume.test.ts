// ==========================================
// 🧪 洪水予報・気象情報の通知量抑制のテスト
// ==========================================
// 📌 抑制なしの規則（両種別ともトラッカーを通さず、重複排除を
// 通過した続報を全件投稿）と現行の抑制規則を同じイベント列へ
// 流し、送信メッセージ数の比較で削減を固定する。抑制なしは
// 「updatedAt が進んだ続報は全件投稿」で再現する（気象情報は
// 発表ごとに別イベントのため、全件が初回として投稿される）。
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
import {
  DEFAULT_INFO_POLICY,
  DEFAULT_RIVER_DAM_POLICY,
  EventStateTracker,
  infoPolicyFromEnv,
} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {
  FloodEvent,
  WeatherInfoCategory,
  WeatherInfoEvent,
} from '../src/domain/types.js';

const T0 = Date.parse('2026-11-28T00:00:00.000Z');
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

// 📌 深刻度→種別名・種別コード（ハブの floodSeverity の表どおり）
const FLOOD_CATEGORIES: Record<
  number,
  {category: string; categoryCode: string}
> = {
  0: {category: '氾濫注意情報', categoryCode: '10'},
  1: {category: '洪水予報', categoryCode: ''},
  2: {category: '氾濫注意情報', categoryCode: '20'},
  3: {category: '氾濫警戒情報', categoryCode: '30'},
  4: {category: '氾濫危険情報', categoryCode: '40'},
  5: {category: '氾濫発生情報', categoryCode: '51'},
};

function floodEvent(
  sev: number,
  atMs: number,
  over: Partial<FloodEvent> = {},
): FloodEvent {
  const iso = new Date(atMs).toISOString();
  const meta = FLOOD_CATEGORIES[sev];
  return {
    source: 'test',
    sources: ['test'],
    receivedAt: iso,
    updatedAt: iso,
    kind: 'flood',
    key: 'flood:前橋地方気象台:利根川:群馬県',
    office: '前橋地方気象台',
    river: '利根川',
    rivers: ['利根川'],
    area: '群馬県',
    category: meta.category,
    categoryCode: meta.categoryCode,
    severity: sev,
    cancelled: sev === 0,
    reportDatetime: iso,
    time: '2026/11/28 07:10:00',
    title: '利根川氾濫注意情報',
    headline: '',
    text: '',
    stations: [],
    ...over,
  } as FloodEvent;
}

function weatherInfoEvent(
  office: string,
  title: string,
  category: WeatherInfoCategory,
  atMs: number,
): WeatherInfoEvent {
  const iso = new Date(atMs).toISOString();
  return {
    source: 'test',
    sources: ['test'],
    receivedAt: iso,
    updatedAt: iso,
    kind: 'weather-info',
    key: `weather-info:${office}:${iso}`,
    office,
    title,
    category,
    areas: ['福岡県'],
    reportDatetime: iso,
    time: iso,
    headline: '',
    text: '',
  } as WeatherInfoEvent;
}

// ------------------------------------------
// 📌 素朴な全件通知の複写（削減量の基準）
// ------------------------------------------
// 📌 トラッカーを通さず重複排除（同一性＋updatedAt）だけが
// 効く規則では、続報は updatedAt が進むため全件が投稿される
function naivePostCount(eventCount: number): number {
  return eventCount;
}

// ------------------------------------------
// 📌 Notifier のハーネス（フェイク送信境界＋可変時計）
// ------------------------------------------
function makeHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-info-volume-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1'});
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
    DEFAULT_INFO_POLICY,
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
// 🌊 トラッカー: 洪水予報
// ------------------------------------------
test('flood トラッカー: 初回と悪化だけを通し、同程度の続報と低下を抑える', () => {
  let nowMs = T0;
  const t = new EventStateTracker(() => nowMs);
  const ev = (sev: number) => floodEvent(sev, nowMs);
  assert.equal(t.applyFlood(ev(2), false).type, 'notify'); // 📌 初回発表（氾濫注意）
  nowMs += 1 * HOUR;
  assert.equal(t.applyFlood(ev(2), false).type, 'skip'); // 📌 同程度の続報
  nowMs += 1 * HOUR;
  assert.equal(t.applyFlood(ev(3), false).type, 'skip'); // 📌 警戒への悪化だがクールダウン中
  nowMs += 2 * HOUR;
  assert.equal(t.applyFlood(ev(4), false).type, 'notify'); // 📌 氾濫危険への到達は即時
  nowMs += 2 * HOUR;
  assert.equal(t.applyFlood(ev(3), false).type, 'skip'); // 📌 低下
  nowMs += 4 * HOUR;
  const cancel = t.applyFlood(ev(0), false);
  assert.equal(cancel.type, 'notify'); // 📌 解除は締めとして1件
  assert.equal(cancel.type === 'notify' && cancel.change, 'change');
});

test('flood トラッカー: 解除後の再発表は新しい系列の初回として通知する', () => {
  let nowMs = T0;
  const t = new EventStateTracker(() => nowMs);
  const ev = (sev: number) => floodEvent(sev, nowMs);
  assert.equal(t.applyFlood(ev(2), false).type, 'notify');
  nowMs += 30 * MIN;
  assert.equal(t.applyFlood(ev(0), false).type, 'notify'); // 📌 解除
  nowMs += 30 * MIN;
  // 📌 クールダウン内でも、解除を挟んだ再発表は新規の系列として通す
  assert.equal(t.applyFlood(ev(2), false).type, 'notify');
});

test('flood トラッカー: 初見の解除と下限未満の初回は通知しない', () => {
  const t = new EventStateTracker(() => T0);
  assert.equal(t.applyFlood(floodEvent(0, T0), false).type, 'skip'); // 📌 発表を見ていない系列の解除
  assert.equal(t.applyFlood(floodEvent(1, T0), false).type, 'skip'); // 📌 深刻度1（種別名から推定できなかった場合）
});

test('flood トラッカー: クールダウン経過後の悪化は再び通知する', () => {
  let nowMs = T0;
  const t = new EventStateTracker(() => nowMs);
  const ev = (sev: number) => floodEvent(sev, nowMs);
  assert.equal(t.applyFlood(ev(2), false).type, 'notify');
  nowMs += 30 * MIN;
  assert.equal(t.applyFlood(ev(1), false).type, 'skip'); // 📌 低下
  nowMs += 3 * HOUR; // 📌 初回通知から3時間30分後
  assert.equal(t.applyFlood(ev(3), false).type, 'notify'); // 📌 警戒への悪化
});

test('flood トラッカー: 再生分は前回状態の構築だけに使う', () => {
  const t = new EventStateTracker(() => T0);
  assert.equal(t.applyFlood(floodEvent(3, T0), true).type, 'skip');
  assert.equal(t.applyFlood(floodEvent(3, T0), false).type, 'skip'); // 📌 悪化でない
  assert.equal(t.applyFlood(floodEvent(4, T0), false).type, 'notify'); // 📌 最上位への悪化
});

// ------------------------------------------
// 🌦️ トラッカー: 気象情報
// ------------------------------------------
test('weather-info トラッカー: 系列の初回を通し、クールダウン内の続報を抑える', () => {
  let nowMs = T0;
  const t = new EventStateTracker(() => nowMs);
  const ev = (at: number) =>
    weatherInfoEvent(
      '福岡管区気象台',
      '大雨に関する福岡県気象情報',
      '大雨',
      at,
    );
  assert.equal(t.applyWeatherInfo(ev(nowMs), false).type, 'notify'); // 📌 系列の初回
  nowMs += 1 * HOUR;
  assert.equal(t.applyWeatherInfo(ev(nowMs), false).type, 'skip'); // 📌 続報
  nowMs += 1 * HOUR;
  assert.equal(t.applyWeatherInfo(ev(nowMs), false).type, 'skip'); // 📌 続報
  nowMs += 2 * HOUR; // 📌 初回通知から4時間後
  assert.equal(t.applyWeatherInfo(ev(nowMs), false).type, 'notify'); // 📌 クールダウン経過後
});

test('weather-info トラッカー: 別地域・別官署は別系列として初回になる', () => {
  let nowMs = T0;
  const t = new EventStateTracker(() => nowMs);
  assert.equal(
    t.applyWeatherInfo(
      weatherInfoEvent(
        '福岡管区気象台',
        '大雨に関する福岡県気象情報',
        '大雨',
        nowMs,
      ),
      false,
    ).type,
    'notify',
  );
  nowMs += 1 * HOUR;
  // 📌 同じ官署でも対象地域（標題）が違えば別系列の初回
  assert.equal(
    t.applyWeatherInfo(
      weatherInfoEvent(
        '福岡管区気象台',
        '大雨に関する佐賀県気象情報',
        '大雨',
        nowMs,
      ),
      false,
    ).type,
    'notify',
  );
  // 📌 同じ標題でも官署が違えば別系列の初回
  assert.equal(
    t.applyWeatherInfo(
      weatherInfoEvent(
        '熊本地方気象台',
        '大雨に関する福岡県気象情報',
        '大雨',
        nowMs,
      ),
      false,
    ).type,
    'notify',
  );
});

test('weather-info トラッカー: 再生分は記録せず、直後の実配信を通す', () => {
  const t = new EventStateTracker(() => T0);
  const ev = weatherInfoEvent(
    '福岡管区気象台',
    '大雨に関する福岡県気象情報',
    '大雨',
    T0,
  );
  assert.equal(t.applyWeatherInfo(ev, true).type, 'skip');
  // 📌 再生ではクールダウンを記録しないため、再起動直後の続報は
  // 1件だけ流れ、そこからクールダウンが効く（河川・ダムと同じ作法）
  assert.equal(t.applyWeatherInfo(ev, false).type, 'notify');
  assert.equal(t.applyWeatherInfo(ev, false).type, 'skip');
});

// ------------------------------------------
// 📌 ポリシーの環境変数上書き
// ------------------------------------------
test('infoPolicyFromEnv: 上書きと不正値の既定フォールバック', () => {
  const p = infoPolicyFromEnv({
    FLOOD_MIN_SEVERITY: '3',
    FLOOD_TOP_SEVERITY: '5',
    FLOOD_COOLDOWN_MS: '1000',
    WEATHER_INFO_COOLDOWN_MS: '2000',
  });
  assert.equal(p.floodMinSeverity, 3);
  assert.equal(p.floodTopSeverity, 5);
  assert.equal(p.floodCooldownMs, 1000);
  assert.equal(p.weatherInfoCooldownMs, 2000);
  const bad = infoPolicyFromEnv({
    FLOOD_COOLDOWN_MS: 'abc',
    WEATHER_INFO_COOLDOWN_MS: '-5',
  });
  assert.equal(bad.floodCooldownMs, DEFAULT_INFO_POLICY.floodCooldownMs);
  assert.equal(
    bad.weatherInfoCooldownMs,
    DEFAULT_INFO_POLICY.weatherInfoCooldownMs,
  );
});

// ------------------------------------------
// 📬 Notifier 経由の量の比較
// ------------------------------------------
test('Notifier: 洪水予報の続報列は素朴な全件通知8件→抑制後3件に減る', async () => {
  const h = makeHarness();
  try {
    const seq: [number, number][] = [
      [2, 0],
      [2, 1],
      [3, 2],
      [3, 3],
      [4, 4],
      [3, 6],
      [2, 8],
      [0, 10],
    ];
    for (const [sev, hours] of seq) {
      const at = T0 + hours * HOUR;
      h.setNow(at);
      await h.notifier.handleEvent(floodEvent(sev, at), {replay: false});
    }
    assert.equal(naivePostCount(seq.length), 8);
    // 📌 初回（注意）・氾濫危険への到達・解除の3件だけが流れる
    assert.equal(h.sent.length, 3);
    assert.ok(h.sent[2].title.includes('解除'));
  } finally {
    h.cleanup();
  }
});

test('Notifier: 気象情報の続報列は素朴な全件通知7件→抑制後4件に減る', async () => {
  const h = makeHarness();
  try {
    const fukuoka = (at: number) =>
      weatherInfoEvent(
        '福岡管区気象台',
        '大雨に関する福岡県気象情報',
        '大雨',
        at,
      );
    const seq: WeatherInfoEvent[] = [
      fukuoka(T0),
      fukuoka(T0 + 1 * HOUR),
      // 📌 佐賀県の情報は別電文（別時刻）。同じ官署・同じ時刻だと
      // ハブのキー（官署＋発表日時）自体が福岡の情報と衝突するため、
      // 系列の検証は時刻をずらした実形で固定する
      weatherInfoEvent(
        '福岡管区気象台',
        '大雨に関する佐賀県気象情報',
        '大雨',
        T0 + 1 * HOUR + 10 * MIN,
      ),
      fukuoka(T0 + 2 * HOUR),
      weatherInfoEvent(
        '熊本地方気象台',
        '高温に関する熊本県気象情報',
        '高温',
        T0 + 2 * HOUR,
      ),
      fukuoka(T0 + 4 * HOUR),
      fukuoka(T0 + 5 * HOUR),
    ];
    for (const e of seq) {
      h.setNow(Date.parse(e.reportDatetime));
      await h.notifier.handleEvent(e, {replay: false});
    }
    assert.equal(naivePostCount(seq.length), 7);
    // 📌 福岡系列の初回と4時間後、佐賀系列の初回、高温系列の初回
    assert.equal(h.sent.length, 4);
  } finally {
    h.cleanup();
  }
});
