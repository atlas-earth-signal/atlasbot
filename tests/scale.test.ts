// ==========================================
// 🧪 震度表記（scale.ts）のテスト
// ==========================================
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  depthLabel,
  magnitudeLabel,
  scaleLabel,
  scaleRangeLabel,
} from '../src/domain/scale.js';

test('scaleLabel: 震度コードを 5-/5+/6-/6+ 形式で表示する', () => {
  assert.equal(scaleLabel(10), '1');
  assert.equal(scaleLabel(20), '2');
  assert.equal(scaleLabel(30), '3');
  assert.equal(scaleLabel(40), '4');
  assert.equal(scaleLabel(45), '5-');
  assert.equal(scaleLabel(50), '5+');
  assert.equal(scaleLabel(55), '6-');
  assert.equal(scaleLabel(60), '6+');
  assert.equal(scaleLabel(70), '7');
});

test('scaleLabel: 不明は「不明」', () => {
  assert.equal(scaleLabel(-1), '不明');
  assert.equal(scaleLabel(0), '不明');
  assert.equal(scaleLabel(99), '不明');
});

test('scaleRangeLabel: 上限なし・程度以上・範囲', () => {
  assert.equal(scaleRangeLabel(50, null), '5+');
  assert.equal(scaleRangeLabel(50, 99), '5+程度以上');
  assert.equal(scaleRangeLabel(40, 45), '4〜5-');
});

test('depthLabel / magnitudeLabel', () => {
  assert.equal(depthLabel(null), '不明');
  assert.equal(depthLabel(0), 'ごく浅い');
  assert.equal(depthLabel(40), '約40km');
  assert.equal(magnitudeLabel(null), '不明');
  assert.equal(magnitudeLabel(5.4), 'M5.4');
});
