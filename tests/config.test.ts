// ==========================================
// 🧪 設定読み込み（プロファイル・配信ゲート・検証）のテスト
// ==========================================
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadConfig} from '../src/config/config.js';

const REQUIRED = {DISCORD_TOKEN: 'dummy-discord', ATLAS_TOKEN: 'dummy-atlas'};

test('defaults: ja profile, delivery disabled (dry-run), log level info', () => {
  const config = loadConfig({...REQUIRED});
  assert.equal(config.profile, 'ja');
  assert.equal(config.deliveryEnabled, false);
  assert.equal(config.dryRun, false);
  assert.equal(config.logLevel, 'info');
  assert.equal(config.assetsDir, null);
});

test('delivery requires explicit opt-in and dry-run overrides it', () => {
  assert.equal(
    loadConfig({...REQUIRED, ATLASBOT_DELIVERY_ENABLED: '1'}).deliveryEnabled,
    true,
  );
  const dry = loadConfig({
    ...REQUIRED,
    ATLASBOT_DELIVERY_ENABLED: 'true',
    ATLASBOT_DRY_RUN: '1',
  });
  assert.equal(dry.deliveryEnabled, false);
  assert.equal(dry.dryRun, true);
  assert.throws(
    () => loadConfig({...REQUIRED, ATLASBOT_DELIVERY_ENABLED: 'maybe'}),
    /ATLASBOT_DELIVERY_ENABLED/,
  );
});

test('profiles: global and dedicated resolve from env or entrypoint override', () => {
  assert.equal(
    loadConfig({...REQUIRED, ATLASBOT_PROFILE: 'global'}).profile,
    'global',
  );
  assert.equal(
    loadConfig({...REQUIRED}, {profile: 'global'}).profile,
    'global',
  );
  const dedicated = loadConfig({
    ...REQUIRED,
    ATLASBOT_PROFILE: 'dedicated',
    ATLASBOT_GUILD_ID: '111111111111111111',
  });
  assert.equal(dedicated.profile, 'dedicated');
  assert.equal(dedicated.dedicatedGuildId, '111111111111111111');
});

test('dedicated requires a dedicated guild; global rejects one', () => {
  assert.throws(
    () => loadConfig({...REQUIRED, ATLASBOT_PROFILE: 'dedicated'}),
    /ATLASBOT_GUILD_ID/,
  );
  assert.throws(
    () =>
      loadConfig({
        ...REQUIRED,
        ATLASBOT_PROFILE: 'global',
        ATLASBOT_GUILD_ID: '111111111111111111',
      }),
    /ATLASBOT_GUILD_ID/,
  );
  assert.throws(
    () => loadConfig({...REQUIRED, ATLASBOT_PROFILE: 'unknown'}),
    /ATLASBOT_PROFILE/,
  );
});

test('unknown ATLASBOT_* keys are rejected as likely typos', () => {
  assert.throws(
    () => loadConfig({...REQUIRED, ATLASBOT_DELIVERY_ENABLE: '1'}),
    /ATLASBOT_DELIVERY_ENABLE/,
  );
});

test('invalid IDs, URLs and log levels fail fast with the variable name', () => {
  assert.throws(
    () => loadConfig({...REQUIRED, DISCORD_GUILD_ID: 'not-an-id'}),
    /DISCORD_GUILD_ID/,
  );
  assert.throws(
    () => loadConfig({...REQUIRED, ATLAS_BASE_URL: 'not a url'}),
    /ATLAS_BASE_URL/,
  );
  assert.throws(
    () => loadConfig({...REQUIRED, ATLAS_BASE_URL: 'ftp://hub.example'}),
    /ATLAS_BASE_URL/,
  );
  assert.throws(
    () => loadConfig({...REQUIRED, LOG_LEVEL: 'loud'}),
    /LOG_LEVEL/,
  );
  assert.equal(loadConfig({...REQUIRED, LOG_LEVEL: 'DEBUG'}).logLevel, 'debug');
});
