// ==========================================
// 🧪 地震の詳細報による差し替えと詳細適用後の抑制のテスト
// ==========================================
// ✏️ 震度速報の段階で投稿したメッセージは、詳細報（震源・震度情報）
// が届いたら新規投稿ではなく編集で差し替える。最大震度が上がった
// 場合は新規投稿し、記録は最新の投稿へ移る。詳細が適用
// 済みの系列では、最大震度が上がらない後続更新は段階を問わず投稿も
// 編集もしない。古さガード（発生から60分以上の初回
// 検知は通知しない）はそのまま効く。
// 時計は固定する（NOW = 2026-11-29 21:52 JST）。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  Notifier,
  quakeSeriesKey,
  type ChannelSender,
  type OutgoingMessage,
} from '../src/discord/notify.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {QuakeEvent} from '../src/domain/types.js';

const NOW = Date.parse('2026-11-29T12:52:00.000Z'); // 🕐 2026-11-29 21:52 JST

// 📬 送信・編集を記録するフェイク。メッセージ ID は採番して返す
class FakeSender implements ChannelSender {
  readonly sends: {
    channelId: string;
    messageId: string;
    message: OutgoingMessage;
  }[] = [];
  readonly edits: {
    channelId: string;
    messageId: string;
    message: OutgoingMessage;
  }[] = [];
  failEdit = false;
  private seq = 0;

  async send(
    channelId: string,
    message: OutgoingMessage,
  ): Promise<string | null> {
    const messageId = `m${++this.seq}`;
    this.sends.push({channelId, messageId, message});
    return messageId;
  }

  async edit(
    channelId: string,
    messageId: string,
    message: OutgoingMessage,
  ): Promise<void> {
    if (this.failEdit) throw new Error('Unknown Message');
    this.edits.push({channelId, messageId, message});
  }
}

function makeNotifier(): {
  notifier: Notifier;
  sender: FakeSender;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-quake-edit-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1'});
  const sender = new FakeSender();
  const notifier = new Notifier(store, sender, undefined, undefined, () => NOW);
  return {
    notifier,
    sender,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

// 📌 2026-11-29 21:50 天草灘の震度速報段階の形
function promptQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    kind: 'quake',
    key: '551:2026/11/29 21:50:00|不明',
    source: 'test',
    sources: ['test'],
    receivedAt: '2026-11-29T12:50:30.000Z',
    updatedAt: '2026-11-29T12:50:30.000Z',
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

// 📌 同じイベントの詳細報（キーは座標形式）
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
    updatedAt: '2026-11-29T12:53:00.000Z',
    ...over,
  });
}

test('quakeSeriesKey: 接尾辞の変化（震源名→座標）を吸収し、「|」が無いキーはそのまま', () => {
  assert.equal(quakeSeriesKey(promptQuake()), '551:2026/11/29 21:50:00');
  assert.equal(quakeSeriesKey(detailQuake()), '551:2026/11/29 21:50:00');
  assert.equal(quakeSeriesKey(promptQuake({key: 'plain-key'})), 'plain-key');
});

test('震度速報→詳細報（同震度）: 新規投稿せず、同じメッセージを編集して差し替える', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.sends[0].message.embed.toJSON().title, '震度速報');

    await notifier.handleEvent(detailQuake(), {replay: false});
    assert.equal(sender.sends.length, 1, '詳細報で新規投稿しない');
    assert.equal(sender.edits.length, 1);
    assert.equal(sender.edits[0].messageId, sender.sends[0].messageId);
    // ✏️ 編集後の Embed が詳細報の内容になっている
    assert.equal(
      sender.edits[0].message.embed.toJSON().title,
      '震源・震度情報 天草灘',
    );
  } finally {
    cleanup();
  }
});

test('震度速報→詳細報: キーが変わらなくても（同一キー）同じく編集する', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    await notifier.handleEvent(
      detailQuake({key: '551:2026/11/29 21:50:00|不明'}),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 1);
    assert.equal(sender.edits[0].messageId, sender.sends[0].messageId);
  } finally {
    cleanup();
  }
});

test('詳細報の編集後は「詳細適用済み」として記録を残し、以後の同程度更新は段階を問わず抑える', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    await notifier.handleEvent(detailQuake(), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 1);

    // 📌 詳細段階の同程度更新は、投稿も編集もしない
    await notifier.handleEvent(
      detailQuake({updatedAt: '2026-11-29T12:55:00.000Z'}),
      {replay: false},
    );
    assert.equal(
      sender.sends.length,
      1,
      '詳細適用後の同程度更新は新規投稿しない',
    );
    assert.equal(
      sender.edits.length,
      1,
      '詳細適用後の同程度更新は再編集もしない',
    );

    // 📌 速報段階の同程度更新も同様に抑える（段階を問わない）
    await notifier.handleEvent(
      promptQuake({updatedAt: '2026-11-29T12:56:00.000Z'}),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 1);
  } finally {
    cleanup();
  }
});

test('詳細適用後に最大震度が上がったら新規投稿し、その後の同程度更新は再び抑える', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    await notifier.handleEvent(detailQuake(), {replay: false});
    assert.equal(sender.edits.length, 1);

    // 📌 上昇は新規投稿し、その投稿が新しい基準になる
    await notifier.handleEvent(
      detailQuake({maxScale: 40, updatedAt: '2026-11-29T12:54:00.000Z'}),
      {
        replay: false,
      },
    );
    assert.equal(sender.sends.length, 2, '詳細適用後の震度上昇は新規投稿する');
    assert.equal(sender.edits.length, 1);

    // 📌 上がった震度での同程度更新は再び抑える
    await notifier.handleEvent(
      detailQuake({maxScale: 40, updatedAt: '2026-11-29T12:55:00.000Z'}),
      {
        replay: false,
      },
    );
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 1);
  } finally {
    cleanup();
  }
});

test('初見が詳細報の地震は投稿し、その後の同程度更新は抑える', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    // 📌 震度速報を経ずに詳細報から始まった系列でも、投稿自体が
    // 詳細の配信になるため適用済みとして記録する
    await notifier.handleEvent(detailQuake(), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 0);

    await notifier.handleEvent(
      detailQuake({updatedAt: '2026-11-29T12:55:00.000Z'}),
      {replay: false},
    );
    assert.equal(
      sender.sends.length,
      1,
      '詳細で始まった系列の同程度更新も抑える',
    );
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('詳細が届く前の速報段階の更新は、新規投稿する', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    // 📌 抑制が効くのは詳細適用後だけ。同程度でも速報段階の続報は
    // 投稿する（仕様）
    await notifier.handleEvent(
      promptQuake({updatedAt: '2026-11-29T12:51:00.000Z'}),
      {replay: false},
    );
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('詳細適用後に速報段階で震度が上がったら新規投稿し、記録は未適用に戻って後続の詳細報で差し替える', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    await notifier.handleEvent(detailQuake(), {replay: false});
    assert.equal(sender.edits.length, 1);
    const firstId = sender.sends[0].messageId;

    // 📌 詳細適用済みの系列へ、詳細を含まない速報段階の上昇が届いた
    // 場合は新規投稿し、その投稿は詳細未適用として記録し直す
    await notifier.handleEvent(
      promptQuake({maxScale: 40, updatedAt: '2026-11-29T12:54:00.000Z'}),
      {
        replay: false,
      },
    );
    assert.equal(sender.sends.length, 2);
    const secondId = sender.sends[1].messageId;
    assert.notEqual(secondId, firstId);

    // 📌 上がった震度の詳細報は、最新の投稿（速報の上昇分）を編集する
    await notifier.handleEvent(
      detailQuake({maxScale: 40, updatedAt: '2026-11-29T12:55:00.000Z'}),
      {
        replay: false,
      },
    );
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 2);
    assert.equal(sender.edits[1].messageId, secondId);

    // 📌 再び詳細が適用されたため、同程度更新は抑える
    await notifier.handleEvent(
      detailQuake({maxScale: 40, updatedAt: '2026-11-29T12:56:00.000Z'}),
      {
        replay: false,
      },
    );
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 2);
  } finally {
    cleanup();
  }
});

test('最大震度が上がったら、詳細報でも新規投稿する', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    await notifier.handleEvent(detailQuake({maxScale: 40}), {replay: false});
    assert.equal(sender.sends.length, 2, '震度上昇は新規投稿で目立たせる');
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('震度上昇の新規投稿へ記録が移り、詳細報は最新の投稿を編集する', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    const firstId = sender.sends[0].messageId;

    // 📌 震度速報の段階のまま震度が上がった → 新規投稿し、記録は移る
    await notifier.handleEvent(
      promptQuake({maxScale: 40, updatedAt: '2026-11-29T12:51:30.000Z'}),
      {replay: false},
    );
    assert.equal(sender.sends.length, 2);
    const secondId = sender.sends[1].messageId;
    assert.notEqual(secondId, firstId);

    // 📌 詳細報（上がった震度のまま）は最新の投稿を編集する
    await notifier.handleEvent(detailQuake({maxScale: 40}), {replay: false});
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 1);
    assert.equal(sender.edits[0].messageId, secondId);
  } finally {
    cleanup();
  }
});

test('編集に失敗したら新規投稿にフォールバックする', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    assert.equal(sender.sends.length, 1);

    sender.failEdit = true;
    await notifier.handleEvent(detailQuake(), {replay: false});
    assert.equal(sender.edits.length, 0, '失敗した編集は記録されない');
    assert.equal(
      sender.sends.length,
      2,
      '編集失敗時は新規投稿で詳細報を届ける',
    );
  } finally {
    cleanup();
  }
});

test('編集失敗でフォールバック投稿した詳細報も「詳細適用済み」になり、以後の同程度更新は抑える', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    sender.failEdit = true;
    await notifier.handleEvent(detailQuake(), {replay: false});
    assert.equal(
      sender.sends.length,
      2,
      'フォールバックで詳細報を新規投稿する',
    );

    // 📌 フォールバックの投稿自体が詳細の配信なので、系列は適用済みに
    // なる。編集が使えるようになっても同程度更新は届けない
    sender.failEdit = false;
    await notifier.handleEvent(
      detailQuake({updatedAt: '2026-11-29T12:55:00.000Z'}),
      {replay: false},
    );
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('古い地震の初回検知は、震度速報の段階でも投稿も編集もしない（古さガード）', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    const stale = promptQuake({
      key: '551:2026/11/26 21:50:00|不明',
      time: '2026/11/26 21:50:00',
      announcedTime: '2026/11/26 21:51:00',
    });
    await notifier.handleEvent(stale, {replay: false});
    assert.equal(sender.sends.length, 0);
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('再生分は投稿も編集もせず、実配信の詳細報が新規投稿になる', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: true});
    assert.equal(sender.sends.length, 0);
    assert.equal(sender.edits.length, 0);

    await notifier.handleEvent(detailQuake(), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('国外地震の同程度の更新は二重投稿しない（2026-12-02 台湾 M4.5 の CWA+EMSC 統合更新）', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    // 📌 先に CWA 版が届いて投稿され、その直後にハブが EMSC を
    // 統合した同じ系列が再配信される（震度は同じ 4）
    // 📌 座標とマグニチュードは実イベント（台湾東部海域 M4.5）に
    // 合わせる。フィクスチャは詳細報の既定形（天草灘の座標・
    // M3.8）のまま foreign だけを付け替えており、国外地震の投稿
    // ゲート（地域は座標で分類する）では台湾として扱えなかった
    const cwaOnly = detailQuake({
      foreign: true,
      issueType: 'Foreign',
      originTime: '2026/12/02 13:32:19',
      hypocenter: '宜蘭縣政府南南東方 38.8 公里（位於臺灣東部海域）',
      magnitude: 4.5,
      lat: 23.9,
      lon: 122.0,
      source: 'cwa',
      sources: ['cwa'],
      updatedAt: '2026-12-02T04:41:30.000Z',
    });
    const merged = detailQuake({
      foreign: true,
      issueType: 'Foreign',
      originTime: '2026/12/02 13:32:19',
      hypocenter: 'TAIWAN',
      magnitude: 4.5,
      lat: 23.9,
      lon: 122.0,
      source: 'emsc',
      sources: ['cwa', 'emsc'],
      updatedAt: '2026-12-02T04:41:59.000Z',
    });
    await notifier.handleEvent(cwaOnly, {replay: false});
    await notifier.handleEvent(merged, {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('国外地震でも最大震度が上がれば新規投稿する', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    // 📌 座標とマグニチュードは投稿ゲートを通る実形（インドネシア
    // M7.2）に合わせる。本テストの主題は系列の振る舞い（震度上昇で
    // 新規投稿）であり、ゲート自体の境界は foreign-quake-gate.test.ts
    // が固定する
    const foreign = (maxScale: number, updatedAt: string): QuakeEvent =>
      detailQuake({
        foreign: true,
        issueType: 'Foreign',
        originTime: '2026/11/29 21:48:00',
        hypocenter: 'インドネシア付近',
        magnitude: 7.2,
        lat: -2.5,
        lon: 118.5,
        maxScale,
        updatedAt,
      });
    await notifier.handleEvent(foreign(30, '2026-11-29T12:53:00.000Z'), {
      replay: false,
    });
    await notifier.handleEvent(foreign(40, '2026-11-29T12:56:00.000Z'), {
      replay: false,
    });
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

/**
 * ------------------
 * 最大震度不明の先行報へ詳細報が来たら編集で差し替える。
 * ------------------
 */
test('震度不明の先行報→詳細報: 新規投稿せず編集する', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(
      detailQuake({
        id: 'series-1',
        maxScale: -1,
        issueType: undefined,
        tsunamiKind: 'Unknown',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    await notifier.handleEvent(
      detailQuake({
        id: 'series-1',
        maxScale: 30,
        updatedAt: '2026-11-29T12:54:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1, '詳細報で新規投稿しない');
    assert.equal(sender.edits.length, 1);
  } finally {
    cleanup();
  }
});

test('震度速報→震源情報→詳細報: 段階ごとに投稿せず1件を編集追従する', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(promptQuake(), {replay: false});
    assert.equal(sender.sends.length, 1);

    // 📌 震源情報（Destination）は震度速報の続報。最大震度を持たない
    // 形（-1）でも新規投稿にせず、同じメッセージを編集する
    await notifier.handleEvent(
      detailQuake({
        issueType: 'Destination',
        maxScale: -1,
        prefScales: [],
        points: [],
        updatedAt: '2026-11-29T12:52:30.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1, '震源情報で新規投稿しない');
    assert.equal(sender.edits.length, 1);
    assert.equal(sender.edits[0].messageId, sender.sends[0].messageId);

    // 📌 詳細報も同じメッセージを編集し、以後は詳細適用済みとして抑える
    await notifier.handleEvent(detailQuake(), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 2);
    await notifier.handleEvent(
      detailQuake({updatedAt: '2026-11-29T12:54:00.000Z'}),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 2);
  } finally {
    cleanup();
  }
});
