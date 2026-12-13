// ==========================================
// 🧪 避難情報のテスト
// ==========================================
// 🏠 避難情報 Embed の形（発令・レベルなし・解除・非公式）と、
// Notifier の通常フローでの配信、購読の既定（未指定は有効）を
// 固定する。地図は付かず、編集方式の対象でもない。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  buildEvacuationEmbed,
  evacuationDistrictLines,
} from '../src/discord/embeds/evacuation.js';
import {
  evacuationColor,
  evacuationLevelLabel,
} from '../src/domain/presentation/evacuation.js';
import {EVACUATION_FOOTER} from '../src/discord/embeds/common.js';
import {
  Notifier,
  type ChannelSender,
  type OutgoingMessage,
} from '../src/discord/notify.js';
import {
  SubscriptionStore,
  kindEnabled,
  type Subscription,
} from '../src/domain/store.js';
import {
  KIND_LABELS,
  SOURCE_LABELS,
  subscribableKinds,
} from '../src/discord/commands.js';
import type {EvacuationDistrict, EvacuationEvent} from '../src/domain/types.js';

const BASE = {
  source: 'evac-portal',
  sources: ['evac-portal'],
  receivedAt: '2026-11-29T00:00:00.000Z',
  updatedAt: '2026-11-29T00:00:00.000Z',
};

function district(over: Partial<EvacuationDistrict> = {}): EvacuationDistrict {
  return {
    name: '国府地区',
    category: '避難指示',
    level: 4,
    status: 'issued',
    issuedAt: '2026/11/29 06:30',
    households: 963,
    people: 1849,
    ...over,
  };
}

function evacuation(over: Partial<EvacuationEvent> = {}): EvacuationEvent {
  return {
    ...BASE,
    kind: 'evacuation',
    key: 'evacuation:12:12219',
    prefCode: '12',
    prefName: '千葉県',
    cityCode: '12219',
    cityName: '市原市',
    status: 'issued',
    maxLevel: 4,
    headline: '令和8年台風第25号',
    announcedAt: '2026/11/29 06:30',
    time: '2026/11/29 06:30',
    districts: [
      district(),
      district({name: '五井地区', households: 120, people: 240}),
    ],
    totalHouseholds: 1083,
    totalPeople: 2089,
    official: true,
    sourceUrl:
      'https://www.bousai.pref.chiba.lg.jp/PUB_VF_Detail_Hinan?pid=xxx',
    ...over,
  } as EvacuationEvent;
}

function field(embed: ReturnType<typeof buildEvacuationEmbed>, name: string) {
  return embed.toJSON().fields?.find(f => f.name === name);
}

test('evacuation Embed: 発令（レベル・地区・世帯数つき）の形', () => {
  const embed = buildEvacuationEmbed(evacuation());
  const json = embed.toJSON();
  assert.equal(json.title, '避難情報 千葉県市原市');
  assert.equal(json.color, 0x8e24aa);
  assert.equal(json.footer?.text, EVACUATION_FOOTER);
  assert.equal(field(embed, '警戒レベル')?.value, 'レベル4 避難指示');
  assert.equal(field(embed, '対象世帯数')?.value, '1,083世帯');
  assert.equal(field(embed, '対象人数')?.value, '2,089人');
  const districts = field(embed, '対象地区（2地区）');
  assert.ok(districts, '対象地区フィールドがある');
  assert.equal(districts.value, '国府地区（避難指示）\n五井地区（避難指示）');
  // 📌 発表内容と発表時刻を分ける形
  assert.equal(field(embed, '発表内容')?.value, '令和8年台風第25号');
  assert.equal(field(embed, '発表時刻')?.value, '2026/11/29 06:30');
  assert.equal(
    field(embed, '出典')?.value,
    '[千葉県防災ポータル](https://www.bousai.pref.chiba.lg.jp/PUB_VF_Detail_Hinan?pid=xxx)',
  );
  assert.ok(json.timestamp, 'Embed タイムスタンプが付く');
});

test('evacuation Embed: 警戒レベルの名称と色', () => {
  assert.equal(evacuationLevelLabel(3), 'レベル3 高齢者等避難');
  assert.equal(evacuationLevelLabel(4), 'レベル4 避難指示');
  assert.equal(evacuationLevelLabel(5), 'レベル5 緊急安全確保');
  assert.equal(evacuationColor({status: 'issued', maxLevel: 3}), 0xd32f2f);
  assert.equal(evacuationColor({status: 'issued', maxLevel: 4}), 0x8e24aa);
  assert.equal(evacuationColor({status: 'issued', maxLevel: 5}), 0x212121);
  assert.equal(evacuationColor({status: 'issued', maxLevel: null}), 0xef6c00);
  assert.equal(evacuationColor({status: 'lifted', maxLevel: null}), 0x78909c);
});

test('evacuation Embed: 地区が多い場合は先頭10件＋ほかN地区に丸める', () => {
  const districts = Array.from({length: 25}, (_, i) =>
    district({name: `地区${i + 1}`}),
  );
  const e = evacuation({districts});
  const lines = evacuationDistrictLines(e);
  assert.equal(lines.length, 10);
  const value =
    field(buildEvacuationEmbed(e), '対象地区（25地区）')?.value ?? '';
  assert.ok(value.endsWith('ほか15地区'));
  assert.ok(value.length <= 1024);
});

test('evacuation Embed: 埼玉の形（地区・レベル・総数なし）では項目を出さない', () => {
  const embed = buildEvacuationEmbed(
    evacuation({
      key: 'evacuation:11:高崎市',
      prefCode: '11',
      prefName: '埼玉県',
      cityCode: '',
      cityName: 'さいたま市大宮区',
      maxLevel: null,
      headline: '',
      announcedAt: '2026/11/29 07:00',
      time: '2026/11/29 07:00',
      districts: [],
      totalHouseholds: null,
      totalPeople: null,
      sourceUrl: 'https://www.pref.saitama.lg.jp/theme/anzen/index.html',
    }),
  );
  const json = embed.toJSON();
  assert.equal(json.title, '避難情報 埼玉県さいたま市大宮区');
  assert.equal(json.color, 0xef6c00);
  assert.equal(field(embed, '警戒レベル'), undefined);
  assert.equal(field(embed, '対象世帯数'), undefined);
  assert.equal(field(embed, '対象人数'), undefined);
  assert.equal(
    json.fields?.some(f => f.name.startsWith('対象地区')),
    false,
  );
  // 📌 見出しが空でも発表日時は「発表」に出る
  assert.equal(field(embed, '発表時刻')?.value, '2026/11/29 07:00');
});

test('evacuation Embed: 解除は解除表記・灰色で、レベル項目を出さない', () => {
  const embed = buildEvacuationEmbed(
    evacuation({
      status: 'lifted',
      maxLevel: null,
      districts: [
        district({status: 'lifted'}),
        district({name: '五井地区', status: 'lifted'}),
      ],
      totalHouseholds: null,
      totalPeople: null,
    }),
  );
  const json = embed.toJSON();
  assert.equal(json.title, '避難情報 解除 千葉県市原市');
  assert.equal(json.color, 0x78909c);
  assert.equal(field(embed, '警戒レベル'), undefined);
  assert.ok(field(embed, '対象地区（2地区）'), '解除対象の地区は出す');
});

test('evacuation Embed: 非公式ソースは Embed 内で明示する', () => {
  const embed = buildEvacuationEmbed(evacuation({official: false}));
  const note = field(embed, '⚠️ 非公式ソース');
  assert.ok(note, '非公式ソースの注意フィールドがある');
  assert.match(note.value, /公式ポータル由来ではありません/);
  const official = buildEvacuationEmbed(evacuation({official: true}));
  assert.equal(field(official, '⚠️ 非公式ソース'), undefined);
});

test('evacuation Embed: 出典ラベルは由来に合わせる（Issue #26）', () => {
  // 📌 公式ポータル由来は「<都道府県>防災ポータル」
  const official = buildEvacuationEmbed(evacuation({official: true}));
  assert.equal(
    field(official, '出典')?.value,
    '[千葉県防災ポータル](https://www.bousai.pref.chiba.lg.jp/PUB_VF_Detail_Hinan?pid=xxx)',
  );
  // 📌 Yahoo 由来（official: false）は媒体名「Yahoo!天気・災害」にし、
  // リンク先も Yahoo の県ページにする
  const yahoo = buildEvacuationEmbed(
    evacuation({
      official: false,
      source: 'evac-yahoo',
      sources: ['evac-yahoo'],
      sourceUrl: 'https://crisis.yahoo.co.jp/evacuation/12/',
    }),
  );
  assert.equal(
    field(yahoo, '出典')?.value,
    '[Yahoo!天気・災害](https://crisis.yahoo.co.jp/evacuation/12/)',
  );
});

// ------------------------------------------
// 📡 Notifier の配信
// ------------------------------------------
class FakeSender implements ChannelSender {
  readonly sends: {channelId: string; message: OutgoingMessage}[] = [];
  readonly edits: {channelId: string; messageId: string}[] = [];
  private seq = 0;

  async send(
    channelId: string,
    message: OutgoingMessage,
  ): Promise<string | null> {
    this.sends.push({channelId, message});
    return `m${++this.seq}`;
  }

  async edit(channelId: string, messageId: string): Promise<void> {
    this.edits.push({channelId, messageId});
  }
}

function makeNotifier(notifyKinds?: Partial<Record<string, boolean>>): {
  notifier: Notifier;
  sender: FakeSender;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-evac-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1', notifyKinds});
  const sender = new FakeSender();
  const notifier = new Notifier(store, sender, undefined, undefined, () =>
    Date.parse('2026-11-29T00:00:00.000Z'),
  );
  return {
    notifier,
    sender,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('Notifier: 避難情報は通常フローで投稿され、編集はしない', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(evacuation(), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.sends[0].channelId, 'c1');
    assert.equal(
      sender.sends[0].message.embed.toJSON().title,
      '避難情報 千葉県市原市',
    );
    assert.equal(sender.sends[0].message.attachment, undefined);
    assert.equal(sender.edits.length, 0);
    // 📌 同じ (key, updatedAt) の再送は重複排除で送らない
    await notifier.handleEvent(evacuation(), {replay: false});
    assert.equal(sender.sends.length, 1);
    // 📌 updatedAt が進んだ更新は新しい投稿として届く
    await notifier.handleEvent(
      evacuation({updatedAt: '2026-11-29T00:05:00.000Z'}),
      {replay: false},
    );
    assert.equal(sender.sends.length, 2);
    // 📌 解除イベントも通常の投稿として1回届く
    await notifier.handleEvent(
      evacuation({
        status: 'lifted',
        maxLevel: null,
        updatedAt: '2026-11-29T01:00:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 3);
    assert.equal(
      sender.sends[2].message.embed.toJSON().title,
      '避難情報 解除 千葉県市原市',
    );
    assert.equal(sender.edits.length, 0);
  } finally {
    cleanup();
  }
});

test('Notifier: 再生分は送らず、種別 OFF の購読には送らない', async () => {
  const replayCase = makeNotifier();
  try {
    await replayCase.notifier.handleEvent(evacuation(), {replay: true});
    assert.equal(replayCase.sender.sends.length, 0);
  } finally {
    replayCase.cleanup();
  }
  const offCase = makeNotifier({evacuation: false});
  try {
    await offCase.notifier.handleEvent(evacuation(), {replay: false});
    assert.equal(offCase.sender.sends.length, 0);
  } finally {
    offCase.cleanup();
  }
});

// ------------------------------------------
// 🗄️ 購読の既定と種別登録
// ------------------------------------------
test('購読: 避難情報が未指定の既存購読では有効（既定 ON）が解決される', () => {
  const sub: Subscription = {
    guildId: 'g',
    channelId: 'c1',
    minScale: 30,
    notifyKinds: {quake: false},
    createdAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
  };
  assert.equal(kindEnabled(sub, 'evacuation'), true);
  const off: Subscription = {...sub, notifyKinds: {evacuation: false}};
  assert.equal(kindEnabled(off, 'evacuation'), false);
});

test('種別登録: subscribe の選択肢とラベルに避難情報がある', () => {
  assert.ok(subscribableKinds().includes('evacuation'));
  assert.equal(subscribableKinds().length, 28);
  assert.equal(KIND_LABELS['evacuation'], '避難情報');
});

test('取り込み経路ラベル: 避難情報の両経路にラベルがある（Issue #26）', () => {
  assert.equal(SOURCE_LABELS['evac-portal'], '自治体防災ポータル');
  assert.equal(SOURCE_LABELS['evac-yahoo'], 'Yahoo!天気・災害');
});
