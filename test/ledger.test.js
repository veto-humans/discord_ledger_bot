import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Collection } from 'discord.js';
import { initStore, guildState } from '../src/store.js';
import * as ledger from '../src/ledger.js';
import { getSettings, saveSettings } from '../src/settings.js';
import { money, parseAmount } from '../src/format.js';

const BOT = '999999999999999999';
const G = '100000000000000001';
const A = '200000000000000001'; // 較小的 ID
const B = '900000000000000009';
const C = '1000000000000000000'; // 位數較多，用來確認是用數值而非字串比較

/** 模擬 Discord 文字頻道：send() 存訊息，messages.fetch() 依 Discord 規則由新到舊分頁回傳 */
function fakeChannel() {
  const messages = [];
  let seq = 1000n;
  return {
    messages: {
      async fetch({ limit, before }) {
        const sorted = [...messages].sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
        const page = sorted.filter((m) => !before || BigInt(m.id) < BigInt(before)).slice(0, limit);
        return new Collection(page.map((m) => [m.id, m]));
      },
    },
    async send({ content }) {
      const m = { id: String(seq++), author: { id: BOT }, content };
      messages.push(m);
      return m;
    },
    inject(m) {
      messages.push({ id: String(seq++), ...m });
    },
    messagesList: messages,
  };
}

const channel = fakeChannel();
await initStore(channel, BOT);

test('新增與還款會更新雙向餘額，且每筆寫成一則 JSON 訊息', async () => {
  await ledger.addDebt({ guildId: G, debtorId: B, creditorId: A, amount: 30000, note: '晚餐', operatorId: A });
  assert.equal(ledger.getBalance(G, B, A), 30000);
  assert.equal(ledger.getBalance(G, A, B), -30000);

  const tx = await ledger.reduceDebt({ guildId: G, debtorId: B, creditorId: A, amount: 10000, operatorId: B });
  assert.equal(tx.id, 2);
  assert.equal(tx.amount, -10000);
  assert.equal(tx.balance_after, 20000);

  assert.equal(channel.messagesList.length, 2);
  const record = JSON.parse(channel.messagesList[0].content.replace(/^```json\n|\n```$/g, ''));
  assert.equal(record.note, '晚餐');
  assert.equal(record.v, 1);
});

test('還款超過欠款會被拒絕，且不會寫入任何訊息', async () => {
  const before = channel.messagesList.length;
  await assert.rejects(
    ledger.reduceDebt({ guildId: G, debtorId: B, creditorId: A, amount: 99999, operatorId: B }),
    ledger.UserError,
  );
  assert.equal(ledger.getBalance(G, B, A), 20000);
  assert.equal(channel.messagesList.length, before);
});

test('反向借款會互相抵銷', async () => {
  await ledger.addDebt({ guildId: G, debtorId: A, creditorId: B, amount: 5000, operatorId: A });
  assert.equal(ledger.getBalance(G, B, A), 15000);
});

test('同時送出的多筆寫入會依序處理，編號不重複', async () => {
  const txs = await Promise.all(
    [100, 200, 300].map((amount) => ledger.addDebt({ guildId: G, debtorId: C, creditorId: B, amount, operatorId: B })),
  );
  assert.deepEqual(txs.map((t) => t.id).sort(), [4, 5, 6]);
  assert.equal(ledger.getBalance(G, C, B), 600);
});

test('撤銷會新增反向紀錄並標記原紀錄', async () => {
  const tx = await ledger.addDebt({ guildId: G, debtorId: C, creditorId: A, amount: 12345, operatorId: A });
  await assert.rejects(
    ledger.voidTransaction({ guildId: G, id: tx.id, operatorId: B, isAdmin: false }),
    /只有原本記這筆帳的人/,
  );
  const { original, reversal } = await ledger.voidTransaction({ guildId: G, id: tx.id, operatorId: A, isAdmin: false });
  assert.equal(original.voided_by, reversal.id);
  assert.equal(reversal.amount, -12345);
  assert.equal(ledger.getBalance(G, C, A), 0);
  await assert.rejects(ledger.voidTransaction({ guildId: G, id: tx.id, operatorId: A, isAdmin: true }), /已在/);
});

test('結清後該組餘額歸零，並從總表消失', async () => {
  await ledger.settle({ guildId: G, userId: B, otherId: A, operatorId: A });
  assert.equal(ledger.getBalance(G, A, B), 0);
  assert.deepEqual(
    ledger.listBalances(G).map((b) => [b.debtorId, b.creditorId, b.amount]),
    [[C, B, 600]],
  );
});

test('設定以最後一筆為準', async () => {
  await saveSettings(G, { summary_channel_id: '42', summary_message_id: null, currency: '$' });
  await saveSettings(G, { summary_message_id: '43' });
  assert.deepEqual(getSettings(G), { summary_channel_id: '42', summary_message_id: '43', currency: '$' });
});

test('重新啟動後由頻道重播，狀態完全相同；非機器人或格式錯誤的訊息會被忽略', async () => {
  const snapshot = (g) => ({
    balances: [...g.balances.values()],
    txs: g.txs,
    settings: { ...g.settings },
    lastId: g.lastId,
  });
  const before = structuredClone(snapshot(guildState(G)));

  channel.inject({ author: { id: '123' }, content: '```json\n{"type":"tx","guild_id":"' + G + '","id":99,"amount":1}\n```' });
  channel.inject({ author: { id: BOT }, content: '這不是 JSON' });

  await initStore(channel, BOT);
  assert.deepEqual(snapshot(guildState(G)), before);
});

test('明細依時間倒序，且可篩選兩人之間', () => {
  const rows = ledger.history(G, { userId: A, otherId: B, limit: 25 });
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => [A, B].includes(r.debtor_id) && [A, B].includes(r.creditor_id)));
  assert.ok(rows[0].id > rows.at(-1).id);
});

test('金額格式', () => {
  assert.equal(money(120000, 'NT$'), 'NT$ 1,200');
  assert.equal(money(120050, 'NT$'), 'NT$ 1,200.50');
  assert.equal(money(-5, '$'), '-$ 0.05');
});

test('表單金額解析', () => {
  assert.equal(parseAmount('120'), 12000);
  assert.equal(parseAmount('350.5'), 35050);
  assert.equal(parseAmount(' NT$ 1,200 '), 120000);
  assert.equal(parseAmount('1，200.25'), 120025);
  for (const bad of ['', '0', '-5', 'abc', '1.234', '1e3', '.5', '100000001']) {
    assert.equal(parseAmount(bad), null, bad);
  }
});
