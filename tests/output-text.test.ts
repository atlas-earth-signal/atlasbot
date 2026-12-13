// ==========================================
// 🧪 出力文面の回帰テスト
// ==========================================
// 📌 実例で問題になった出力（土砂災害「不明不明」・停電戸数の
// 断定・警報の県名重複・道路規制解除のフッター時刻等）と、
// 全種別サンプルで確認した問題の固定
import assert from 'node:assert/strict';
import test from 'node:test';
import {buildNotificationEmbed} from '../src/discord/notify.js';
import {sampleEventForKind, sampleEvents} from '../src/discord/samples.js';
import {
  formatNameList,
  isoToJstLabel,
} from '../src/domain/presentation/common.js';
import {warningAreaLabel} from '../src/domain/presentation/warning.js';
import {powerOutageTotalLabel} from '../src/domain/presentation/power-outage.js';
import {volcanoColor} from '../src/domain/presentation/volcano.js';
import {
  computeMapView,
  fitValueFontSize,
  MAP_H,
  MAP_W,
  PANEL_W,
  projectInView,
} from '../src/render/maps/core.js';
import {createCanvas} from '@napi-rs/canvas';
import {FONT_STACK} from '../src/render/fonts.js';
import type {
  PowerOutageEvent,
  RoadClosureEvent,
  SedimentEvent,
  TornadoEvent,
  WarningEvent,
} from '../src/domain/types.js';

function fieldsOf(
  embed: ReturnType<typeof buildNotificationEmbed>,
): Map<string, string> {
  return new Map((embed.data.fields ?? []).map(f => [f.name, f.value]));
}

test('土砂災害: prefName/cityName が「不明」なら項目を出さず「不明不明」にしない', () => {
  const e = {
    ...sampleEventForKind('sediment'),
    prefName: '不明',
    cityName: '不明',
    cityCode: '',
    reportDatetime: '2026-12-13T14:10:00+09:00',
  } as SedimentEvent;
  const embed = buildNotificationEmbed(e);
  assert.equal(embed.data.title, '土砂災害警戒情報');
  const fields = fieldsOf(embed);
  assert.ok(!fields.has('都道府県'));
  assert.ok(!fields.has('対象市町村'));
  assert.ok(embed.data.description?.includes('特定できていません'));
  assert.ok(!JSON.stringify(embed.data).includes('不明不明'));
});

test('停電: 内訳に未満表記があれば合計を断定しない（岐阜・山口の実例）', () => {
  const gifu = {
    ...sampleEventForKind('power-outage'),
    prefName: '岐阜県',
    municipalities: [
      {
        name: '高山市',
        households: 20,
        householdsLabel: '約20戸',
        lessThan: false,
      },
      {
        name: '郡上市',
        households: 10,
        householdsLabel: '約10戸未満',
        lessThan: true,
      },
    ],
    totalHouseholds: 30,
    totalHouseholdsLabel: '30戸',
  } as PowerOutageEvent;
  assert.equal(powerOutageTotalLabel(gifu), '約30戸未満');
  assert.equal(
    fieldsOf(buildNotificationEmbed(gifu)).get('停電戸数（合計）'),
    '約30戸未満',
  );
  const yamaguchi = {
    ...gifu,
    prefName: '山口県',
    municipalities: [
      {
        name: '下関市',
        households: 10,
        householdsLabel: '約10戸未満',
        lessThan: true,
      },
    ],
    totalHouseholds: 10,
    totalHouseholdsLabel: '10戸',
  } as PowerOutageEvent;
  assert.equal(powerOutageTotalLabel(yamaguchi), '約10戸未満');
  // 📌 未満が無ければ原文のまま
  const plain = {
    ...gifu,
    municipalities: gifu.municipalities.slice(0, 1),
  } as PowerOutageEvent;
  assert.equal(powerOutageTotalLabel(plain), '30戸');
});

test('警報: 区域名が都道府県名で始まる場合は県名を重ねない（島根の実例）', () => {
  assert.equal(warningAreaLabel('島根県', '島根県、隠岐'), '島根県、隠岐');
  assert.equal(warningAreaLabel('島根県', '島根県本土'), '島根県本土');
  assert.equal(warningAreaLabel('群馬県', '南部'), '群馬県 南部');
  const e = {
    ...sampleEventForKind('warning'),
    prefName: '島根県',
    areaName: '島根県、隠岐',
  } as WarningEvent;
  assert.ok(buildNotificationEmbed(e).data.title?.includes('島根県、隠岐'));
  assert.ok(!buildNotificationEmbed(e).data.title?.includes('島根県 島根県'));
});

test('道路規制解除: フッター時刻は規制開始ではなく解除確認の時刻', () => {
  const e = {
    ...sampleEventForKind('road-closure'),
    status: 'lifted',
    prefecture: '高知県',
    startedAt: '2026-12-13T10:00:00+09:00',
    announcedAt: null,
    time: '2026-12-13T10:00:00+09:00',
    updatedAt: '2026-12-13T05:20:00.000Z',
  } as RoadClosureEvent;
  const embed = buildNotificationEmbed(e);
  assert.equal(fieldsOf(embed).get('解除を確認'), '2026/12/13 14:20');
  assert.equal(embed.data.timestamp, '2026-12-13T05:20:00.000Z');
});

test('竜巻: 有効期限の JST 壁時計表記が9時間ずれない', () => {
  assert.equal(isoToJstLabel('2026/12/13 11:00:00'), '2026/12/13 11:00');
  const e = sampleEventForKind('tornado') as TornadoEvent;
  assert.equal(
    fieldsOf(buildNotificationEmbed(e)).get('有効期限'),
    '2099/01/01 11:00',
  );
});

test('火山: 噴火警報・降灰予報の色が灰色に落ちない', () => {
  assert.equal(volcanoColor({category: '噴火警報', level: 2}), 0xef6c00);
  assert.equal(volcanoColor({category: '降灰予報', level: null}), 0xf9a825);
  assert.equal(volcanoColor({category: '解説情報', level: null}), 0x607d8b);
});

test('対象地域の羅列: 重複を落とし、名前の途中で切らず「ほかN件」で示す', () => {
  assert.equal(
    formatNameList(['群馬県', '群馬県', '不明', '埼玉県']),
    '群馬県、埼玉県',
  );
  const many = Array.from({length: 30}, (_, i) => `区域${i}`);
  const text = formatNameList(many, {maxItems: 5});
  assert.ok(text.endsWith('ほか25件'));
  assert.ok(!text.includes('…'));
});

test('全28種別サンプル: 項目値が Discord 上限内・「不明」単独の項目が無い', () => {
  for (const e of sampleEvents(null)) {
    const embed = buildNotificationEmbed(e);
    assert.ok((embed.data.title ?? '').length <= 256, `${e.kind} title`);
    assert.ok(
      (embed.data.description ?? '').length <= 4096,
      `${e.kind} description`,
    );
    for (const f of embed.data.fields ?? []) {
      assert.ok(
        f.value.length <= 1024,
        `${e.kind} field ${f.name}: ${f.value.length}`,
      );
      assert.notEqual(f.value, '不明', `${e.kind} field ${f.name}`);
    }
    assert.ok(!JSON.stringify(embed.data).includes('不明不明'), e.kind);
  }
});

test('停電画角: 小さい最小スパン＋自由原点で対象が中心寄りに大きく映る', () => {
  // 📌 下関市相当の1市区町村（外接矩形の四隅）
  const coords = [
    {lat: 33.95, lon: 130.8},
    {lat: 33.95, lon: 131.1},
    {lat: 34.25, lon: 130.8},
    {lat: 34.25, lon: 131.1},
  ];
  const wide = computeMapView(coords, MAP_W, MAP_H);
  const tight = computeMapView(coords, MAP_W, MAP_H, 256, true, 11, {
    lat: 0.35,
    lon: 0.45,
  });
  assert.ok(tight.zoom >= wide.zoom, `tight=${tight.zoom} wide=${wide.zoom}`);
  const center = projectInView(tight, 34.1, 130.95);
  assert.ok(Math.abs(center.x - MAP_W / 2) < 80, `center x=${center.x}`);
  assert.ok(Math.abs(center.y - MAP_H / 2) < 80, `center y=${center.y}`);
});

test('パネル: 大きい値（約30戸未満）がパネル幅に収まるサイズになる', () => {
  const ctx = createCanvas(8, 8).getContext('2d');
  const size = fitValueFontSize(ctx, '約30戸未満', PANEL_W - 40, 62, 24);
  assert.ok(size < 62);
  ctx.font = `bold ${size}px ${FONT_STACK}`;
  assert.ok(ctx.measureText('約30戸未満').width <= PANEL_W - 40);
});
