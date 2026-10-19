import { UserError, canonical, commit, guildState } from './store.js';
import { getCurrency } from './settings.js';
import { money } from './format.js';

export { UserError };

/** debtor 目前欠 creditor 多少（分）。負數代表反過來是 creditor 欠 debtor。 */
export function getBalance(guildId, debtorId, creditorId) {
  const { key, sign } = canonical(debtorId, creditorId);
  return (guildState(guildId).balances.get(key)?.amount ?? 0) * sign || 0; // `|| 0` 避免出現 -0
}

/** 產生一筆流水帳紀錄（尚未寫入）；必須在 commit() 的 build 內呼叫，才能保證編號與餘額正確 */
function txRecord({ guildId, debtorId, creditorId, delta, kind, note = null, operatorId, refId = null }) {
  return {
    type: 'tx',
    guild_id: guildId,
    id: guildState(guildId).lastId + 1,
    debtor_id: debtorId,
    creditor_id: creditorId,
    amount: delta,
    kind,
    note,
    operator_id: operatorId,
    balance_after: getBalance(guildId, debtorId, creditorId) + delta || 0,
    ref_id: refId,
    created_at: Date.now(),
  };
}

/** 新增欠款：debtor 欠 creditor 多 amount */
export function addDebt({ guildId, debtorId, creditorId, amount, note, operatorId }) {
  return commit(() => txRecord({ guildId, debtorId, creditorId, delta: amount, kind: 'add', note, operatorId }));
}

/**
 * 檢查還款是否合法。reduceDebt 寫入前一定會再檢查一次；
 * 介面層也可在 deferReply 前先呼叫，讓錯誤直接以私人訊息回覆，不會先公開顯示「思考中」。
 */
export function assertCanReduce(guildId, debtorId, creditorId, amount) {
  const current = getBalance(guildId, debtorId, creditorId);
  if (current <= 0) {
    throw new UserError(`<@${debtorId}> 目前沒有欠 <@${creditorId}> 任何金額。`);
  }
  if (amount > current) {
    throw new UserError(
      `還款金額超過目前欠款（目前欠 ${money(current, getCurrency(guildId))}）。若要全部清償請用「結清」。`,
    );
  }
}

/** 檢查兩人之間是否有帳可以結清，回傳目前餘額 */
export function assertCanSettle(guildId, userId, otherId) {
  const current = getBalance(guildId, userId, otherId);
  if (current === 0) throw new UserError(`<@${userId}> 與 <@${otherId}> 之間沒有未結清的帳。`);
  return current;
}

/** 還款：debtor 欠 creditor 的金額減少 amount（不可超過目前欠款） */
export function reduceDebt({ guildId, debtorId, creditorId, amount, note, operatorId }) {
  return commit(() => {
    assertCanReduce(guildId, debtorId, creditorId, amount);
    return txRecord({ guildId, debtorId, creditorId, delta: -amount, kind: 'reduce', note, operatorId });
  });
}

/** 結清兩人之間的所有欠款（不論方向） */
export function settle({ guildId, userId, otherId, note, operatorId }) {
  return commit(() => {
    const current = assertCanSettle(guildId, userId, otherId);
    const [debtorId, creditorId] = current > 0 ? [userId, otherId] : [otherId, userId];
    return txRecord({ guildId, debtorId, creditorId, delta: -Math.abs(current), kind: 'settle', note, operatorId });
  });
}

/**
 * 撤銷某一筆紀錄：不刪除原紀錄，而是新增一筆金額相反的 void 紀錄並指向原紀錄，保留完整稽核軌跡。
 */
export async function voidTransaction({ guildId, id, operatorId, isAdmin }) {
  const reversal = await commit(() => {
    const original = guildState(guildId).byId.get(id);
    if (!original) throw new UserError(`找不到編號 #${id} 的紀錄。`);
    if (original.kind === 'void') throw new UserError('撤銷紀錄本身無法再被撤銷。');
    if (original.voided_by) throw new UserError(`#${id} 已在 #${original.voided_by} 被撤銷過了。`);
    if (!isAdmin && original.operator_id !== operatorId) {
      throw new UserError('只有原本記這筆帳的人或管理員可以撤銷。');
    }
    return txRecord({
      guildId,
      debtorId: original.debtor_id,
      creditorId: original.creditor_id,
      delta: -original.amount,
      kind: 'void',
      note: `撤銷 #${id}`,
      operatorId,
      refId: id,
    });
  });
  return { original: guildState(guildId).byId.get(id), reversal };
}

export function getTransaction(guildId, id) {
  return guildState(guildId).byId.get(id);
}

/** 目前所有未結清的債務，統一轉成「debtor 欠 creditor 正數金額」的形式，依金額由大到小 */
export function listBalances(guildId) {
  return [...guildState(guildId).balances.values()]
    .filter((b) => b.amount !== 0)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .map((b) =>
      b.amount > 0
        ? { debtorId: b.userA, creditorId: b.userB, amount: b.amount, updatedAt: b.updatedAt }
        : { debtorId: b.userB, creditorId: b.userA, amount: -b.amount, updatedAt: b.updatedAt },
    );
}

/** 查詢流水帳（新到舊）：可篩選某人、或某兩人之間 */
export function history(guildId, { userId, otherId, limit = 10 } = {}) {
  const match = (t) => {
    if (userId && otherId) {
      return (t.debtor_id === userId && t.creditor_id === otherId) || (t.debtor_id === otherId && t.creditor_id === userId);
    }
    if (userId) return t.debtor_id === userId || t.creditor_id === userId;
    return true;
  };
  const out = [];
  const txs = guildState(guildId).txs;
  for (let i = txs.length - 1; i >= 0 && out.length < limit; i--) {
    if (match(txs[i])) out.push(txs[i]);
  }
  return out;
}
