/* ==============================
   ATLAS速報カード取得テスト
   ============================== */
import {describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {AtlasCardImageProvider} from '../src/render/atlas-card.js';
import type {MapProvider} from '../src/domain/ports.js';
import type {NotifiableEvent} from '../src/domain/types.js';

/*
 * ------------------
 * 署名・IHDR・IENDを持つ最小の完全なPNG
 * ------------------
 */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0x00, 0x00, 0x00, 0x0d]),
  Buffer.from('IHDR', 'ascii'),
  Buffer.alloc(13),
  Buffer.alloc(4),
  Buffer.from([
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]),
]);
const fallback: MapProvider = {
  async generate() {
    return {name: 'fallback.png', data: PNG};
  },
};
const event = {
  kind: 'quake',
  id: 'series-1',
  key: 'p2p:q1',
  source: 'p2p',
  sources: ['p2p'],
  receivedAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
} as unknown as NotifiableEvent;

describe('AtlasCardImageProvider', () => {
  test('カードPNGを取得して添付にする', async () => {
    let seenUrl = '';
    let seenAuth = '';
    const provider = new AtlasCardImageProvider({
      baseUrl: 'http://atlas.example/',
      token: 'test-token',
      fallback,
      fetchFn: (async (url: string, init: RequestInit) => {
        seenUrl = url;
        seenAuth = String(
          (init.headers as Record<string, string>).Authorization,
        );
        return new Response(PNG, {status: 200});
      }) as typeof fetch,
    });
    const attachment = await provider.generate(event);
    assert.equal(seenUrl, 'http://atlas.example/v1/events/series-1/image.png');
    assert.equal(seenAuth, 'Bearer test-token');
    assert.equal(attachment?.name, 'atlas-quake.png');
    assert.deepEqual(attachment?.data, PNG);
  });

  test('501や通信失敗では自前地図へフォールバックする', async () => {
    for (const fetchFn of [
      async () => new Response('{}', {status: 501}),
      async () => {
        throw new Error('down');
      },
      async () => new Response('not png', {status: 200}),
    ]) {
      const provider = new AtlasCardImageProvider({
        baseUrl: 'http://atlas.example',
        token: 'test-token',
        fallback,
        fetchFn: fetchFn as typeof fetch,
      });
      const attachment = await provider.generate(event);
      assert.equal(attachment?.name, 'fallback.png');
    }
  });

  test('idが無ければ取得せずフォールバックする', async () => {
    let called = false;
    const provider = new AtlasCardImageProvider({
      baseUrl: 'http://atlas.example',
      token: 'test-token',
      fallback,
      fetchFn: (async () => {
        called = true;
        return new Response(PNG, {status: 200});
      }) as typeof fetch,
    });
    const attachment = await provider.generate({...event, id: undefined});
    assert.equal(called, false);
    assert.equal(attachment?.name, 'fallback.png');
  });
});
