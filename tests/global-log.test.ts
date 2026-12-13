// ==========================================
// 🧪 ログ形式のテスト
// ==========================================
// 📌 ログ形式: JST 壁時計＋レベルタグ＋ソースタグ。
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  describeError,
  formatLogLine,
  formatLogTime,
} from '../src/platform/log.js';

test('formatLogTime renders JST wall clock', () => {
  assert.equal(
    formatLogTime(new Date('2026-12-02T05:19:33Z')),
    '2026-12-02 14:19:33 JST',
  );
  // 📌 年跨ぎ: UTC の年末は JST では年明け
  assert.equal(
    formatLogTime(new Date('2026-12-31T16:00:00Z')),
    '2027-01-01 01:00:00 JST',
  );
});

test('formatLogLine combines time, level, tag and message', () => {
  const d = new Date('2026-12-02T05:19:33Z');
  assert.equal(
    formatLogLine('WARN', '取得に失敗しました', 'cwa', d),
    '2026-12-02 14:19:33 JST [WARN] [cwa] 取得に失敗しました',
  );
  assert.equal(
    formatLogLine('INFO', '起動しました', undefined, d),
    '2026-12-02 14:19:33 JST [INFO] 起動しました',
  );
});

test('describeError flattens a plain error to its message', () => {
  assert.equal(describeError(new Error('boom')), 'boom');
  assert.equal(describeError('plain string'), 'plain string');
});

test('describeError walks the cause chain with error names and codes', () => {
  const cause = Object.assign(new Error('Connect Timeout Error'), {
    name: 'ConnectTimeoutError',
    code: 'UND_ERR_CONNECT_TIMEOUT',
  });
  const err = new Error('fetch failed', {cause});
  assert.equal(
    describeError(err),
    'fetch failed ← ConnectTimeoutError: Connect Timeout Error (UND_ERR_CONNECT_TIMEOUT)',
  );
});

test('describeError does not duplicate a code already in the message', () => {
  const err = Object.assign(
    new Error('getaddrinfo ENOTFOUND example.invalid'),
    {code: 'ENOTFOUND'},
  );
  assert.equal(describeError(err), 'getaddrinfo ENOTFOUND example.invalid');
});

test('describeError caps the chain at 4 levels', () => {
  let err: Error = new Error('level5');
  for (let i = 4; i >= 1; i--) err = new Error(`level${i}`, {cause: err});
  assert.equal(describeError(err).split(' ← ').length, 4);
});
