// ==========================================
// 🧪 配信ゲート（opt-in / dry-run）と素材診断のテスト
// ==========================================
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EmbedBuilder} from 'discord.js';
import {gateChannelSender, gateSendFn} from '../src/discord/delivery.js';
import type {ChannelSender} from '../src/discord/notify.js';
import {assetAvailability, describeAssets} from '../src/platform/assets.js';

function fakeSender(): {sender: ChannelSender; calls: string[]} {
  const calls: string[] = [];
  return {
    calls,
    sender: {
      async send(channelId) {
        calls.push(`send:${channelId}`);
        return 'msg-1';
      },
      async edit(channelId, messageId) {
        calls.push(`edit:${channelId}:${messageId}`);
      },
    },
  };
}

const message = () => ({
  embed: new EmbedBuilder().setTitle('テスト通知'),
  attachment: {name: 'map.png', data: Buffer.from('png')},
});

test('gateChannelSender passes through when delivery is enabled', async () => {
  const {sender, calls} = fakeSender();
  const gated = gateChannelSender(sender, true, () => {});
  assert.equal(await gated.send('c1', message()), 'msg-1');
  await gated.edit('c1', 'm1', message());
  assert.deepEqual(calls, ['send:c1', 'edit:c1:m1']);
});

test('gateChannelSender suppresses sends and edits when disabled', async () => {
  const {sender, calls} = fakeSender();
  const logs: string[] = [];
  const gated = gateChannelSender(sender, false, m => logs.push(m));
  /*
   * ------------------
   * dry-runでも編集追従用の仮IDを返す
   * ------------------
   */
  assert.equal(await gated.send('c1', message()), 'dry-run-1');
  await gated.edit('c1', 'm1', message());
  assert.deepEqual(calls, []);
  assert.equal(logs.length, 2);
  assert.match(logs[0], /dry-run/);
  assert.match(logs[0], /テスト通知/);
  assert.match(logs[0], /map\.png/);
});

test('gateSendFn suppresses the global-profile send when disabled', async () => {
  const calls: string[] = [];
  const logs: string[] = [];
  const send = gateSendFn(
    async (channelId: string) => {
      calls.push(channelId);
    },
    false,
    m => logs.push(m),
    channelId => `channel=${channelId}`,
  );
  await send('c9');
  assert.deepEqual(calls, []);
  assert.match(logs[0], /dry-run/);
});

test('asset availability reports booleans and a one-line summary', () => {
  const a = assetAvailability();
  for (const v of Object.values(a)) assert.equal(typeof v, 'boolean');
  assert.match(describeAssets(), /^assets: fonts=(ok|missing)/);
});
