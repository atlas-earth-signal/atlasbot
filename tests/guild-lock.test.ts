// ==========================================
// 🧪 専用インスタンスモード（ギルドロック）のテスト
// ==========================================
// 📌 ATLASBOT_GUILD_ID の読み込み、登録先ギルドの解決、対象外
// ギルドの判定、購読ストアのギルド絞り込みを固定する。専用
// モード未指定（既存2インスタンス）で挙動が変わらないことも
// あわせて固定する。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {loadConfig} from '../src/config/config.js';
import {
  effectiveGuildId,
  isForeignGuild,
  isInteractionAllowed,
} from '../src/domain/guild-lock.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {AtlasEventBase} from '../src/domain/types.js';

const REQUIRED: Record<string, string> = {};
REQUIRED['DISCORD' + '_TOKEN'] = 'test-dummy-1';
REQUIRED['ATLAS' + '_TOKEN'] = 'test-dummy-2';

test('ATLASBOT_GUILD_ID is optional and parsed when set', () => {
  assert.equal(loadConfig({...REQUIRED}).dedicatedGuildId, null);
  const config = loadConfig({
    ...REQUIRED,
    ATLASBOT_GUILD_ID: ' 111111111111111111 ',
  });
  assert.equal(config.dedicatedGuildId, '111111111111111111');
});

test('effectiveGuildId prefers the dedicated guild over the dev guild', () => {
  assert.equal(
    effectiveGuildId({dedicatedGuildId: 'd1', discordGuildId: 'g1'}),
    'd1',
  );
  assert.equal(
    effectiveGuildId({dedicatedGuildId: null, discordGuildId: 'g1'}),
    'g1',
  );
  assert.equal(
    effectiveGuildId({dedicatedGuildId: null, discordGuildId: null}),
    null,
  );
});

test('foreign guild and interaction guards only bite in dedicated mode', () => {
  // 専用モード未指定: どこも対象外にしない
  assert.equal(isForeignGuild(null, 'any'), false);
  assert.equal(isInteractionAllowed(null, 'any'), true);
  assert.equal(isInteractionAllowed(null, null), true);
  // 専用モード: 対象ギルドだけを通す
  assert.equal(isForeignGuild('g1', 'g1'), false);
  assert.equal(isForeignGuild('g1', 'g2'), true);
  assert.equal(isInteractionAllowed('g1', 'g1'), true);
  assert.equal(isInteractionAllowed('g1', 'g2'), false);
  assert.equal(isInteractionAllowed('g1', null), false);
});

function storeWithTwoGuilds(): {store: SubscriptionStore; cleanup: () => void} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-guild-lock-'));
  const store = new SubscriptionStore(
    join(dir, 'subscriptions.json'),
    () => {},
  );
  store.upsert({guildId: 'g1', channelId: 'c1'});
  store.upsert({guildId: 'g2', channelId: 'c2'});
  return {store, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

const QUAKE = {kind: 'quake', maxScale: 50} as unknown as AtlasEventBase;

test('guild scope limits subscription resolution to the dedicated guild', () => {
  const {store, cleanup} = storeWithTwoGuilds();
  try {
    // 未設定: 全ギルドが対象
    assert.deepEqual(
      store.list().map(s => s.channelId),
      ['c1', 'c2'],
    );
    assert.deepEqual(
      store.targetsFor(QUAKE).map(s => s.channelId),
      ['c1', 'c2'],
    );
    // 設定時: 対象ギルドだけに閉じる
    store.setGuildScope('g1');
    assert.deepEqual(
      store.list().map(s => s.channelId),
      ['c1'],
    );
    assert.deepEqual(
      store.targetsFor(QUAKE).map(s => s.channelId),
      ['c1'],
    );
    assert.deepEqual(
      store.targetsForKind('quake').map(s => s.channelId),
      ['c1'],
    );
    // 解除すると全ギルドへ戻る（保存ファイルは書き換えていない）
    store.setGuildScope(null);
    assert.deepEqual(
      store.list().map(s => s.channelId),
      ['c1', 'c2'],
    );
  } finally {
    cleanup();
  }
});
