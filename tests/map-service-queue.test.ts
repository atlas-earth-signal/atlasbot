// ==========================================
// 🧪 MapService の描画直列化キューのテスト
// ==========================================
// 📌 実通知（SSE）と /test コマンドが同じ MapService を叩いても、
// 描画本体（generateNow）が重ならないことを固定する。描画本体の
// 入口・出口を数えて同時実行の最大値を観測し、1件目のマスター
// 取得をゲートで止めて決定的に検証する。
import assert from 'node:assert/strict';
import test from 'node:test';
import type {MasterCache, MasterData} from '../src/domain/master.js';
import {MapService} from '../src/render/maps/service.js';
import type {FloodEvent, NotifiableEvent} from '../src/domain/types.js';

const STARTUP: MasterData = {
  index: [],
  stations: [],
  stationPrefs: {},
  loadedAt: null,
};

function floodEvent(key: string): FloodEvent {
  const iso = '2026-12-03T00:00:00.000Z';
  return {
    source: 'test',
    sources: ['test'],
    receivedAt: iso,
    updatedAt: iso,
    kind: 'flood',
    key,
    office: '前橋地方気象台',
    river: '利根川',
    rivers: ['利根川'],
    area: '群馬県',
    category: '氾濫注意情報',
    categoryCode: '20',
    severity: 2,
    cancelled: false,
    reportDatetime: iso,
    time: '2026/12/03 09:00:00',
    title: '利根川氾濫注意情報',
    headline: '',
    text: '',
    stations: [],
  } as FloodEvent;
}

// 📌 描画本体の同時実行数を数えるラッパーを被せる（generateNow は
// キューの内側でのみ呼ばれる内部メソッド）
interface Instrumented {
  entered: number;
  maxActive: number;
}

function instrument(service: MapService): Instrumented {
  const state: Instrumented = {entered: 0, maxActive: 0};
  let active = 0;
  const svc = service as unknown as {
    generateNow: (e: NotifiableEvent) => Promise<unknown>;
  };
  const original = svc.generateNow.bind(service);
  svc.generateNow = async (e: NotifiableEvent) => {
    state.entered++;
    active++;
    state.maxActive = Math.max(state.maxActive, active);
    try {
      return await original(e);
    } finally {
      active--;
    }
  };
  return state;
}

// 📌 1件目のマスター取得をゲートで止めたまま2件を同時に呼ぶ。
// キューが無ければ2件目の描画本体が即座に始まってしまう
test('MapService: 同時に呼んでも描画は重ならない（2件目は1件目の完了後に開始）', async () => {
  let getCalls = 0;
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>(resolve => {
    releaseFirst = resolve;
  });
  const cache = {
    get: async (_name: string) => {
      getCalls++;
      if (getCalls === 1) await firstGate;
      return null; // 📌 河川マスター無し（描画は null へ縮退するが経路は通る）
    },
  } as unknown as MasterCache;
  const service = new MapService(cache, () => STARTUP);
  const probe = instrument(service);

  const p1 = service.generate(floodEvent('flood:1'));
  const p2 = service.generate(floodEvent('flood:2'));

  // 📌 イベントループを回しても、1件目が終わるまで2件目の描画は始まらない
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(probe.entered, 1);
  assert.equal(probe.maxActive, 1);

  releaseFirst();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, null);
  assert.equal(r2, null);
  assert.equal(probe.entered, 2);
  assert.equal(probe.maxActive, 1); // 📌 最後まで同時実行は1件だけ
});

// 📌 1件目の取得が失敗（例外）しても、キューは止まらず2件目が処理される
test('MapService: 1件目の失敗でキューは止まらない', async () => {
  let getCalls = 0;
  const cache = {
    get: async (_name: string) => {
      getCalls++;
      if (getCalls === 1) throw new Error('master fetch failed');
      return null;
    },
  } as unknown as MasterCache;
  const service = new MapService(cache, () => STARTUP);
  const probe = instrument(service);
  const [r1, r2] = await Promise.all([
    service.generate(floodEvent('flood:1')),
    service.generate(floodEvent('flood:2')),
  ]);
  assert.equal(r1, null); // 📌 失敗は null へ倒れる（作法）
  assert.equal(r2, null);
  assert.equal(probe.entered, 2); // 📌 2件目も処理された
  assert.equal(probe.maxActive, 1);
});
