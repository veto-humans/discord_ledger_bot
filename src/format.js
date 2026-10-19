/** 使用者輸入的金額（可含兩位小數）→ 以「分」計的整數 */
export function toCents(value) {
  return Math.round(value * 100);
}

export const MAX_AMOUNT = 100_000_000;

/** 表單輸入的金額文字（可含千分位逗號、貨幣符號、兩位小數）→ 分；格式不合或超出範圍回傳 null */
export function parseAmount(text) {
  const cleaned = String(text).replace(/[,，\s]/g, '').replace(/^[^\d.-]+/, ''); // 去掉開頭的貨幣符號，但保留負號讓它被判為無效
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = toCents(Number(cleaned));
  return cents > 0 && cents <= MAX_AMOUNT * 100 ? cents : null;
}

/** 選單等不支援 Discord 時間戳記的地方使用的簡短日期，例：10/19 14:05 */
export function shortDate(ms) {
  const options = { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false };
  try {
    return new Date(ms).toLocaleString('zh-TW', { ...options, timeZone: process.env.TIMEZONE || 'Asia/Taipei' });
  } catch {
    return new Date(ms).toLocaleString('zh-TW', options); // TIMEZONE 設定錯誤時退回系統時區
  }
}

/** 以「分」計的整數 → 顯示字串，例：120050 → "NT$ 1,200.50"，120000 → "NT$ 1,200" */
export function money(cents, currency) {
  const abs = Math.abs(cents);
  const whole = Math.trunc(abs / 100).toLocaleString('en-US');
  const frac = abs % 100;
  const sign = cents < 0 ? '-' : '';
  return `${sign}${currency} ${whole}${frac ? `.${String(frac).padStart(2, '0')}` : ''}`;
}

/** 帶正負號的金額，例：+NT$ 100 / -NT$ 100 */
export function signedMoney(cents, currency) {
  return (cents > 0 ? '+' : '') + money(cents, currency);
}

/** Discord 時間戳記，會依觀看者的時區自動顯示。style: f=日期時間, F=完整, R=相對時間 */
export function ts(ms, style = 'f') {
  return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

export const KIND_LABEL = {
  add: '➕ 新增欠款',
  reduce: '➖ 還款',
  settle: '✅ 結清',
  void: '↩️ 撤銷',
};

export const KIND_ICON = { add: '➕', reduce: '➖', settle: '✅', void: '↩️' };

/** 在字數預算內盡量放入多行，超過時以「…以及其他 N 筆」收尾（Embed 描述上限 4096 字） */
export function fitLines(lines, budget) {
  const out = [];
  let used = 0;
  for (let i = 0; i < lines.length; i++) {
    if (used + lines[i].length + 1 > budget) {
      out.push(`…以及其他 ${lines.length - i} 筆`);
      break;
    }
    out.push(lines[i]);
    used += lines[i].length + 1;
  }
  return out;
}
