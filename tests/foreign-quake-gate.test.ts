// ==========================================
// 🧪 国外地震の投稿ゲートのテスト
// ==========================================
// 📌 日本語プロファイルの投稿だけを絞るゲートの境界を固定する:
// 千島・カムチャツカと台湾は全件投稿、それ以外の国外地域は
// M7.0 以上か津波の可能性が示されている場合だけ投稿する。
// フィクスチャは 2026-12-03 20:32 の BMKG インドネシア M5.5
// （深さ約10km、Potensi「津波の可能性なし」）の実イベント形。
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
  DEFAULT_FOREIGN_QUAKE_POLICY,
  DEFAULT_INFO_POLICY,
  DEFAULT_RIVER_DAM_POLICY,
  foreignQuakePolicyFromEnv,
  foreignQuakeShouldNotify,
} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {QuakeEvent} from '../src/domain/types.js';

// 🌏 2026-12-03 20:32 (JST) のインドネシアの地震（BMKG 由来、
// 実イベントと同形）。M5.5・深さ10km・Potensi は
// "Tidak berpotensi tsunami"（津波の可能性なし）→ tsunamiKind
// は "None" に正規化されて届く
function bmkgIndonesia(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    source: 'bmkg',
    sources: ['bmkg'],
    receivedAt: '2026-12-03T11:32:30.000Z',
    updatedAt: '2026-12-03T11:32:30.000Z',
    kind: 'quake',
    key: '551:2026/12/03 20:32:00|@-5.2,119.8',
    telegramId: 'bmkg:2026-12-03T11:32:00+00:00',
    time: '2026/12/03 20:32:00',
    announcedTime: '2026/12/03 20:32:00',
    originTime: '2026/12/03 20:32:00',
    hypocenter: 'Sulawesi',
    magnitude: 5.5,
    depthKm: 10,
    maxScale: -1,
    tsunamiKind: 'None',
    tsunamiText: 'Tidak berpotensi tsunami',
    foreign: true,
    issueType: 'Foreign',
    issueCorrect: '',
    lat: -5.2,
    lon: 119.8,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
    ...over,
  } as QuakeEvent;
}

// ------------------------------------------
// 📌 判定（foreignQuakeShouldNotify）の境界
// ------------------------------------------
test('foreign gate: 遠方 M5.9・津波なしは抑制する', () => {
  assert.equal(
    foreignQuakeShouldNotify(bmkgIndonesia({magnitude: 5.9})),
    false,
  );
  // 📌 今回の実イベント（M5.5・可能性なし）も抑制側
  assert.equal(foreignQuakeShouldNotify(bmkgIndonesia()), false);
  // 📌 津波が不明（Unknown）でも規模が足りなければ抑制する
  assert.equal(
    foreignQuakeShouldNotify(
      bmkgIndonesia({tsunamiKind: 'Unknown', tsunamiText: null}),
    ),
    false,
  );
  // 📌 マグニチュード不明・津波なしも抑制する
  assert.equal(
    foreignQuakeShouldNotify(bmkgIndonesia({magnitude: null})),
    false,
  );
});

test('foreign gate: 遠方 M5.5 でも津波の可能性が示されていれば投稿する', () => {
  assert.equal(
    foreignQuakeShouldNotify(
      bmkgIndonesia({
        tsunamiKind: 'Warning',
        tsunamiText: 'Berpotensi tsunami',
      }),
    ),
    true,
  );
});

test('foreign gate: 遠方 M7.0 は投稿する（境界ちょうどを含む）', () => {
  assert.equal(foreignQuakeShouldNotify(bmkgIndonesia({magnitude: 7.0})), true);
  assert.equal(
    foreignQuakeShouldNotify(bmkgIndonesia({magnitude: 6.9})),
    false,
  );
  assert.equal(
    foreignQuakeShouldNotify(bmkgIndonesia({magnitude: 6.0})),
    false,
  );
  // 📌 マグニチュード不明でも津波の可能性があれば投稿する
  assert.equal(
    foreignQuakeShouldNotify(
      bmkgIndonesia({magnitude: null, tsunamiKind: 'Warning'}),
    ),
    true,
  );
});

test('foreign gate: 台湾と千島・カムチャツカは全件投稿する', () => {
  // 📌 台湾 M4.5（宜蘭沖の形）
  assert.equal(
    foreignQuakeShouldNotify(
      bmkgIndonesia({
        lat: 24.7,
        lon: 121.8,
        magnitude: 4.5,
        tsunamiKind: 'Unknown',
        tsunamiText: null,
      }),
    ),
    true,
  );
  // 📌 千島 M5.0
  assert.equal(
    foreignQuakeShouldNotify(
      bmkgIndonesia({
        lat: 50.8,
        lon: 156.6,
        magnitude: 5.0,
        tsunamiKind: 'Unknown',
        tsunamiText: null,
      }),
    ),
    true,
  );
});

test('foreign gate: 国内地震は常に対象外（投稿する）', () => {
  assert.equal(
    foreignQuakeShouldNotify(bmkgIndonesia({foreign: false, magnitude: 3.0})),
    true,
  );
});

test('foreignQuakePolicyFromEnv: 上書きと不正値の既定フォールバック', () => {
  assert.equal(
    foreignQuakePolicyFromEnv({FOREIGN_QUAKE_MIN_MAGNITUDE: '6.5'})
      .minMagnitude,
    6.5,
  );
  assert.equal(
    foreignQuakePolicyFromEnv({FOREIGN_QUAKE_MIN_MAGNITUDE: 'abc'})
      .minMagnitude,
    DEFAULT_FOREIGN_QUAKE_POLICY.minMagnitude,
  );
  assert.equal(
    foreignQuakePolicyFromEnv({FOREIGN_QUAKE_MIN_MAGNITUDE: '-1'}).minMagnitude,
    DEFAULT_FOREIGN_QUAKE_POLICY.minMagnitude,
  );
  // 📌 上書きした下限が判定へ効く
  assert.equal(
    foreignQuakeShouldNotify(bmkgIndonesia({magnitude: 6.2}), {
      minMagnitude: 6.5,
    }),
    false,
  );
});

// ------------------------------------------
// 📬 Notifier 経由: 抑制とシリーズ追跡
// ------------------------------------------
test('Notifier: 抑制した国外地震はシリーズを始めず、条件を満たす更新が新規投稿になる', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-foreign-gate-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    const sent: string[] = [];
    const edited: string[] = [];
    const sender: ChannelSender = {
      send: async (_channelId: string, _message: OutgoingMessage) => {
        sent.push('posted');
        return 'm1';
      },
      edit: async (_channelId: string, messageId: string) => {
        edited.push(messageId);
      },
    };
    // 📌 発生から数分の実時刻（古さガードに掛からない範囲）
    const nowMs = Date.parse('2026-12-03T11:35:00.000Z');
    const notifier = new Notifier(
      store,
      sender,
      undefined,
      undefined,
      () => nowMs,
      DEFAULT_RIVER_DAM_POLICY,
      DEFAULT_INFO_POLICY,
      DEFAULT_FOREIGN_QUAKE_POLICY,
    );

    // 📌 実イベント（M5.5・津波なし）は投稿されない
    await notifier.handleEvent(bmkgIndonesia(), {replay: false});
    assert.equal(sent.length, 0);

    // 📌 同じ系列の更新が M7.1 へ改訂されたら投稿される。このとき
    // 抑制された初報がシリーズ記録を作っていないため、編集では
    // なく新規投稿になる
    await notifier.handleEvent(
      bmkgIndonesia({magnitude: 7.1, updatedAt: '2026-12-03T11:36:00.000Z'}),
      {replay: false},
    );
    assert.equal(sent.length, 1);
    assert.equal(edited.length, 0);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
