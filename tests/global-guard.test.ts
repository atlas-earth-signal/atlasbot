// ==========================================
// 🧪 国外地震のマグニチュード基準ガード＋ジャーナルのテスト
// ==========================================
// 📌 震度基準ガード（quake-guard.test.ts）と同じ規則を、
// マグニチュード基準で
// 検証する。時計は固定する（NOW = 2026-11-29 12:00 UTC）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QuakeGuard,
  QuakeJournal,
  STALE_MS,
} from '../src/domain/global/guard.js';
import type {QuakeEvent} from '../src/domain/types.js';

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);

let counter = 0;

// 🕐 epoch ミリ秒を JST 表記 "YYYY/MM/DD HH:mm:ss" にする
function jstStamp(epochMs: number): string {
  const jst = new Date(epochMs + 9 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${jst.getUTCFullYear()}/${pad(jst.getUTCMonth() + 1)}/${pad(jst.getUTCDate())} ${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}:${pad(jst.getUTCSeconds())}`;
}

function makeQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  counter++;
  return {
    kind: 'quake',
    key: `usgs:test-${counter}`,
    source: 'usgs',
    sources: ['usgs'],
    receivedAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
    telegramId: `test-${counter}`,
    time: '2026/11/29 09:00:00',
    announcedTime: '2026/11/29 09:05:00',
    originTime: '2026/11/29 09:00:00',
    hypocenter: 'Test Hypocenter',
    magnitude: 6.0,
    depthKm: 40,
    maxScale: -1,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: true,
    issueType: 'Foreign',
    issueCorrect: '',
    lat: 23.5,
    lon: 120.8,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
    ...over,
  } as QuakeEvent;
}

function agedQuake(ageMs: number, over: Partial<QuakeEvent> = {}): QuakeEvent {
  const origin = jstStamp(NOW - ageMs);
  return makeQuake({originTime: origin, time: origin, ...over});
}

test('ガード: 新しいイベントは初見で通知する', () => {
  const guard = new QuakeGuard();
  assert.equal(guard.apply(agedQuake(5 * 60 * 1000), NOW), 'notify');
});

test('ガード: 発生からちょうど60分で初見のイベントは記録だけで通知しない', () => {
  const guard = new QuakeGuard();
  assert.equal(guard.apply(agedQuake(STALE_MS), NOW), 'skip');
});

test('ガード: 古いイベントの同規模更新は通知しない', () => {
  const guard = new QuakeGuard();
  const first = agedQuake(3 * 60 * 60 * 1000, {magnitude: 6.0});
  assert.equal(guard.apply(first, NOW), 'skip');
  const update = {
    ...first,
    updatedAt: '2026-11-29T12:30:00.000Z',
    magnitude: 6.0,
  };
  assert.equal(guard.apply(update, NOW + 30 * 60 * 1000), 'skip');
});

test('ガード: 古いイベントはマグニチュードが上がった更新だけ通知する', () => {
  const guard = new QuakeGuard();
  const first = agedQuake(3 * 60 * 60 * 1000, {magnitude: 6.0});
  assert.equal(guard.apply(first, NOW), 'skip');
  const update = {
    ...first,
    updatedAt: '2026-11-29T12:30:00.000Z',
    magnitude: 6.4,
  };
  assert.equal(guard.apply(update, NOW + 30 * 60 * 1000), 'notify');
  // 📌 上昇後に下がった更新は再び通知しない
  const down = {
    ...update,
    updatedAt: '2026-11-29T13:00:00.000Z',
    magnitude: 6.1,
  };
  assert.equal(guard.apply(down, NOW + 60 * 60 * 1000), 'skip');
});

test('ガード: 新しいイベントの更新は同規模でも通知する', () => {
  const guard = new QuakeGuard();
  const first = agedQuake(60 * 1000, {magnitude: 5.5});
  assert.equal(guard.apply(first, NOW), 'notify');
  // 📌 同規模でも震源・深さの改訂があり得るため通知する
  const same = {
    ...first,
    updatedAt: '2026-11-29T12:10:00.000Z',
    magnitude: 5.5,
  };
  assert.equal(guard.apply(same, NOW + 10 * 60 * 1000), 'notify');
  const bigger = {
    ...first,
    updatedAt: '2026-11-29T12:20:00.000Z',
    magnitude: 5.9,
  };
  assert.equal(guard.apply(bigger, NOW + 20 * 60 * 1000), 'notify');
});

test('ガード: 新しいイベントの更新は規模が下がっても通知する', () => {
  const guard = new QuakeGuard();
  const first = agedQuake(5 * 60 * 1000, {magnitude: 6.0});
  assert.equal(guard.apply(first, NOW), 'notify');
  const smaller = {
    ...first,
    updatedAt: '2026-11-29T12:10:00.000Z',
    magnitude: 5.7,
  };
  assert.equal(guard.apply(smaller, NOW + 10 * 60 * 1000), 'notify');
});

test('ガード: 古くなった後は規模上昇の更新だけ通知する', () => {
  const guard = new QuakeGuard();
  const first = agedQuake(5 * 60 * 1000, {magnitude: 5.5});
  assert.equal(guard.apply(first, NOW), 'notify');
  // 📌 2時間後の同じイベントは古い側: 同規模は通知しない
  const same = {
    ...first,
    updatedAt: '2026-11-29T14:00:00.000Z',
    magnitude: 5.5,
  };
  assert.equal(guard.apply(same, NOW + 2 * 60 * 60 * 1000), 'skip');
  // 📌 土台の最大値を上回る上昇は通知する
  const bigger = {
    ...first,
    updatedAt: '2026-11-29T14:10:00.000Z',
    magnitude: 5.8,
  };
  assert.equal(
    guard.apply(bigger, NOW + 2 * 60 * 60 * 1000 + 10 * 60 * 1000),
    'notify',
  );
});

test('ガード: 発生時刻を解釈できないイベントはガードを掛けない', () => {
  const guard = new QuakeGuard();
  const e = makeQuake({originTime: 'not-a-time', time: 'also-not-a-time'});
  assert.equal(guard.apply(e, NOW), 'notify');
});

test('ガード: recordBaseline が古い側の比較基準（最大マグニチュード）を作る', () => {
  const guard = new QuakeGuard();
  const first = agedQuake(10 * 60 * 1000, {magnitude: 6.0});
  guard.recordBaseline(first);
  // 📌 新しい間は更新が通知され、比較基準は 6.2 へ上がる
  const bigger = {
    ...first,
    updatedAt: '2026-11-29T12:06:00.000Z',
    magnitude: 6.2,
  };
  assert.equal(guard.apply(bigger, NOW), 'notify');
  // 📌 2時間後は古い側: 比較基準が判定する
  const same = {
    ...first,
    updatedAt: '2026-11-29T14:00:00.000Z',
    magnitude: 6.2,
  };
  assert.equal(guard.apply(same, NOW + 2 * 60 * 60 * 1000), 'skip');
  const above = {
    ...first,
    updatedAt: '2026-11-29T14:05:00.000Z',
    magnitude: 6.5,
  };
  assert.equal(guard.apply(above, NOW + 2 * 60 * 60 * 1000), 'notify');
});

test('ジャーナル: 新しい順に返し、上限で古いものから落とす', () => {
  const journal = new QuakeJournal(3);
  const older = agedQuake(50 * 60 * 1000, {key: 'k:old'});
  const newer = agedQuake(10 * 60 * 1000, {key: 'k:new'});
  const mid = agedQuake(30 * 60 * 1000, {key: 'k:mid'});
  const newest = agedQuake(60 * 1000, {key: 'k:newest'});
  journal.record(older);
  journal.record(newer);
  journal.record(mid);
  assert.deepEqual(
    journal.latest(10).map(e => e.key),
    ['k:new', 'k:mid', 'k:old'],
  );
  journal.record(newest);
  assert.equal(journal.size, 3);
  assert.deepEqual(
    journal.latest(2).map(e => e.key),
    ['k:newest', 'k:new'],
  );
});
