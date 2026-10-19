// 指令與按鈕介面共用的權限檢查、卡片與按鈕
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, escapeMarkdown,
} from 'discord.js';
import { UserError } from './ledger.js';
import { getSettings } from './settings.js';
import { KIND_ICON, KIND_LABEL, money, signedMoney, ts } from './format.js';

export const COLOR = { add: 0xed4245, reduce: 0x57f287, settle: 0x57f287, void: 0xfee75c, info: 0x5865f2 };

export const isAdmin = (i) => i.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? false;

/** 檢查兩位當事人，並限制一般成員只能記自己參與的帳 */
export function resolveParties(interaction, aUser, bUser) {
  if (aUser.bot || bUser.bot) throw new UserError('不能對機器人記帳。');
  if (aUser.id === bUser.id) throw new UserError('兩位當事人不能是同一人。');
  if (!isAdmin(interaction) && ![aUser.id, bUser.id].includes(interaction.user.id)) {
    throw new UserError('你只能記錄自己參與的帳目（具「管理伺服器」權限者除外）。');
  }
}

/**
 * 異動結果卡片的可見範圍：在常駐總表頻道只給本人看（避免總表頻道被洗版，總表本身會更新），
 * 其他頻道則公開，讓大家都看得到誰記了什麼。
 */
export function resultFlags(interaction) {
  return getSettings(interaction.guildId).summary_channel_id === interaction.channelId
    ? MessageFlags.Ephemeral
    : undefined;
}

/** 某兩人之間的餘額描述 */
export function balanceText(debtorId, creditorId, amount, currency) {
  if (amount === 0) return '已結清 ✅';
  return amount > 0
    ? `<@${debtorId}> 欠 <@${creditorId}> **${money(amount, currency)}**`
    : `<@${creditorId}> 欠 <@${debtorId}> **${money(-amount, currency)}**`;
}

/** 異動成功後回覆的明細卡片 */
export function transactionEmbed(tx, currency) {
  return new EmbedBuilder()
    .setTitle(`${KIND_LABEL[tx.kind]} · #${tx.id}`)
    .setColor(COLOR[tx.kind])
    .addFields(
      { name: '欠款人 ➜ 債權人', value: `<@${tx.debtor_id}> ➜ <@${tx.creditor_id}>`, inline: true },
      { name: '異動金額', value: `**${signedMoney(tx.amount, currency)}**`, inline: true },
      { name: '異動後餘額', value: balanceText(tx.debtor_id, tx.creditor_id, tx.balance_after, currency) },
      { name: '備註', value: tx.note ? escapeMarkdown(tx.note) : '—', inline: true },
      { name: '記錄時間', value: ts(tx.created_at, 'F'), inline: true },
      { name: '記錄者', value: `<@${tx.operator_id}>`, inline: true },
    );
}

export function historyLine(t, currency) {
  const after = t.balance_after === 0 ? '已結清' : `餘 ${money(t.balance_after, currency)}`;
  const note = t.note ? ` · ${escapeMarkdown(t.note)}` : '';
  const line =
    `\`#${t.id}\` ${ts(t.created_at)} ${KIND_ICON[t.kind]} <@${t.debtor_id}>➜<@${t.creditor_id}> ` +
    `**${signedMoney(t.amount, currency)}** → ${after}${note} · 由 <@${t.operator_id}>`;
  return t.voided_by ? `~~${line}~~ *(已於 #${t.voided_by} 撤銷)*` : line;
}

// ---- 操作面板按鈕 ----

export const PANEL_ID = {
  add: 'ledger:open:add',
  repay: 'ledger:open:repay',
  settle: 'ledger:open:settle',
  undo: 'ledger:open:undo',
  mine: 'ledger:open:mine',
};

/** 一排五個操作按鈕；customId 不含狀態，所以機器人重啟後舊訊息上的按鈕仍可使用 */
export function panelRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(PANEL_ID.add).setLabel('新增欠款').setEmoji('➕').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(PANEL_ID.repay).setLabel('還款').setEmoji('➖').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(PANEL_ID.settle).setLabel('結清').setEmoji('✅').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(PANEL_ID.undo).setLabel('撤銷').setEmoji('↩️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(PANEL_ID.mine).setLabel('我的帳').setEmoji('📒').setStyle(ButtonStyle.Secondary),
  );
}

export function panelEmbed() {
  return new EmbedBuilder()
    .setTitle('🧾 帳本操作面板')
    .setColor(COLOR.info)
    .setDescription(
      [
        '➕ **新增欠款**：記下你和某人之間誰欠誰',
        '➖ **還款**：記下還了多少',
        '✅ **結清**：你和某人之間的帳全部歸零',
        '↩️ **撤銷**：撤銷你記錯的紀錄',
        '📒 **我的帳**：查看你和每個人的帳與最近紀錄',
      ].join('\n'),
    )
    .setFooter({ text: '按鈕只能記你自己參與的帳；管理員替他人記帳請使用 /debt 指令' });
}

/** 統一的錯誤回覆：UserError 顯示原因，其他錯誤記錄到終端機 */
export async function replyError(interaction, err) {
  const content = err instanceof UserError ? `⚠️ ${err.message}` : '❌ 發生未預期的錯誤，請稍後再試。';
  if (!(err instanceof UserError)) console.error(err);
  const payload = { content, flags: MessageFlags.Ephemeral };
  if (interaction.deferred && !interaction.replied) {
    // 已 defer 的回覆改成只有本人看得到的錯誤訊息
    await interaction.deleteReply().catch(() => {});
    await interaction.followUp(payload).catch(() => {});
  } else if (interaction.replied) {
    await interaction.followUp(payload).catch(() => {});
  } else {
    await interaction.reply(payload).catch(() => {});
  }
}
