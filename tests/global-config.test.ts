// ==========================================
// 🧪 設定読み込みのテスト（英語プロファイル）
// ==========================================
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadConfig} from '../src/config/config.js';

const REQUIRED = {
  DISCORD_TOKEN: 'd-token',
  DISCORD_CLIENT_ID: '111111111111111111',
  ATLAS_TOKEN: 'a-token',
};

test('optional variables fall back to their defaults', () => {
  const config = loadConfig({...REQUIRED});
  assert.equal(config.atlasBaseUrl, 'http://localhost:8730');
  assert.equal(config.subscriptionsFile, 'data/subscriptions.json');
});

test('explicit values are used and ATLAS_BASE_URL trailing slashes are stripped', () => {
  const config = loadConfig({
    ...REQUIRED,
    ATLAS_BASE_URL: 'http://hub.example:8730///',
    SUBSCRIPTIONS_FILE: '/var/lib/ga/subs.json',
  });
  assert.equal(config.atlasBaseUrl, 'http://hub.example:8730');
  assert.equal(config.subscriptionsFile, '/var/lib/ga/subs.json');
});

test('missing required variables are reported by name', () => {
  assert.throws(() => loadConfig({}), /DISCORD_TOKEN/);
  assert.throws(
    () =>
      loadConfig({DISCORD_TOKEN: 'x', DISCORD_CLIENT_ID: '111111111111111111'}),
    /ATLAS_TOKEN/,
  );
});
