// ==========================================
// 🧪 英語プロファイル スラッシュコマンド定義のテスト
// ==========================================
import assert from 'node:assert/strict';
import {PermissionFlagsBits} from 'discord.js';
import {test} from 'node:test';
import {
  buildCommandsJson,
  canManageChannels,
} from '../src/discord/global/commands.js';

// 📌 Startup registration (src/index-global.ts via deploy) PUTs
// exactly this JSON; pin the count and names so a dropped or
// renamed command is caught before deploy.
test('command JSON yields the 7 global commands', () => {
  const json = buildCommandsJson() as {name: string}[];
  assert.equal(json.length, 7);
  assert.deepEqual(
    json.map(c => c.name),
    [
      'subscribe',
      'unsubscribe',
      'subscriptions',
      'latest',
      'status',
      'test',
      'help',
    ],
  );
});

// 🏷️ 提供名は ATLAS Global。コマンド説明文でも
// 提供名を名乗ることを固定する
test('command descriptions use the ATLAS Global brand', () => {
  const json = buildCommandsJson() as {name: string; description: string}[];
  const byName = new Map(json.map(c => [c.name, c.description]));
  assert.equal(
    byName.get('latest'),
    'Show the most recent worldwide earthquakes seen by ATLAS Global',
  );
  assert.equal(byName.get('help'), 'Show how to use ATLAS Global');
});

// 🔐 Definition side of the double gate (B-4): subscribe,
// unsubscribe and test carry Manage Channels (16); the read-only
// commands carry no default member permission restriction.
test('state-changing commands carry the Manage Channels default permission (B-4)', () => {
  const json = buildCommandsJson() as {
    name: string;
    default_member_permissions?: string | null;
  }[];
  const byName = new Map(
    json.map(c => [c.name, c.default_member_permissions ?? null]),
  );
  const manage = String(PermissionFlagsBits.ManageChannels);
  assert.equal(byName.get('subscribe'), manage);
  assert.equal(byName.get('unsubscribe'), manage);
  assert.equal(byName.get('test'), manage);
  assert.equal(byName.get('subscriptions'), null);
  assert.equal(byName.get('latest'), null);
  assert.equal(byName.get('status'), null);
  assert.equal(byName.get('help'), null);
});

// 🔐 Runtime side of the double gate (B-4).
test("canManageChannels reflects the member's permissions", () => {
  const withManage = {
    has: (p: bigint) => p === PermissionFlagsBits.ManageChannels,
  };
  const withoutManage = {has: (_p: bigint) => false};
  assert.equal(canManageChannels(withManage), true);
  assert.equal(canManageChannels(withoutManage), false);
  assert.equal(canManageChannels(null), false);
  assert.equal(canManageChannels(undefined), false);
});
