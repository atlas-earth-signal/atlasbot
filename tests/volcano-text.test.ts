// ==========================================
// 🧪 降灰予報の表の整形（volcano）のテスト
// ==========================================
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildVolcanoEmbed,
  reformatVolcanoText,
} from '../src/discord/embeds/volcano.js';
import type {VolcanoEvent} from '../src/domain/types.js';

const TABLE_TEXT = [
  '降灰予報（定時）',
  '火口からの方向 降灰の距離 小さな噴石の落下範囲',
  '28日15時から18時まで 北東 12km 3km',
  '28日18時から21時まで 北東 9km 2km',
].join('\n');

test('降灰予報の表を1行形式に整形する', () => {
  const out = reformatVolcanoText(TABLE_TEXT);
  assert.ok(out.includes('・28日15時〜18時 北東：降灰 12km／小さな噴石 3km'));
  assert.ok(out.includes('・28日18時〜21時 北東：降灰 9km／小さな噴石 2km'));
});

test('表が無い文はそのまま返す', () => {
  const text = '噴火警報が発表されました。対象市町村では警戒してください。';
  assert.equal(reformatVolcanoText(text), text);
});

test('ヘッダーだけで行が解釈できない場合は原文のまま', () => {
  const text = ['火口からの方向 降灰の距離', '解釈できない行'].join('\n');
  assert.equal(reformatVolcanoText(text), text);
});

test('Embed の対象市町村に火山名の混入を数えない', () => {
  // 📌 旧ATLASの detailAreas は先頭に火山名が混入していた
  const e = {
    kind: 'volcano',
    volcanoName: '阿蘇山',
    category: '降灰予報',
    level: 2,
    levelName: '火口周辺規制',
    areas: ['阿蘇山', '熊本県八代市', '熊本県阿蘇市'],
    reportDatetime: '2026-12-14T02:00:00+09:00',
    headline: '現在、阿蘇山は噴火警戒レベル２（火口周辺規制）です。',
    text: '',
  } as VolcanoEvent;
  const field = buildVolcanoEmbed(e).data.fields?.find(
    f => f.name === '対象市町村',
  );
  assert.equal(field?.value, '熊本県八代市、熊本県阿蘇市');
});
