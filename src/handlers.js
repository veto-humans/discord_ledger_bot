import { EmbedBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  UserError, addDebt, assertCanReduce, assertCanSettle, getBalance, history, reduceDebt, settle, voidTransaction,
} from './ledger.js';
import { getCurrency, saveSettings } from './settings.js';
import { isReady } from './store.js';
import { buildSummaryEmbed, refreshSummary } from './summary.js';
import { fitLines, toCents } from './format.js';
import {
  COLOR, balanceText, historyLine, isAdmin, panelEmbed, panelRow, replyError, resolveParties, resultFlags,
  transactionEmbed,
} from './views.js';

function readAmount(interaction) {
  const cents = toCents(interaction.options.getNumber('amount', true));
  if (cents <= 0) throw new UserError('金額必須大於 0。');
  return cents;
}

function readNote(interaction) {
  const note = interaction.options.getString('note')?.trim();
  return note || null;
}

// 寫入需要先發訊息到儲存頻道，可能超過 Discord 的 3 秒回應期限，因此異動類指令都先 deferReply
async function afterChange(interaction, tx) {
  await interaction.editReply({ embeds: [transactionEmbed(tx, getCurrency(interaction.guildId))] });
  refreshSummary(interaction.client, interaction.guildId);
}

const subcommands = {
  async add(interaction) {
    const debtor = interaction.options.getUser('debtor', true);
    const creditor = interaction.options.getUser('creditor') ?? interaction.user;
    resolveParties(interaction, debtor, creditor);
    const amount = readAmount(interaction);
    await interaction.deferReply({ flags: resultFlags(interaction) });
    const tx = await addDebt({
      guildId: interaction.guildId,
      debtorId: debtor.id,
      creditorId: creditor.id,
      amount,
      note: readNote(interaction),
      operatorId: interaction.user.id,
    });
    await afterChange(interaction, tx);
  },

  async repay(interaction) {
    const debtor = interaction.options.getUser('debtor', true);
    const creditor = interaction.options.getUser('creditor') ?? interaction.user;
    resolveParties(interaction, debtor, creditor);
    const amount = readAmount(interaction);
    assertCanReduce(interaction.guildId, debtor.id, creditor.id, amount);
    await interaction.deferReply({ flags: resultFlags(interaction) });
    const tx = await reduceDebt({
      guildId: interaction.guildId,
      debtorId: debtor.id,
      creditorId: creditor.id,
      amount,
      note: readNote(interaction),
      operatorId: interaction.user.id,
    });
    await afterChange(interaction, tx);
  },

  async settle(interaction) {
    const user = interaction.options.getUser('user', true);
    const other = interaction.options.getUser('other') ?? interaction.user;
    resolveParties(interaction, user, other);
    assertCanSettle(interaction.guildId, user.id, other.id);
    await interaction.deferReply({ flags: resultFlags(interaction) });
    const tx = await settle({
      guildId: interaction.guildId,
      userId: user.id,
      otherId: other.id,
      note: readNote(interaction),
      operatorId: interaction.user.id,
    });
    await afterChange(interaction, tx);
  },

  async undo(interaction) {
    await interaction.deferReply({ flags: resultFlags(interaction) });
    const { original, reversal } = await voidTransaction({
      guildId: interaction.guildId,
      id: interaction.options.getInteger('id', true),
      operatorId: interaction.user.id,
      isAdmin: isAdmin(interaction),
    });
    const currency = getCurrency(interaction.guildId);
    const embed = transactionEmbed(reversal, currency).setDescription(`已撤銷：\n${historyLine(original, currency)}`);
    await interaction.editReply({ embeds: [embed] });
    refreshSummary(interaction.client, interaction.guildId);
  },

  async history(interaction) {
    const currency = getCurrency(interaction.guildId);
    const user = interaction.options.getUser('user') ?? interaction.user;
    const other = interaction.options.getUser('with');
    const limit = interaction.options.getInteger('limit') ?? 10;
    const rows = history(interaction.guildId, { userId: user.id, otherId: other?.id, limit });

    const header = other
      ? `<@${user.id}> 與 <@${other.id}> 的帳目\n目前：${balanceText(user.id, other.id, getBalance(interaction.guildId, user.id, other.id), currency)}`
      : `<@${user.id}> 相關的帳目`;
    const body = rows.length ? fitLines(rows.map((t) => historyLine(t, currency)), 3600) : ['（尚無紀錄）'];

    const embed = new EmbedBuilder()
      .setTitle('📜 帳目明細')
      .setColor(COLOR.info)
      .setDescription([header, '', ...body].join('\n'))
      .setFooter({ text: `最近 ${rows.length} 筆 · 時間依你的時區顯示 · /debt undo <編號> 可撤銷` });
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async summary(interaction) {
    const isPublic = interaction.options.getBoolean('public') ?? false;
    await interaction.reply({
      embeds: [buildSummaryEmbed(interaction.guildId)],
      flags: isPublic ? undefined : MessageFlags.Ephemeral,
    });
  },

  async panel(interaction) {
    const isPublic = interaction.options.getBoolean('public') ?? false;
    await interaction.reply({
      embeds: [panelEmbed()],
      components: [panelRow()],
      flags: isPublic ? undefined : MessageFlags.Ephemeral,
    });
  },

  async setup(interaction) {
    if (!isAdmin(interaction)) throw new UserError('需要「管理伺服器」權限才能設定。');
    const channel = interaction.options.getChannel('channel', true);
    const currency = interaction.options.getString('currency')?.trim();

    const perms = channel.permissionsFor(interaction.client.user);
    const needed = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
      PermissionFlagsBits.ReadMessageHistory,
    ];
    if (!perms?.has(needed)) {
      throw new UserError(`我在 <#${channel.id}> 缺少權限：需要「檢視頻道、發送訊息、嵌入連結、讀取訊息歷史」。`);
    }

    if (channel.id === process.env.STORAGE_CHANNEL_ID) {
      throw new UserError('總表不能放在資料儲存頻道，請選擇其他頻道。');
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await saveSettings(interaction.guildId, {
      summary_channel_id: channel.id,
      summary_message_id: null, // 換頻道時重新發送一則總表
      ...(currency ? { currency } : {}),
    });
    const ok = await refreshSummary(interaction.client, interaction.guildId);
    await interaction.editReply(
      ok
        ? `✅ 已在 <#${channel.id}> 建立常駐總表（附操作按鈕），之後每次記帳都會自動更新。貨幣：${getCurrency(interaction.guildId)}`
        : '⚠️ 設定已儲存，但總表訊息發送失敗，請檢查機器人權限。',
    );
  },
};

export async function handleDebtCommand(interaction) {
  try {
    if (!isReady()) throw new UserError('帳本資料仍在載入中，請稍候再試。');
    await subcommands[interaction.options.getSubcommand()](interaction);
  } catch (err) {
    await replyError(interaction, err);
  }
}
