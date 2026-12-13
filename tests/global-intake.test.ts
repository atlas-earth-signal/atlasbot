// ==========================================
// 🧪 Global プロファイル向け取り込み（シード・再生振り分け）のテスト
// ==========================================
// 📌 AtlasClient の seedFromRest（REST による土台記録）と
// onReplay（初回接続の ready 前だけを土台記録へ回す振り分け）を
// 検証する。fetchFn 注入で実ネットワークには
// 出ない。
import assert from 'node:assert/strict';
import test from 'node:test';
import {AtlasClient, sortByUpdatedAt} from '../src/domain/atlas/client.js';
import {asForeignQuake, parseAtlasTime} from '../src/domain/global/types.js';
import type {AtlasEventBase} from '../src/domain/types.js';

function ev(
  key: string,
  updatedAt = '2026-11-29T00:00:00.000Z',
): AtlasEventBase {
  return {
    kind: 'quake',
    key,
    source: 'usgs',
    sources: ['usgs'],
    receivedAt: updatedAt,
    updatedAt,
  };
}

function streamResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {'Content-Type': 'text/event-stream'},
  });
}

function eventFrame(event: AtlasEventBase): string {
  return `event: event\ndata: ${JSON.stringify(event)}\n\n`;
}

const READY_FRAME = 'event: ready\ndata: {}\n\n';

async function waitFor(cond: () => boolean, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('タイムアウトしました');
    await new Promise(r => setTimeout(r, 20));
  }
}

test('parseAtlasTime: JST 表記と ISO 8601 の両方を解釈する', () => {
  assert.equal(
    parseAtlasTime('2026/11/29 09:00:00'),
    Date.UTC(2026, 10, 29, 0, 0, 0),
  );
  assert.equal(
    parseAtlasTime('2026-11-29T09:00:00.000Z'),
    Date.UTC(2026, 10, 29, 9, 0, 0),
  );
  assert.equal(parseAtlasTime('garbage'), null);
  assert.equal(parseAtlasTime(null), null);
});

test('sortByUpdatedAt: 昇順に並べ替え、入力は変更しない（B-3）', () => {
  const late = ev('k:late', '2026-11-29T02:00:00.000Z');
  const early = ev('k:early', '2026-11-29T01:00:00.000Z');
  const mid = ev('k:mid', '2026-11-29T01:30:00.000Z');
  const input = [late, early, mid];
  const sorted = sortByUpdatedAt(input);
  assert.deepEqual(
    sorted.map(e => e.key),
    ['k:early', 'k:mid', 'k:late'],
  );
  assert.deepEqual(
    input.map(e => e.key),
    ['k:late', 'k:early', 'k:mid'],
  );
});

test('asForeignQuake: 国外地震かつ同一性フィールドがあるものだけを通す', () => {
  const base = {...ev('k1'), foreign: true};
  assert.ok(asForeignQuake(base));
  assert.equal(asForeignQuake({...base, foreign: false}), null);
  assert.equal(
    asForeignQuake({kind: 'eew', key: 'x', updatedAt: 'y', foreign: true}),
    null,
  );
  assert.equal(asForeignQuake(null), null);
  assert.equal(asForeignQuake('quake'), null);
});

test('AtlasClient: seedFromRest は onSeed へだけ渡し、onEvent へは流さない', async () => {
  const seedEvent = ev('usgs:seed', '2026-11-29T00:00:00.000Z');
  const seeded: string[] = [];
  const delivered: string[] = [];
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/v1/stream')) return streamResponse([]);
    return new Response(JSON.stringify({events: [seedEvent]}), {
      status: 200,
      headers: {'content-type': 'application/json'},
    });
  }) as typeof fetch;
  const client = new AtlasClient({
    baseUrl: 'http://atlas.test',
    token: 't',
    fetchFn,
    onEvent: e => {
      delivered.push(e.key);
    },
  });
  await client.seedFromRest(e => {
    seeded.push(e.key);
  });
  assert.deepEqual(seeded, ['usgs:seed']);
  assert.deepEqual(delivered, []);
  assert.equal(client.lastSeenUpdatedAt, '2026-11-29T00:00:00.000Z');
});

test('AtlasClient: 初回接続の ready 前は onReplay、以後は onEvent へ渡る（B-2）', async () => {
  const replayed: string[] = [];
  const delivered: string[] = [];
  const evReplay = ev('usgs:replay-a', '2026-11-29T00:00:00.000Z');
  const evLive = ev('usgs:live-b', '2026-11-29T01:00:00.000Z');
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/v1/stream')) {
      return streamResponse([
        eventFrame(evReplay),
        READY_FRAME,
        eventFrame(evLive),
      ]);
    }
    return new Response(JSON.stringify({events: []}), {
      status: 200,
      headers: {'content-type': 'application/json'},
    });
  }) as typeof fetch;
  const client = new AtlasClient({
    baseUrl: 'http://atlas.test',
    token: 't',
    fetchFn,
    onReplay: e => {
      replayed.push(e.key);
    },
    onEvent: e => {
      delivered.push(e.key);
      client.stop();
    },
  });
  await client.seedFromRest(() => {});
  client.start();
  await waitFor(() => delivered.length >= 1);
  client.stop();
  assert.deepEqual(replayed, ['usgs:replay-a']);
  assert.deepEqual(delivered, ['usgs:live-b']);
  assert.equal(client.eventsReceived, 1);
});

test('AtlasClient: 再生扱いは初回接続だけ（2回目の ready 前も通常配信、B-2）', async () => {
  const replayed: string[] = [];
  const delivered: string[] = [];
  const evA = ev('usgs:first-a', '2026-11-29T00:00:00.000Z');
  const evB = ev('usgs:first-b', '2026-11-29T01:00:00.000Z');
  const evC = ev('usgs:second-c', '2026-11-29T02:00:00.000Z');
  const evD = ev('usgs:second-d', '2026-11-29T03:00:00.000Z');
  let streamCalls = 0;
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/v1/stream')) {
      streamCalls++;
      return streamCalls === 1
        ? streamResponse([eventFrame(evA), READY_FRAME, eventFrame(evB)])
        : streamResponse([eventFrame(evC), READY_FRAME, eventFrame(evD)]);
    }
    return new Response(JSON.stringify({events: []}), {
      status: 200,
      headers: {'content-type': 'application/json'},
    });
  }) as typeof fetch;
  const client = new AtlasClient({
    baseUrl: 'http://atlas.test',
    token: 't',
    fetchFn,
    onReplay: e => {
      replayed.push(e.key);
    },
    onEvent: e => {
      delivered.push(e.key);
      if (e.key === 'usgs:second-d') client.stop();
    },
  });
  await client.seedFromRest(() => {});
  client.start();
  await waitFor(() => delivered.includes('usgs:second-d'));
  client.stop();
  // 📌 onReplay へ行くのは初回接続の ready 前だけ。2回目接続の
  // ready 前のフレームは通常イベントとして届く
  assert.deepEqual(replayed, ['usgs:first-a']);
  assert.deepEqual(delivered, [
    'usgs:first-b',
    'usgs:second-c',
    'usgs:second-d',
  ]);
});

test('AtlasClient: REST 回収は updatedAt 昇順で届ける（B-3）', async () => {
  const delivered: string[] = [];
  const seedEvent = ev('usgs:seed', '2026-11-29T00:00:00.000Z');
  const late = ev('usgs:late', '2026-11-29T02:00:00.000Z');
  const early = ev('usgs:early', '2026-11-29T01:00:00.000Z');
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/v1/stream')) return streamResponse([]);
    if (url.includes('since=')) {
      // 📌 ワイヤ上は順不同で届く前提
      return new Response(JSON.stringify({events: [late, early]}), {
        status: 200,
        headers: {'content-type': 'application/json'},
      });
    }
    return new Response(JSON.stringify({events: [seedEvent]}), {
      status: 200,
      headers: {'content-type': 'application/json'},
    });
  }) as typeof fetch;
  const client = new AtlasClient({
    baseUrl: 'http://atlas.test',
    token: 't',
    fetchFn,
    onEvent: e => {
      delivered.push(e.key);
      if (delivered.length === 2) client.stop();
    },
  });
  await client.seedFromRest(() => {});
  client.start();
  await waitFor(() => delivered.length >= 2);
  client.stop();
  assert.deepEqual(delivered, ['usgs:early', 'usgs:late']);
});
