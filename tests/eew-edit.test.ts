// ==========================================
// 🧪 EEW の編集方式のテスト
// ==========================================
// ✏️ EEW は報のたびに新規投稿せず、第1報のメッセージを編集して
// 差し替える。送信境界のフェイクで「投稿→編集→最終報後も記録を
// 残して遅れた重複最終報を抑える」流れと、編集失敗時の
// フォールバックを固定する。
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
import {SubscriptionStore} from '../src/domain/store.js';
import type {EewEvent, TornadoEvent} from '../src/domain/types.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-11-29T00:00:00.000Z',
  updatedAt: '2026-11-29T00:00:00.000Z',
};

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
  advance: (ms: number) => void;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-eew-edit-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1'});
  const sender = new FakeSender();
  let nowMs = Date.parse('2026-11-29T00:00:00.000Z');
  const notifier = new Notifier(
    store,
    sender,
    undefined,
    undefined,
    () => nowMs,
  );
  return {
    notifier,
    sender,
    advance: (ms: number) => {
      nowMs += ms;
    },
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

// 📌 報番号ぶんだけ updatedAt を進めた EEW（重複排除を通過させる）
function report(serial: number, over: Partial<EewEvent> = {}): EewEvent {
  const sec = String(serial).padStart(2, '0');
  return {
    ...BASE,
    kind: 'eew',
    key: 'eew-1',
    baseKey: 'eew-1',
    time: `2026/11/29 00:00:${sec}`,
    originTime: '2026/11/29 00:00:00',
    cancel: false,
    isWarn: false,
    isFinal: false,
    serial,
    eventId: '20261129000000',
    isAssumption: false,
    hypocenter: '群馬県南部',
    estScale: 40,
    estMagnitude: 4.5,
    prefs: ['群馬県'],
    lat: 36.3,
    lon: 139.0,
    depthKm: 40,
    areaArrivals: [],
    areaScales: [],
    updatedAt: `2026-11-29T00:00:${sec}.000Z`,
    ...over,
  } as EewEvent;
}

test('EEW: 第1報は投稿、第2報は同じメッセージを編集、最終報後も記録を残す', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(report(1), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 0);

    await notifier.handleEvent(report(2), {replay: false});
    assert.equal(sender.sends.length, 1, '第2報で新規投稿しない');
    assert.equal(sender.edits.length, 1);
    assert.equal(sender.edits[0].messageId, sender.sends[0].messageId);
    // ✏️ 編集後の Embed が第2報の内容になっている
    assert.match(sender.edits[0].message.embed.toJSON().title ?? '', /第2報/);

    await notifier.handleEvent(report(3, {isFinal: true}), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 2);
    assert.match(sender.edits[1].message.embed.toJSON().title ?? '', /最終報/);

    // 📌 最終報後も記録は残るため、報番号が進んだ報は同じ
    // メッセージの編集になる（新規投稿にしない）
    await notifier.handleEvent(report(4), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 3);
    assert.equal(sender.edits[2].messageId, sender.sends[0].messageId);
  } finally {
    cleanup();
  }
});

test('EEW: 取消報も同じメッセージを編集し、記録を残す', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(report(1), {replay: false});
    assert.equal(sender.sends.length, 1);

    await notifier.handleEvent(report(2, {cancel: true, serial: null}), {
      replay: false,
    });
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 1);
    assert.equal(sender.edits[0].messageId, sender.sends[0].messageId);

    await notifier.handleEvent(report(3), {replay: false});
    assert.equal(sender.sends.length, 1, '取消後も新規投稿にしない');
    assert.equal(sender.edits.length, 2);
  } finally {
    cleanup();
  }
});

test('EEW: 編集に失敗したら新規投稿にフォールバックし、記録は新しい ID に移る', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(report(1), {replay: false});
    assert.equal(sender.sends.length, 1);
    const firstId = sender.sends[0].messageId;

    sender.failEdit = true;
    await notifier.handleEvent(report(2), {replay: false});
    assert.equal(sender.edits.length, 0, '失敗した編集は記録されない');
    assert.equal(sender.sends.length, 2, '編集失敗時は新規投稿で報を届ける');
    const secondId = sender.sends[1].messageId;
    assert.notEqual(secondId, firstId);

    sender.failEdit = false;
    await notifier.handleEvent(report(3), {replay: false});
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 1);
    assert.equal(
      sender.edits[0].messageId,
      secondId,
      '第3報はフォールバック先の新しいメッセージを編集する',
    );
  } finally {
    cleanup();
  }
});

test('EEW: 再生分は投稿も編集もせず、実配信の第1報が新規投稿になる', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(report(1), {replay: true});
    assert.equal(sender.sends.length, 0);
    assert.equal(sender.edits.length, 0);

    await notifier.handleEvent(report(2), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('EEW: 記録が3時間を超えたら間引かれ、次の報は新規投稿になる', async () => {
  const {notifier, sender, advance, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(report(1), {replay: false});
    assert.equal(sender.sends.length, 1);

    advance(3 * 60 * 60 * 1000 + 1);
    await notifier.handleEvent(report(2), {replay: false});
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('EEW 以外の種別は常に新規投稿する', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    const tornado = (key: string, updatedAt: string): TornadoEvent =>
      ({
        ...BASE,
        kind: 'tornado',
        key,
        office: '前橋地方気象台',
        areas: ['群馬県'],
        reportDatetime: '2026-11-29T00:00:00+09:00',
        time: '2026/11/29 00:00:00',
        validUntil: '2026/11/29 01:00:00',
        headline: '竜巻注意情報',
        text: '注意してください',
        witnessed: false,
        updatedAt,
      }) as TornadoEvent;
    await notifier.handleEvent(tornado('t-1', '2026-11-29T00:00:00.000Z'), {
      replay: false,
    });
    await notifier.handleEvent(tornado('t-2', '2026-11-29T00:01:00.000Z'), {
      replay: false,
    });
    assert.equal(sender.sends.length, 2);
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('EEW: 別経路から遅れて届く同内容の最終報は新規投稿しない（2026-12-14再現）', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    // 📌 dmdss系列: 第1報を投稿し、最終報（第8報）で編集する
    await notifier.handleEvent(
      report(1, {id: 'incident-1', key: 'dmdss:dmdss-eew-20261129000000'}),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    await notifier.handleEvent(
      report(8, {
        id: 'incident-1',
        key: 'dmdss:dmdss-eew-20261129000000',
        isFinal: true,
        updatedAt: '2026-11-29T00:01:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 1);

    // 📌 wolfx-httpのポーリングで遅れて届く同じ最終報。id/keyが
    // 違ってもEventIDと報番号が同じなので、投稿も編集もしない
    await notifier.handleEvent(
      report(8, {
        id: 'incident-other',
        key: 'wolfx-http:20261129000000',
        isFinal: true,
        updatedAt: '2026-11-29T00:02:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1, '最終報を二重投稿しない');
    assert.equal(sender.edits.length, 1, '同内容で編集もしない');

    // 📌 古い報が遅れて届いても表示を逆行させない
    await notifier.handleEvent(
      report(5, {
        id: 'incident-other',
        key: 'wolfx-ws:20261129000000',
        updatedAt: '2026-11-29T00:03:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 1);
  } finally {
    cleanup();
  }
});

test('EEW: 同一報番号の別経路重複は編集で揺らさない', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(report(3), {replay: false});
    assert.equal(sender.sends.length, 1);
    // 📌 同じ第3報が別経路から届いても編集しない（先着を正とする）
    await notifier.handleEvent(
      report(3, {
        id: 'other-id',
        key: 'wolfx-ws:20261129000000',
        updatedAt: '2026-11-29T00:00:30.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 0);
    // 📌 同じ報番号でも最終化は新情報として編集を通す
    await notifier.handleEvent(
      report(3, {
        id: 'other-id',
        key: 'wolfx-ws:20261129000000',
        isFinal: true,
        updatedAt: '2026-11-29T00:00:40.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 1);
  } finally {
    cleanup();
  }
});
