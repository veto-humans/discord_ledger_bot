// 按鈕介面：常駐總表與 /debt panel 上的按鈕 → 表單（Modal）或選單 → 寫入帳本
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, LabelBuilder, MessageFlags, ModalBuilder,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} from 'discord.js';
import {
  UserError, addDebt, assertCanReduce, assertCanSettle, getTransaction, history, listBalances, reduceDebt, settle,
  voidTransaction,
} from './ledger.js';
import { getCurrency } from './settings.js';
import { guildState, isReady } from './store.js';
import { refreshSummary } from './summary.js';
import { fitLines, money, parseAmount, shortDate, signedMoney } from './format.js';
import {
  COLOR, PANEL_ID, historyLine, isAdmin, replyError, resolveParties, resultFlags, transactionEmbed,
} from './views.js';

const MODAL_ID = { add: 'ledger:modal:add', repay: 'ledger:modal:repay', settle: 'ledger:modal:settle' };
const UNDO_PICK = 'ledger:undo:pick';
const UNDO_CONFIRM = 'ledger:undo:confirm:'; // 後面接紀錄編號
const UNDO_CANCEL = 'ledger:undo:cancel';

// ---- 表單 ----

function userField(label, description) {
  return new LabelBuilder()
    .setLabel(label)
    .setDescription(description)
    .setUserSelectMenuComponent(
      new UserSelectMenuBuilder().setCustomId('user').setMinValues(1).setMaxValues(1).setRequired(true),
    );
}

function directionField(label, options) {
  return new LabelBuilder().setLabel(label).setStringSelectMenuComponent(
    new StringSelectMenuBuilder()
      .setCustomId('direction')
      .setRequired(true)
      .addOptions(options.map(([value, text], i) => ({ label: text, value, default: i === 0 }))),
  );
}

function amountField(placeholder) {
  return new LabelBuilder().setLabel('金額').setTextInputComponent(
    new TextInputBuilder()
      .setCustomId('amount')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder(placeholder)
      .setRequired(true)
      .setMaxLength(20),
  );
}

function noteField() {
  return new LabelBuilder().setLabel('備註（選填）').setTextInputComponent(
    new TextInputBuilder()
      .setCustomId('note')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('例如：午餐、電影票')
      .setRequired(false)
      .setMaxLength(100),
  );
}

const modals = {
  add: () =>
    new ModalBuilder().setCustomId(MODAL_ID.add).setTitle('新增欠款').addLabelComponents(
      userField('對象', '和誰之間的帳'),
      directionField('誰欠誰', [['they_owe_me', '對方欠我'], ['i_owe_them', '我欠對方']]),
      amountField('例如 120 或 350.5'),
      noteField(),
    ),
  repay: () =>
    new ModalBuilder().setCustomId(MODAL_ID.repay).setTitle('還款').addLabelComponents(
      userField('對象', '和誰之間的帳'),
      directionField('誰還誰', [['they_pay_me', '對方還我'], ['i_pay_them', '我還對方']]),
      amountField('還了多少（不能超過目前欠款）'),
      noteField(),
    ),
  settle: () =>
    new ModalBuilder().setCustomId(MODAL_ID.settle).setTitle('結清').addLabelComponents(
      userField('對象', '和這個人之間的帳會全部歸零'),
      noteField(),
    ),
};

/** 讀取表單共同欄位，並套用和指令相同的檢查 */
function readModal(interaction, { withAmount }) {
  const other = interaction.fields.getSelectedUsers('user', true).first();
  resolveParties(interaction, interaction.user, other);
  const note = interaction.fields.getTextInputValue('note')?.trim() || null;
  if (!withAmount) return { other, note };

  const amount = parseAmount(interaction.fields.getTextInputValue('amount'));
  if (amount === null) throw new UserError('金額格式不正確：請輸入大於 0 的數字，最多兩位小數，例如 120 或 350.5。');
  const [direction] = interaction.fields.getStringSelectValues('direction');
  return { other, note, amount, direction };
}

/** 寫入後回覆明細卡片並更新總表 */
async function finish(interaction, tx) {
  await interaction.editReply({ embeds: [transactionEmbed(tx, getCurrency(interaction.guildId))] });
  refreshSummary(interaction.client, interaction.guildId);
}

const modalHandlers = {
  async [MODAL_ID.add](interaction) {
    const { other, note, amount, direction } = readModal(interaction, { withAmount: true });
    const me = interaction.user.id;
    const [debtorId, creditorId] = direction === 'i_owe_them' ? [me, other.id] : [other.id, me];
    await interaction.deferReply({ flags: resultFlags(interaction) });
    const tx = await addDebt({ guildId: interaction.guildId, debtorId, creditorId, amount, note, operatorId: me });
    await finish(interaction, tx);
  },

  async [MODAL_ID.repay](interaction) {
    const { other, note, amount, direction } = readModal(interaction, { withAmount: true });
    const me = interaction.user.id;
    const [debtorId, creditorId] = direction === 'i_pay_them' ? [me, other.id] : [other.id, me];
    assertCanReduce(interaction.guildId, debtorId, creditorId, amount);
    await interaction.deferReply({ flags: resultFlags(interaction) });
    const tx = await reduceDebt({ guildId: interaction.guildId, debtorId, creditorId, amount, note, operatorId: me });
    await finish(interaction, tx);
  },

  async [MODAL_ID.settle](interaction) {
    const { other, note } = readModal(interaction, { withAmount: false });
    assertCanSettle(interaction.guildId, interaction.user.id, other.id);
    await interaction.deferReply({ flags: resultFlags(interaction) });
    const tx = await settle({
      guildId: interaction.guildId, userId: interaction.user.id, otherId: other.id, note, operatorId: interaction.user.id,
    });
    await finish(interaction, tx);
  },
};

// ---- 撤銷：選單 → 確認 ----

/** 取得成員在伺服器內的顯示名稱（選單文字無法使用 @提及） */
async function displayNames(interaction, ids) {
  const entries = await Promise.all(
    [...new Set(ids)].map(async (id) => {
      const member = await interaction.guild.members.fetch(id).catch(() => null);
      if (member) return [id, member.displayName];
      const user = await interaction.client.users.fetch(id).catch(() => null);
      return [id, user?.displayName ?? '未知成員'];
    }),
  );
  return new Map(entries);
}

const clip = (text, max = 100) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

async function openUndo(interaction) {
  const admin = isAdmin(interaction);
  const candidates = guildState(interaction.guildId)
    .txs.filter((t) => t.kind !== 'void' && !t.voided_by && (admin || t.operator_id === interaction.user.id))
    .slice(-25)
    .reverse();
  if (candidates.length === 0) throw new UserError('沒有可以撤銷的紀錄（只能撤銷自己記的帳）。');

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const currency = getCurrency(interaction.guildId);
  const names = await displayNames(interaction, candidates.flatMap((t) => [t.debtor_id, t.creditor_id]));
  const menu = new StringSelectMenuBuilder()
    .setCustomId(UNDO_PICK)
    .setPlaceholder('選擇要撤銷的紀錄')
    .addOptions(
      candidates.map((t) => ({
        label: clip(`#${t.id} ${names.get(t.debtor_id)} ➜ ${names.get(t.creditor_id)} ${signedMoney(t.amount, currency)}`),
        description: clip([shortDate(t.created_at), t.note].filter(Boolean).join(' · ')),
        value: String(t.id),
      })),
    );
  await interaction.editReply({
    content: admin ? '選擇要撤銷的紀錄（管理員可撤銷任何人的紀錄，顯示最近 25 筆）：' : '選擇要撤銷的紀錄（顯示你最近記的 25 筆）：',
    components: [new ActionRowBuilder().addComponents(menu)],
  });
}

async function pickUndo(interaction) {
  const id = Number(interaction.values[0]);
  const tx = getTransaction(interaction.guildId, id);
  if (!tx) throw new UserError(`找不到編號 #${id} 的紀錄。`);
  const currency = getCurrency(interaction.guildId);
  await interaction.update({
    content: '',
    embeds: [
      new EmbedBuilder()
        .setTitle(`確定要撤銷 #${id}？`)
        .setColor(COLOR.void)
        .setDescription(`${historyLine(tx, currency)}\n\n撤銷會新增一筆金額相反的紀錄來抵銷，原紀錄仍會保留在明細中。`),
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${UNDO_CONFIRM}${id}`).setLabel('確認撤銷').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(UNDO_CANCEL).setLabel('取消').setStyle(ButtonStyle.Secondary),
      ),
    ],
  });
}

async function confirmUndo(interaction) {
  const id = Number(interaction.customId.slice(UNDO_CONFIRM.length));
  await interaction.deferUpdate();
  const { original, reversal } = await voidTransaction({
    guildId: interaction.guildId,
    id,
    operatorId: interaction.user.id,
    isAdmin: isAdmin(interaction),
  });
  const currency = getCurrency(interaction.guildId);
  const card = transactionEmbed(reversal, currency).setDescription(`已撤銷：\n${historyLine(original, currency)}`);
  await interaction.editReply({ content: '', embeds: [card], components: [] });
  // 不在總表頻道時，另外公開一張卡片，和其他異動一樣讓大家看得到
  if (!resultFlags(interaction)) await interaction.followUp({ embeds: [card] }).catch(() => {});
  refreshSummary(interaction.client, interaction.guildId);
}

// ---- 我的帳 ----

async function openMine(interaction) {
  const me = interaction.user.id;
  const currency = getCurrency(interaction.guildId);
  const mine = listBalances(interaction.guildId).filter((b) => b.debtorId === me || b.creditorId === me);
  const net = mine.reduce((sum, b) => sum + (b.creditorId === me ? b.amount : -b.amount), 0);

  const lines = ['**目前往來**'];
  if (mine.length === 0) {
    lines.push('目前和任何人都沒有未結清的帳 🎉');
  } else {
    for (const b of mine) {
      lines.push(
        b.creditorId === me
          ? `🟢 <@${b.debtorId}> 欠你 **${money(b.amount, currency)}**`
          : `🔴 你欠 <@${b.creditorId}> **${money(b.amount, currency)}**`,
      );
    }
    if (net > 0) lines.push(`合計：別人共欠你 **${money(net, currency)}**`);
    else if (net < 0) lines.push(`合計：你共欠別人 **${money(-net, currency)}**`);
    else lines.push('合計：收支相抵');
  }

  const rows = history(interaction.guildId, { userId: me, limit: 10 });
  lines.push('', '**最近 10 筆紀錄**');
  lines.push(...(rows.length ? fitLines(rows.map((t) => historyLine(t, currency)), 2500) : ['（尚無紀錄）']));

  const embed = new EmbedBuilder()
    .setTitle('📒 我的帳')
    .setColor(COLOR.info)
    .setDescription(lines.join('\n'))
    .setFooter({ text: '只有你看得到這則訊息 · 更多紀錄請用 /debt history' });
  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

// ---- 分派 ----

const buttonHandlers = {
  [PANEL_ID.add]: (i) => i.showModal(modals.add()),
  [PANEL_ID.repay]: (i) => i.showModal(modals.repay()),
  [PANEL_ID.settle]: (i) => i.showModal(modals.settle()),
  [PANEL_ID.undo]: openUndo,
  [PANEL_ID.mine]: openMine,
  [UNDO_CANCEL]: (i) => i.update({ content: '已取消，沒有任何變更。', embeds: [], components: [] }),
};

/** 處理所有 customId 以 ledger: 開頭的按鈕、選單與表單 */
export async function handleComponent(interaction) {
  try {
    if (!isReady()) throw new UserError('帳本資料仍在載入中，請稍候再試。');
    const { customId } = interaction;

    if (interaction.isModalSubmit()) return await modalHandlers[customId]?.(interaction);
    if (interaction.isStringSelectMenu() && customId === UNDO_PICK) return await pickUndo(interaction);
    if (interaction.isButton()) {
      if (customId.startsWith(UNDO_CONFIRM)) return await confirmUndo(interaction);
      return await buttonHandlers[customId]?.(interaction);
    }
  } catch (err) {
    await replyError(interaction, err);
  }
}
