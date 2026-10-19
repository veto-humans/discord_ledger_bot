// 以 Discord 私人頻道作為資料庫：每一筆紀錄是一則內容為 JSON 的訊息（只新增、不修改）。
// 啟動時依時間順序讀取頻道內所有訊息，在記憶體中重建帳本狀態。

const SCHEMA_VERSION = 1;
const CODE_BLOCK = /^```json\n([\s\S]*)\n```$/;

let channel = null;
let botUserId = null;
let ready = false;
let queue = Promise.resolve();
const guilds = new Map();

/** 可直接顯示給使用者的錯誤訊息 */
export class UserError extends Error {}

/**
 * 將一對使用者排成固定順序（ID 小者為 userA），確保每對人只有一組餘額。
 * sign = +1 代表 debtor 就是 userA。
 */
export function canonical(debtorId, creditorId) {
  const [userA, userB, sign] =
    BigInt(debtorId) < BigInt(creditorId) ? [debtorId, creditorId, 1] : [creditorId, debtorId, -1];
  return { key: `${userA}:${userB}`, userA, userB, sign };
}

/** 取得（必要時建立）某伺服器的記憶體狀態 */
export function guildState(guildId) {
  let g = guilds.get(guildId);
  if (!g) {
    g = {
      txs: [],            // 依時間排序的流水帳
      byId: new Map(),    // 編號 → 紀錄
      lastId: 0,
      balances: new Map(), // "userA:userB" → { userA, userB, amount, updatedAt }
      settings: { summary_channel_id: null, summary_message_id: null, currency: null },
    };
    guilds.set(guildId, g);
  }
  return g;
}

export function allGuildStates() {
  return guilds;
}

export function isReady() {
  return ready;
}

/** 把一筆紀錄套用到記憶體狀態（載入與寫入共用，確保兩者結果一致） */
function apply(record) {
  const g = guildState(record.guild_id);

  if (record.type === 'settings') {
    for (const key of ['summary_channel_id', 'summary_message_id', 'currency']) {
      if (key in record) g.settings[key] = record[key];
    }
    return g.settings;
  }

  if (record.type === 'tx') {
    if (g.byId.has(record.id)) return g.byId.get(record.id); // 重複的紀錄直接略過
    const { key, userA, userB, sign } = canonical(record.debtor_id, record.creditor_id);
    const balance = g.balances.get(key) ?? { userA, userB, amount: 0, updatedAt: 0 };
    balance.amount += record.amount * sign;
    balance.updatedAt = record.created_at;
    g.balances.set(key, balance);

    // balance_after 以重播結果為準，不依賴訊息內寫的值
    const tx = { ...record, balance_after: balance.amount * sign || 0, voided_by: null };
    g.txs.push(tx);
    g.byId.set(tx.id, tx);
    g.lastId = Math.max(g.lastId, tx.id);
    if (tx.kind === 'void' && tx.ref_id && g.byId.has(tx.ref_id)) {
      g.byId.get(tx.ref_id).voided_by = tx.id;
    }
    return tx;
  }

  return null;
}

function encode(record) {
  return '```json\n' + JSON.stringify(record) + '\n```';
}

function decode(content) {
  const match = CODE_BLOCK.exec(content);
  if (!match) return null;
  try {
    const record = JSON.parse(match[1]);
    return record && typeof record === 'object' && record.guild_id ? record : null;
  } catch {
    return null;
  }
}

/**
 * 連接儲存頻道並重播所有紀錄。
 * @param storageChannel 文字頻道（或測試用的替身物件，需有 send() 與 messages.fetch()）
 * @param selfId 機器人自己的使用者 ID；只採信由機器人發出的訊息，防止他人偽造紀錄
 */
export async function initStore(storageChannel, selfId) {
  channel = storageChannel;
  botUserId = selfId;
  ready = false;
  guilds.clear();

  // 由新到舊分頁讀取（每次 100 則），再依訊息 ID（即時間）排序
  const messages = [];
  let before;
  for (;;) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (batch.size === 0) break;
    messages.push(...batch.values());
    before = batch.lastKey();
    if (batch.size < 100) break;
  }
  messages.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));

  let loaded = 0;
  for (const message of messages) {
    if (message.author.id !== botUserId) continue;
    const record = decode(message.content);
    if (!record) continue;
    if (apply(record)) loaded++;
  }

  ready = true;
  return loaded;
}

/**
 * 寫入一筆紀錄。所有寫入排成單一佇列：
 * build() 讀取目前狀態並產生紀錄（可丟出 UserError 中止）→ 發送到儲存頻道 → 成功後才套用到記憶體。
 * 若訊息發送失敗，記憶體狀態不會改變。
 */
export function commit(build) {
  const run = queue.then(async () => {
    if (!ready) throw new UserError('帳本資料仍在載入中，請稍候再試。');
    const record = { v: SCHEMA_VERSION, ...build() };
    await channel.send({ content: encode(record), allowedMentions: { parse: [] } });
    return apply(record);
  });
  queue = run.catch(() => {});
  return run;
}
