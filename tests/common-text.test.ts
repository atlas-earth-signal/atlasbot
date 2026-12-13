// ==========================================
// 🧪 見出し・本文の連結と時刻表記のテスト
// ==========================================
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  joinHeadlineAndText,
  parseEventTime,
} from '../src/discord/embeds/common.js';
import {isoToJstLabel} from '../src/domain/presentation/common.js';

test('本文が見出しで始まる場合は本文だけを返す（重複させない）', () => {
  assert.equal(
    joinHeadlineAndText(
      '大雨に関する情報',
      '大雨に関する情報。各地で警戒が必要です。',
    ),
    '大雨に関する情報。各地で警戒が必要です。',
  );
  // 🧪 見出しが本文を含む場合も見出し側だけを返す
  assert.equal(
    joinHeadlineAndText('大雨に関する情報（続報）', '大雨に関する情報'),
    '大雨に関する情報（続報）',
  );
});

test('重複が無い場合は見出しと本文を連結する', () => {
  assert.equal(
    joinHeadlineAndText('見出し', '本文です。'),
    '見出し\n本文です。',
  );
});

test('片方が空の場合はもう一方だけを返す', () => {
  assert.equal(joinHeadlineAndText('', '本文です。'), '本文です。');
  assert.equal(joinHeadlineAndText('見出し', ''), '見出し');
  assert.equal(joinHeadlineAndText('', ''), '');
});

test('parseEventTime: JST 表記は Asia/Tokyo として明示的に解釈する', () => {
  // 🧪 "2026/11/28 07:31:00" (JST) = 2026-11-27T22:31:00Z
  assert.equal(
    parseEventTime('2026/11/28 07:31:00')?.toISOString(),
    '2026-11-27T22:31:00.000Z',
  );
  // 🧪 秒なし（河川・ダムの観測時刻）も同じ規則で解釈する
  assert.equal(
    parseEventTime('2026/11/28 07:00')?.toISOString(),
    '2026-11-27T22:00:00.000Z',
  );
});

test('parseEventTime: ISO 8601（オフセット付き・Z）はそのまま解釈する', () => {
  assert.equal(
    parseEventTime('2026-11-28T07:00:00+09:00')?.toISOString(),
    '2026-11-27T22:00:00.000Z',
  );
  assert.equal(
    parseEventTime('2026-11-28T00:00:00.000Z')?.toISOString(),
    '2026-11-28T00:00:00.000Z',
  );
});

test('parseEventTime: 解釈できない表記は null', () => {
  assert.equal(parseEventTime('不明'), null);
  assert.equal(parseEventTime(''), null);
  assert.equal(parseEventTime(null), null);
  assert.equal(parseEventTime(undefined), null);
});

test('isoToJstLabel: UTC 表記を JST に変換する', () => {
  assert.equal(isoToJstLabel('2026-11-27T22:31:00.000Z'), '2026/11/28 07:31');
  // 🧪 解釈できない表記は原文のまま
  assert.equal(isoToJstLabel('不明'), '不明');
});
