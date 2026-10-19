import { EmbedBuilder } from 'discord.js';
import { listBalances } from './ledger.js';
import { getCurrency, getSettings, saveSettings } from './settings.js';
import { fitLines, money, ts } from './format.js';
import { panelRow } from './views.js';

/** 產生帳本總表 Embed：上半部列出每一筆債務關係，下半部列出每個人的淨額 */
export function buildSummaryEmbed(guildId) {
  const currency = getCurrency(guildId);
  const balances = listBalances(guildId);
  const embed = new EmbedBuilder().setTitle('📒 帳本總表').setColor(0x5865f2).setTimestamp();

  if (balances.length === 0) {
    return embed.setDescription('🎉 目前沒有任何未結清的債務。').setFooter({ text: '點下方按鈕記帳，或使用 /debt add' });
  }

  const net = new Map();
  for (const b of balances) {
    net.set(b.debtorId, (net.get(b.debtorId) ?? 0) - b.amount);
    net.set(b.creditorId, (net.get(b.creditorId) ?? 0) + b.amount);
  }

  const debtLines = balances.map(
    (b) => `<@${b.debtorId}> ➜ <@${b.creditorId}>　**${money(b.amount, currency)}**　· ${ts(b.updatedAt, 'R')}`,
  );
  const netLines = [...net]
    .filter(([, v]) => v !== 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id, v]) =>
      v > 0 ? `🟢 <@${id}>　應收 **${money(v, currency)}**` : `🔴 <@${id}>　應付 **${money(-v, currency)}**`,
    );

  const total = balances.reduce((sum, b) => sum + b.amount, 0);

  return embed
    .setDescription(
      [
        '**💸 債務關係**（欠款人 ➜ 債權人）',
        ...fitLines(debtLines, 2500),
        '',
        '**👤 個人淨額**',
        ...fitLines(netLines, 1400),
      ].join('\n'),
    )
    .setFooter({ text: `未結清 ${balances.length} 筆 · 總額 ${money(total, currency)} · 點下方按鈕記帳或查看我的帳` });
}

// 每個伺服器的更新排成佇列，避免同時多筆異動時重複建立總表訊息
const queues = new Map();

/** 更新（或在不存在時重新發送）常駐總表訊息 */
export function refreshSummary(client, guildId) {
  const next = (queues.get(guildId) ?? Promise.resolve())
    .then(() => doRefresh(client, guildId))
    .catch((err) => {
      console.error(`[summary] 伺服器 ${guildId} 總表更新失敗：`, err.message);
      return false;
    });
  queues.set(guildId, next);
  return next;
}

async function doRefresh(client, guildId) {
  const settings = getSettings(guildId);
  if (!settings.summary_channel_id) return false;

  const channel = await client.channels.fetch(settings.summary_channel_id).catch(() => null);
  if (!channel?.isTextBased()) throw new Error('找不到總表頻道或無法存取');

  const payload = { content: '', embeds: [buildSummaryEmbed(guildId)], components: [panelRow()] };

  if (settings.summary_message_id) {
    const message = await channel.messages.fetch(settings.summary_message_id).catch(() => null);
    if (message) {
      await message.edit(payload);
      return true;
    }
  }

  // 第一次建立，或原訊息被刪掉：重新發送並釘選
  const message = await channel.send(payload);
  await message.pin().catch(() => {}); // 沒有「管理訊息」權限時略過釘選
  await saveSettings(guildId, { summary_message_id: message.id });
  return true;
}
