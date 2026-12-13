// ==========================================
// 🧪 長期見通しのテスト
// ==========================================
// 📌 長期見通し: 系列（系統＋官署＋標題＋対象周期）の初回
// だけを通すトラッカーと、項目＋見出し・本文のダイジェスト
// Embed を検証する。早期注意情報（possibility）は定時電文
// の常設型のため常に抑えることも固定する。
// 📌 両種別とも既定 OFF（KIND_DEFAULTS）で、明示的に有効化
// したチャンネルだけに届く。
// 📌 イベントの形と本文は ハブ側の実電文フィクスチャ
// （2026-11〜12月に取得した実電文）を変換器そのもので変換
// した実値に基づく（合成フィクスチャは作らない）。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {EventStateTracker, outlookSeriesKey} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {OutlookEvent} from '../src/domain/types.js';
import {buildOutlookEmbed} from '../src/discord/embeds/outlook.js';

const BASE = {
  source: 'jma-xml',
  sources: ['jma-xml'],
  receivedAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
};

// 🔭 季節予報（全般1か月予報、気象庁本庁）。実フィクスチャ
// （2026-11-26 の VPZK50 実電文を変換した形）と同値
function seasonal(over: Partial<OutlookEvent> = {}): OutlookEvent {
  return {
    ...BASE,
    kind: 'outlook',
    key: 'outlook:VPZK50:気象庁本庁:2026-11-26T14:30:00+09:00',
    category: 'seasonal',
    office: '気象庁本庁',
    title: '全般1か月予報',
    areas: [
      '全国',
      '北日本',
      '東日本',
      '西日本',
      '沖縄・奄美',
      '北日本日本海側',
      '北日本太平洋側',
      '東日本日本海側',
      '東日本太平洋側',
      '西日本日本海側',
      '西日本太平洋側',
    ],
    reportDatetime: '2026-11-26T14:30:00+09:00',
    time: '2026-11-26T14:30:00+09:00',
    targetDateTime: '2026-11-28T00:00:00+09:00',
    validUntil: null,
    headline:
      '北日本では期間のはじめに、東・西日本と沖縄・奄美では期間の前半は気温がかなり高くなる見込みです。',
    text: '平均気温は、北日本で平年並または高い確率ともに４０％、東・西日本で高い確率７０％、沖縄・奄美で高い確率６０％です。\n降水量は、東日本太平洋側と西日本で平年並または多い確率ともに４０％です。',
    ...over,
  };
}

// 🔭 早期天候情報（鹿児島地方気象台）。実フィクスチャ
// （2026-11-30 の VPAW51 実電文を変換した形）と同値
function earlyWeather(over: Partial<OutlookEvent> = {}): OutlookEvent {
  return {
    ...BASE,
    kind: 'outlook',
    key: 'outlook:VPAW51:鹿児島地方気象台:2026-11-30T14:30:00+09:00',
    category: 'early-weather',
    office: '鹿児島地方気象台',
    title: '高温に関する早期天候情報（九州南部・奄美地方）',
    areas: ['九州南部・奄美地方'],
    reportDatetime: '2026-11-30T14:30:00+09:00',
    time: '2026-11-30T14:30:00+09:00',
    targetDateTime: '2026-12-06T00:00:00+09:00',
    validUntil: '2026-12-05T14:30:00+09:00',
    headline: '高温に関する早期天候情報（九州南部・奄美地方）',
    text: '５日平均地域気温平年差＋２．６℃以上となる確率が３０％以上です\n九州南部・奄美地方の向こう２週間の気温は、暖かい空気に覆われやすいため、かなり高い日が多い見込みです。',
    ...over,
  };
}

// 🔭 2週間気温予報（概況、気象庁本庁）。実フィクスチャ
// （2026-12-02 の VPZK70 実電文を変換した形）と同値。
// 対象区域を持たない（areas が空）形もこの実電文のとおり
function twoWeek(over: Partial<OutlookEvent> = {}): OutlookEvent {
  return {
    ...BASE,
    kind: 'outlook',
    key: 'outlook:VPZK70:気象庁本庁:2026-12-02T14:30:00+09:00',
    category: 'two-week',
    office: '気象庁本庁',
    title: '２週間気温予報（概況）',
    areas: [],
    reportDatetime: '2026-12-02T14:30:00+09:00',
    time: '2026-12-02T14:30:00+09:00',
    targetDateTime: '2026-12-10T00:00:00+09:00',
    validUntil: null,
    headline: '２週間気温予報（概況）',
    text: '北海道地方の気温は、向こう１週間程度は平年並の日が多く、その後は低い日が多いでしょう。',
    ...over,
  };
}

// 🔭 早期注意情報（室蘭地方気象台）。実フィクスチャ
// （2026-12-03 の VPFD60 実電文を変換した形）と同値
function possibility(over: Partial<OutlookEvent> = {}): OutlookEvent {
  return {
    ...BASE,
    kind: 'outlook',
    key: 'outlook:VPFD60:室蘭地方気象台:2026-12-03T11:00:00+09:00',
    category: 'possibility',
    office: '室蘭地方気象台',
    title: '胆振・日高地方警報級の可能性（明日まで）',
    areas: ['胆振地方', '日高地方'],
    reportDatetime: '2026-12-03T11:00:00+09:00',
    time: '2026-12-03T11:00:00+09:00',
    targetDateTime: '2026-12-03T12:00:00+09:00',
    validUntil: null,
    headline: '胆振・日高地方警報級の可能性（明日まで）',
    text: '胆振地方では、４日までの期間内に［高］及び［中］ はない。今後の情報に留意。\n日高地方では、４日までの期間内に［高］及び［中］ はない。今後の情報に留意。',
    ...over,
  };
}

// ------------------------------------------
// 🔭 系列キー
// ------------------------------------------
test('長期見通しの系列キー: 対象周期が同じ再発表は同一系列、周期が進めば別系列', () => {
  const a = seasonal();
  // 発表日時（キー・発表時刻）が違う同じ周期の再発表は同一系列
  const reissue = seasonal({
    key: 'outlook:VPZK50:気象庁本庁:2026-11-27T14:30:00+09:00',
    reportDatetime: '2026-11-27T14:30:00+09:00',
    time: '2026-11-27T14:30:00+09:00',
  });
  assert.equal(outlookSeriesKey(a), outlookSeriesKey(reissue));
  // 次の周期（対象期間の開始が進んだ）は別系列
  const next = seasonal({targetDateTime: '2026-12-05T00:00:00+09:00'});
  assert.notEqual(outlookSeriesKey(a), outlookSeriesKey(next));
  // 官署・系統・標題が違えば別系列
  assert.notEqual(
    outlookSeriesKey(a),
    outlookSeriesKey(
      seasonal({office: '沖縄気象台', title: '沖縄地方1か月予報'}),
    ),
  );
  assert.notEqual(outlookSeriesKey(a), outlookSeriesKey(twoWeek()));
  // 早期注意情報の並行する対象期間（明日まで / 明後日まで）は
  // 標題で別系列になる
  const d61 = possibility({title: '胆振・日高地方早期注意情報（明後日まで）'});
  assert.notEqual(outlookSeriesKey(possibility()), outlookSeriesKey(d61));
});

test('長期見通しの系列キー: 対象周期のフォールバック（validUntil → 発表日時）', () => {
  const withValid = earlyWeather({targetDateTime: null});
  const sameValid = earlyWeather({
    targetDateTime: null,
    reportDatetime: '2026-12-01T14:30:00+09:00',
  });
  assert.equal(outlookSeriesKey(withValid), outlookSeriesKey(sameValid));
  const noCycle = earlyWeather({targetDateTime: null, validUntil: null});
  const noCycleNext = earlyWeather({
    targetDateTime: null,
    validUntil: null,
    reportDatetime: '2026-12-01T14:30:00+09:00',
  });
  assert.notEqual(outlookSeriesKey(noCycle), outlookSeriesKey(noCycleNext));
});

// ------------------------------------------
// 🔭 トラッカー
// ------------------------------------------
test('長期見通しトラッカー: 系列の初回は通知し、同じ周期の再発表・訂正は抑える', () => {
  const tracker = new EventStateTracker();
  assert.deepEqual(tracker.applyOutlook(seasonal(), false), {
    type: 'notify',
    change: 'publish',
  });
  const reissue = seasonal({
    key: 'outlook:VPZK50:気象庁本庁:2026-11-27T14:30:00+09:00',
    reportDatetime: '2026-11-27T14:30:00+09:00',
    text: '訂正された本文',
  });
  assert.equal(tracker.applyOutlook(reissue, false).type, 'skip');
  // 次の周期は新しい系列として通す
  const next = seasonal({
    key: 'outlook:VPZK50:気象庁本庁:2026-12-03T14:30:00+09:00',
    reportDatetime: '2026-12-03T14:30:00+09:00',
    targetDateTime: '2026-12-05T00:00:00+09:00',
  });
  assert.deepEqual(tracker.applyOutlook(next, false), {
    type: 'notify',
    change: 'publish',
  });
  assert.equal(tracker.activeCounts.outlook, 2);
});

test('長期見通しトラッカー: 再生分は状態だけ構築し、継続中の周期は再通知しない', () => {
  const tracker = new EventStateTracker();
  assert.equal(tracker.applyOutlook(seasonal(), true).type, 'skip');
  assert.equal(tracker.applyOutlook(earlyWeather(), true).type, 'skip');
  // 再生で積んだ系列の続報（実イベント）は初回として扱わない
  const reissue = seasonal({
    key: 'outlook:VPZK50:気象庁本庁:2026-11-27T14:30:00+09:00',
    reportDatetime: '2026-11-27T14:30:00+09:00',
  });
  assert.equal(tracker.applyOutlook(reissue, false).type, 'skip');
  // 再生に無かった新しい周期は通す
  const next = seasonal({
    key: 'outlook:VPZK50:気象庁本庁:2026-12-03T14:30:00+09:00',
    reportDatetime: '2026-12-03T14:30:00+09:00',
    targetDateTime: '2026-12-05T00:00:00+09:00',
  });
  assert.equal(tracker.applyOutlook(next, false).type, 'notify');
});

test('長期見通しトラッカー: 早期注意情報は常に抑え、系列も保持しない', () => {
  const tracker = new EventStateTracker();
  assert.equal(tracker.applyOutlook(possibility(), false).type, 'skip');
  assert.equal(tracker.applyOutlook(possibility(), true).type, 'skip');
  const nextDay = possibility({
    key: 'outlook:VPFD60:室蘭地方気象台:2026-12-04T11:00:00+09:00',
    reportDatetime: '2026-12-04T11:00:00+09:00',
    targetDateTime: '2026-12-04T12:00:00+09:00',
  });
  assert.equal(tracker.applyOutlook(nextDay, false).type, 'skip');
  assert.equal(tracker.activeCounts.outlook, 0);
});

test('長期見通しトラッカー: 系列の独立性（官署・系統が違えば干渉しない）', () => {
  const tracker = new EventStateTracker();
  assert.equal(tracker.applyOutlook(seasonal(), false).type, 'notify');
  assert.equal(tracker.applyOutlook(earlyWeather(), false).type, 'notify');
  assert.equal(tracker.applyOutlook(twoWeek(), false).type, 'notify');
  assert.equal(tracker.activeCounts.outlook, 3);
});

test('長期見通しトラッカー: 保持上限を超えたら古い系列から間引く', () => {
  const tracker = new EventStateTracker();
  const first = seasonal();
  tracker.applyOutlook(first, false);
  // 上限（1000）を超える系列を積む
  for (let i = 0; i < 1000; i++) {
    tracker.applyOutlook(
      twoWeek({
        key: `outlook:VPZK70:気象庁本庁:series-${i}`,
        targetDateTime: `2027-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:00+09:00`,
        title: `２週間気温予報（概況）${i}`,
      }),
      false,
    );
  }
  assert.equal(tracker.activeCounts.outlook, 1000);
  // 最も古い季節予報の系列は間引かれているため、その周期の
  // 再発表は初回として再び通る（上限の作法として許容する）
  assert.equal(tracker.applyOutlook(first, false).type, 'notify');
});

// ------------------------------------------
// 🔭 Embed
// ------------------------------------------
test('長期見通し Embed: 季節予報は見出し（原文）と本文を説明文に出し、対象区域・予報対象時刻を出す', () => {
  const embed = buildOutlookEmbed(seasonal()).toJSON();
  assert.equal(embed.title, '全般1か月予報');
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['分類'], '季節予報');
  assert.equal(fields['発表官署'], '気象庁本庁');
  assert.equal(fields['発表日時'], '2026/11/26 14:30');
  assert.equal(fields['予報対象時刻'], '2026/11/28 00:00');
  assert.equal(fields['有効期限'], undefined);
  assert.ok(fields['対象区域']?.startsWith('全国、北日本、東日本'));
  // 見出しは標題と異なる原文のため、本文の前に付く
  assert.ok(embed.description?.startsWith('北日本では期間のはじめに'));
  assert.ok(
    embed.description?.includes(
      '平均気温は、北日本で平年並または高い確率ともに４０％',
    ),
  );
  assert.equal(embed.footer?.text, '出典: 気象庁｜ATLAS 編集電文');
});

test('長期見通し Embed: 早期天候情報は有効期限を出し、見出し=標題なら本文だけを出す', () => {
  const embed = buildOutlookEmbed(earlyWeather()).toJSON();
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['分類'], '早期天候情報');
  assert.equal(fields['有効期限'], '2026/12/05 14:30');
  assert.equal(fields['対象区域'], '九州南部・奄美地方');
  // 見出しは標題へのフォールバックのため重ねない
  assert.ok(embed.description?.startsWith('５日平均地域気温平年差'));
  assert.ok(!embed.description?.includes('高温に関する早期天候情報'));
});

test('長期見通し Embed: 対象区域が空なら項目を出さず、本文が空なら説明文を付けない', () => {
  const noAreas = buildOutlookEmbed(twoWeek()).toJSON();
  const names = (noAreas.fields ?? []).map(f => f.name);
  assert.ok(!names.includes('対象区域'));
  assert.ok(noAreas.description?.startsWith('北海道地方の気温は'));
  const tableOnly = buildOutlookEmbed(
    twoWeek({text: '', headline: '２週間気温予報（概況）'}),
  ).toJSON();
  assert.equal(tableOnly.description, undefined);
});

test('長期見通し Embed: 長い本文は上限で切り詰め、末尾の…で省略を示す', () => {
  const long = buildOutlookEmbed(
    seasonal({headline: '全般1か月予報', text: 'あ'.repeat(3000)}),
  ).toJSON();
  assert.equal(long.description?.length, 1500);
  assert.ok(long.description?.endsWith('…'));
  const longAreas = buildOutlookEmbed(
    seasonal({areas: Array.from({length: 200}, (_, i) => `区域${i}`)}),
  ).toJSON();
  const areas = (longAreas.fields ?? []).find(f => f.name === '対象区域');
  // 📌 地域羅列は名前の途中で切らず「ほかN件」で示す形
  assert.ok(areas?.value.endsWith('ほか185件'));
  assert.ok((areas?.value.length ?? 0) <= 1024);
});

// ------------------------------------------
// 🔭 Notifier 経由の配送（既定 OFF）
// ------------------------------------------
function makeNotifier(): {
  notifier: Notifier;
  sent: {channelId: string}[];
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-outlook-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  // c1: 未設定（見通し情報は既定 OFF） / c2: 見通し情報を有効化
  store.upsert({guildId: 'g', channelId: 'c1'});
  store.upsert({guildId: 'g', channelId: 'c2', notifyKinds: {outlook: true}});
  const sent: {channelId: string}[] = [];
  const sender: ChannelSender = {
    send: async channelId => {
      sent.push({channelId});
      return 'm1';
    },
    edit: async channelId => {
      sent.push({channelId});
    },
  };
  return {
    notifier: new Notifier(store, sender),
    sent,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('Notifier: 長期見通しは既定 OFF に届かず、有効化したチャンネルにだけ系列の初回が届く', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    const to = (ch: string) => sent.filter(s => s.channelId === ch).length;
    await notifier.handleEvent(seasonal(), {replay: false});
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 1);
    // 同じ周期の再発表は増えない
    await notifier.handleEvent(
      seasonal({
        key: 'outlook:VPZK50:気象庁本庁:2026-11-27T14:30:00+09:00',
        reportDatetime: '2026-11-27T14:30:00+09:00',
        updatedAt: '2026-11-27T06:00:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(to('c2'), 1);
    // 次の周期は届く
    await notifier.handleEvent(
      seasonal({
        key: 'outlook:VPZK50:気象庁本庁:2026-12-03T14:30:00+09:00',
        reportDatetime: '2026-12-03T14:30:00+09:00',
        targetDateTime: '2026-12-05T00:00:00+09:00',
        updatedAt: '2026-12-03T06:00:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(to('c2'), 2);
    // 早期注意情報は有効化したチャンネルにも届かない
    await notifier.handleEvent(possibility(), {replay: false});
    assert.equal(to('c2'), 2);
    // 再生分は届かない
    await notifier.handleEvent(earlyWeather(), {replay: true});
    assert.equal(to('c2'), 2);
  } finally {
    cleanup();
  }
});
