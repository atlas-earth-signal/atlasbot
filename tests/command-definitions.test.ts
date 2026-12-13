// ==========================================
// 🧪 コマンド定義スナップショット
// ==========================================
// コマンド定義スナップショット: コマンド定義・イベント種別・
// 購読既定値が fixture と一致することを固定する。fixture は
// commandDefinitions / buildCommandsJson / EVENT_KINDS /
// KIND_DEFAULTS をそのまま JSON 化したもの（秘密・実 ID は
// 含まない）。意図して変えるときは fixture も更新する。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {commandDefinitions} from '../src/discord/commands.js';
import {buildCommandsJson} from '../src/discord/global/commands.js';
import {EVENT_KINDS} from '../src/domain/types.js';
import {KIND_DEFAULTS} from '../src/domain/store.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(
    join(here, '..', '..', 'tests', 'fixtures', 'command-definitions.json'),
    'utf8',
  ),
) as {
  jaCommands: unknown[];
  globalCommands: unknown[];
  eventKinds: string[];
  kindDefaults: Record<string, boolean>;
};

// 📌 undefined フィールドを落として JSON として比較する
// （fixture は JSON 化そのもの）
const asJson = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v)) as unknown;

test('command definitions: ja slash commands match the snapshot', () => {
  assert.deepEqual(
    asJson(commandDefinitions.map(c => c.toJSON())),
    fixture.jaCommands,
  );
});

test('command definitions: global slash commands match the snapshot', () => {
  assert.deepEqual(asJson(buildCommandsJson()), fixture.globalCommands);
});

test('command definitions: event kinds and subscription defaults match the snapshot', () => {
  assert.deepEqual([...EVENT_KINDS], fixture.eventKinds);
  assert.deepEqual({...KIND_DEFAULTS}, fixture.kindDefaults);
});
