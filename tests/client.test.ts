// ==========================================
// 🧪 AtlasClient（REST / SSE）のテスト
// ==========================================
// 📌 fetchFn 注入で HTTP 境界を差し替え、実ネットワークには出ない。
import assert from 'node:assert/strict';
import test from 'node:test';
import {AtlasClient} from '../src/domain/atlas/client.js';
import type {AtlasEventBase} from '../src/domain/types.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  });
}

test('AtlasClient: REST の status / events / master を認証つきで引く', async () => {
  const seen: {url: string; auth: string | null}[] = [];
  const fetchFn = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    seen.push({url, auth: headers.get('authorization')});
    if (url.includes('/v1/status')) {
      return jsonResponse({
        ok: true,
        service: 'a2s',
        version: '0.2.1',
        eewDelivery: true,
        sseClients: 1,
        counts: {quake: 3},
        sources: {},
      });
    }
    if (url.includes('/v1/events')) {
      return jsonResponse({
        events: [
          {kind: 'quake', key: 'k1', updatedAt: '2026-11-28T00:00:00.000Z'},
        ],
      });
    }
    if (url.includes('/v1/master/stations')) {
      return jsonResponse({stations: []});
    }
    if (url.includes('/v1/master')) {
      return jsonResponse({
        datasets: [
          {name: 'stations', count: 0, generatedAt: null, available: true},
        ],
      });
    }
    return jsonResponse({}, 404);
  }) as typeof fetch;

  const client = new AtlasClient({
    baseUrl: 'http://atlas.local:8730/',
    token: 'secret-token',
    fetchFn,
  });
  const status = await client.getStatus();
  assert.equal(status.version, '0.2.1');
  const events = await client.getEvents({
    kind: 'quake',
    since: '2026-11-28T00:00:00.000Z',
    limit: 5,
  });
  assert.equal(events.length, 1);
  const index = await client.getMasterIndex();
  assert.equal(index[0].name, 'stations');
  const master = await client.getMaster('stations');
  assert.deepEqual(master, {stations: []});
  assert.ok(seen.every(s => s.auth === 'Bearer secret-token'));
  assert.ok(
    seen.some(s => s.url.includes('since=2026-11-28T00%3A00%3A00.000Z')),
  );
});

test('AtlasClient: SSE は ready までを再生として渡し、以後を実イベントとして渡す', async () => {
  const streamText =
    'event: quake\ndata: {"kind":"quake","key":"old","updatedAt":"2026-11-28T00:00:00.000Z"}\n\n' +
    'event: ready\ndata: {}\n\n' +
    'event: quake\ndata: {"kind":"quake","key":"new","updatedAt":"2026-11-28T01:00:00.000Z"}\n\n';
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/v1/stream')) {
      return new Response(streamText, {
        status: 200,
        headers: {'content-type': 'text/event-stream'},
      });
    }
    return jsonResponse({events: []});
  }) as typeof fetch;

  const received: {key: string; replay: boolean}[] = [];
  const client = new AtlasClient({
    baseUrl: 'http://atlas.local:8730',
    token: 't',
    fetchFn,
    onEvent: (event: AtlasEventBase, opts: {replay: boolean}) => {
      received.push({key: event.key, replay: opts.replay});
    },
  });
  client.start();
  // 🧪 ストリーム終端まで読み切るのを待つ（再接続ループは止める）
  for (let i = 0; i < 50 && received.length < 2; i++) {
    await new Promise(r => setTimeout(r, 20));
  }
  client.stop();
  assert.deepEqual(received, [
    {key: 'old', replay: true},
    {key: 'new', replay: false},
  ]);
});

test('AtlasClient: 壊れた SSE フレームは内容なしでログに出し、正常なイベントは届く', async () => {
  const streamText =
    'event: quake\ndata: { not json\n\n' +
    'event: quake\ndata: {"foo":1}\n\n' +
    'event: ready\ndata: {}\n\n' +
    'event: quake\ndata: {"kind":"quake","key":"ok","updatedAt":"2026-11-28T01:00:00.000Z"}\n\n';
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/v1/stream')) {
      return new Response(streamText, {
        status: 200,
        headers: {'content-type': 'text/event-stream'},
      });
    }
    return jsonResponse({events: []});
  }) as typeof fetch;

  const received: string[] = [];
  const logs: string[] = [];
  const client = new AtlasClient({
    baseUrl: 'http://atlas.local:8730',
    token: 'secret-token',
    fetchFn,
    log: m => logs.push(m),
    onEvent: (event: AtlasEventBase) => {
      received.push(event.key);
    },
  });
  client.start();
  for (let i = 0; i < 50 && received.length < 1; i++) {
    await new Promise(r => setTimeout(r, 20));
  }
  client.stop();
  assert.deepEqual(received, ['ok']);
  // 🧪 壊れたフレームは2件あるが、ログは初回の1件だけ（間引き）。
  // 内容（"not json"）はログに含めない
  const brokenLogs = logs.filter(m => m.includes('解釈できない SSE フレーム'));
  assert.equal(brokenLogs.length, 1);
  assert.ok(brokenLogs[0].includes('累計 1 件'));
  assert.ok(!logs.some(m => m.includes('not json')));
});

test('AtlasClient: seedFromRest はカーソルで全ページを辿る', async () => {
  const pages: Record<
    string,
    {
      events: {kind: string; key: string; updatedAt: string}[];
      nextCursor: string | null;
      truncated: boolean;
    }
  > = {
    '': {
      events: [
        {kind: 'quake', key: 'e5', updatedAt: '2026-11-28T05:00:00.000Z'},
        {kind: 'quake', key: 'e4', updatedAt: '2026-11-28T04:00:00.000Z'},
      ],
      nextCursor: 'cur1',
      truncated: true,
    },
    cur1: {
      events: [
        {kind: 'quake', key: 'e3', updatedAt: '2026-11-28T03:00:00.000Z'},
        {kind: 'quake', key: 'e2', updatedAt: '2026-11-28T02:00:00.000Z'},
      ],
      nextCursor: 'cur2',
      truncated: true,
    },
    cur2: {
      events: [
        {kind: 'quake', key: 'e1', updatedAt: '2026-11-28T01:00:00.000Z'},
      ],
      nextCursor: null,
      truncated: false,
    },
  };
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/v1/events')) {
      const cursor = new URL(url).searchParams.get('cursor') ?? '';
      return jsonResponse(pages[cursor]);
    }
    return jsonResponse({}, 404);
  }) as typeof fetch;

  const client = new AtlasClient({
    baseUrl: 'http://atlas.local:8730',
    token: 't',
    fetchFn,
  });
  // 📄 getEventsPage は nextCursor / truncated をそのまま返す
  const first = await client.getEventsPage({limit: 2});
  assert.equal(first.events.length, 2);
  assert.equal(first.nextCursor, 'cur1');
  assert.equal(first.truncated, true);
  // 🌱 seed は全ページ分 (5件) を取り込む
  const seeded: string[] = [];
  await client.seedFromRest(e => {
    seeded.push(e.key);
  });
  assert.deepEqual([...seeded].sort(), ['e1', 'e2', 'e3', 'e4', 'e5']);
});

test('AtlasClient: 切断時の REST 回収はカーソルで全ページを辿り古い順に流す', async () => {
  let streamCalls = 0;
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/v1/stream')) {
      streamCalls++;
      if (streamCalls === 1) {
        // 🧪 1件だけ流して切断する (lastUpdatedAt が立つ)
        const text =
          'event: quake\ndata: {"kind":"quake","key":"live","updatedAt":"2026-11-28T00:00:00.000Z"}\n\n' +
          'event: ready\ndata: {}\n\n';
        return new Response(text, {
          status: 200,
          headers: {'content-type': 'text/event-stream'},
        });
      }
      // 🧪 2回目の接続は開いたままにする (テスト側で stop する)
      return new Response(new ReadableStream({start() {}}), {
        status: 200,
        headers: {'content-type': 'text/event-stream'},
      });
    }
    if (url.includes('/v1/events')) {
      const cursor = new URL(url).searchParams.get('cursor') ?? '';
      if (cursor === '') {
        return jsonResponse({
          events: [
            {kind: 'quake', key: 'e3', updatedAt: '2026-11-28T03:00:00.000Z'},
            {kind: 'quake', key: 'e2', updatedAt: '2026-11-28T02:00:00.000Z'},
          ],
          nextCursor: 'cur1',
          truncated: true,
        });
      }
      return jsonResponse({
        events: [
          {kind: 'quake', key: 'e1', updatedAt: '2026-11-28T01:00:00.000Z'},
        ],
        nextCursor: null,
        truncated: false,
      });
    }
    return jsonResponse({}, 404);
  }) as typeof fetch;

  const received: string[] = [];
  const client = new AtlasClient({
    baseUrl: 'http://atlas.local:8730',
    token: 't',
    fetchFn,
    onEvent: (event: AtlasEventBase) => {
      received.push(event.key);
    },
  });
  client.start();
  // 🧪 再接続バックオフ (1秒) + 回収を待つ
  for (let i = 0; i < 150 && received.length < 4; i++) {
    await new Promise(r => setTimeout(r, 20));
  }
  client.stop();
  assert.deepEqual(received, ['live', 'e1', 'e2', 'e3']);
});

test('AtlasClient: 壊れたフレームのログは100回ごとにも出る', async () => {
  const streamText =
    'event: quake\ndata: ???\n\n'.repeat(101) + 'event: ready\ndata: {}\n\n';
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/v1/stream')) {
      return new Response(streamText, {
        status: 200,
        headers: {'content-type': 'text/event-stream'},
      });
    }
    return jsonResponse({events: []});
  }) as typeof fetch;

  const logs: string[] = [];
  const client = new AtlasClient({
    baseUrl: 'http://atlas.local:8730',
    token: 'secret-token',
    fetchFn,
    log: m => logs.push(m),
  });
  client.start();
  for (let i = 0; i < 100 && !logs.some(m => m.includes('累計 100 件')); i++) {
    await new Promise(r => setTimeout(r, 20));
  }
  client.stop();
  const brokenLogs = logs.filter(m => m.includes('解釈できない SSE フレーム'));
  assert.equal(brokenLogs.length, 2);
  assert.ok(brokenLogs[0].includes('累計 1 件'));
  assert.ok(brokenLogs[1].includes('累計 100 件'));
});
