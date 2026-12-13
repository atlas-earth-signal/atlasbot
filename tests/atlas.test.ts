// ==========================================
// 🧪 重複排除と SSE 解析のテスト
// ==========================================
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {DedupeTracker, dedupeStatePath} from '../src/domain/atlas/dedupe.js';
import {parseSseFrames} from '../src/domain/atlas/sse.js';
import type {AtlasEventBase} from '../src/domain/types.js';

function ev(key: string, updatedAt: string): AtlasEventBase {
  return {
    kind: 'quake',
    key,
    source: 'test',
    sources: ['test'],
    receivedAt: '2026-11-28T00:00:00.000Z',
    updatedAt,
  };
}

test('重複排除: 同じ key・同じ updatedAt は1回だけ通知する', () => {
  const d = new DedupeTracker();
  const e = ev('k1', '2026-11-28T00:00:00.000Z');
  assert.equal(d.shouldNotify(e), true);
  d.mark(e);
  assert.equal(d.shouldNotify(e), false);
});

test('重複排除: updatedAt が進んだ続報は再度通知対象になる', () => {
  const d = new DedupeTracker();
  d.mark(ev('k1', '2026-11-28T00:00:00.000Z'));
  assert.equal(d.shouldNotify(ev('k1', '2026-11-28T00:01:00.000Z')), true);
  assert.equal(d.shouldNotify(ev('k1', '2026-11-27T23:59:00.000Z')), false);
});

test('重複排除: seed は通知せずに既見として取り込む', () => {
  const d = new DedupeTracker();
  d.seed([
    ev('k1', '2026-11-28T00:00:00.000Z'),
    ev('k2', '2026-11-28T00:00:00.000Z'),
  ]);
  assert.equal(d.shouldNotify(ev('k1', '2026-11-28T00:00:00.000Z')), false);
  assert.equal(d.shouldNotify(ev('k3', '2026-11-28T00:00:00.000Z')), true);
});

test('重複排除: 永続化した既見状態は再生成したトラッカーでも効く', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-dedupe-'));
  const filePath = join(dir, 'dedupe-state.json');
  const d1 = new DedupeTracker(5000, {filePath});
  d1.mark(ev('k1', '2026-11-28T00:00:00.000Z'));
  d1.mark(ev('k2', '2026-11-28T00:05:00.000Z'));
  d1.flush();
  // 🧪 再起動を模して新しいトラッカーを作る
  const d2 = new DedupeTracker(5000, {filePath});
  assert.equal(d2.size, 2);
  assert.equal(d2.shouldNotify(ev('k1', '2026-11-28T00:00:00.000Z')), false);
  // 📌 updatedAt が進んだ続報は永続化後も通知対象に戻る
  assert.equal(d2.shouldNotify(ev('k1', '2026-11-28T00:10:00.000Z')), true);
  assert.equal(d2.shouldNotify(ev('k3', '2026-11-28T00:00:00.000Z')), true);
});

test('重複排除: 状態ファイルが壊れていても空から始める', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-dedupe-'));
  const filePath = join(dir, 'dedupe-state.json');
  writeFileSync(filePath, '{ broken json');
  const d = new DedupeTracker(5000, {filePath});
  assert.equal(d.size, 0);
  assert.equal(d.shouldNotify(ev('k1', '2026-11-28T00:00:00.000Z')), true);
});

test('重複排除: 状態ファイルの場所は購読ファイルと同じフォルダ', () => {
  assert.equal(
    dedupeStatePath('data/subscriptions.json'),
    join('data', 'dedupe-state.json'),
  );
  assert.equal(
    dedupeStatePath('/var/lib/atlas-global/data/subscriptions.json'),
    '/var/lib/atlas-global/data/dedupe-state.json',
  );
});

test('SSE 解析: フレームと heartbeat を処理し、未完分を残す', () => {
  const buffer =
    ': ping 2026-11-28\n\n' +
    'event: quake\ndata: {"key":"a"}\n\n' +
    'event: ready\ndata: {}\n\n' +
    'event: eew\ndata: {"key":"b"';
  const {frames, rest} = parseSseFrames(buffer);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].event, 'quake');
  assert.equal(frames[0].data, '{"key":"a"}');
  assert.equal(frames[1].event, 'ready');
  assert.equal(rest, 'event: eew\ndata: {"key":"b"');
  // 🧪 CRLF でも同じように割れる
  const crlf = parseSseFrames('event: quake\r\ndata: {}\r\n\r\n');
  assert.equal(crlf.frames.length, 1);
  assert.equal(crlf.rest, '');
});
