import { ChannelType, InteractionContextType, SlashCommandBuilder } from 'discord.js';

const MAX_AMOUNT = 100_000_000;

// 指令名稱使用英文，並提供繁中在地化：Discord 介面語言為繁中的使用者會看到「/帳本 新增」等名稱
export const debtCommand = new SlashCommandBuilder()
  .setName('debt')
  .setNameLocalization('zh-TW', '帳本')
  .setDescription('伺服器帳本：記錄成員之間的欠款')
  .setContexts(InteractionContextType.Guild)

  .addSubcommand((s) =>
    s
      .setName('add')
      .setNameLocalization('zh-TW', '新增')
      .setDescription('新增一筆欠款：欠款人 欠 債權人 多少錢')
      .addUserOption((o) =>
        o.setName('debtor').setNameLocalization('zh-TW', '欠款人').setDescription('欠錢的人').setRequired(true),
      )
      .addNumberOption((o) =>
        o
          .setName('amount')
          .setNameLocalization('zh-TW', '金額')
          .setDescription('金額（最多兩位小數）')
          .setRequired(true)
          .setMinValue(0.01)
          .setMaxValue(MAX_AMOUNT),
      )
      .addUserOption((o) =>
        o.setName('creditor').setNameLocalization('zh-TW', '債權人').setDescription('借出錢的人（預設為你自己）'),
      )
      .addStringOption((o) =>
        o.setName('note').setNameLocalization('zh-TW', '備註').setDescription('例如：午餐、電影票').setMaxLength(100),
      ),
  )

  .addSubcommand((s) =>
    s
      .setName('repay')
      .setNameLocalization('zh-TW', '還款')
      .setDescription('減少一筆欠款：欠款人 還給 債權人 多少錢')
      .addUserOption((o) =>
        o.setName('debtor').setNameLocalization('zh-TW', '欠款人').setDescription('還錢的人').setRequired(true),
      )
      .addNumberOption((o) =>
        o
          .setName('amount')
          .setNameLocalization('zh-TW', '金額')
          .setDescription('還款金額')
          .setRequired(true)
          .setMinValue(0.01)
          .setMaxValue(MAX_AMOUNT),
      )
      .addUserOption((o) =>
        o.setName('creditor').setNameLocalization('zh-TW', '債權人').setDescription('收錢的人（預設為你自己）'),
      )
      .addStringOption((o) =>
        o.setName('note').setNameLocalization('zh-TW', '備註').setDescription('備註').setMaxLength(100),
      ),
  )

  .addSubcommand((s) =>
    s
      .setName('settle')
      .setNameLocalization('zh-TW', '結清')
      .setDescription('一次結清兩人之間的所有欠款')
      .addUserOption((o) =>
        o.setName('user').setNameLocalization('zh-TW', '對象').setDescription('要結清的對象').setRequired(true),
      )
      .addUserOption((o) =>
        o.setName('other').setNameLocalization('zh-TW', '另一方').setDescription('另一方（預設為你自己）'),
      )
      .addStringOption((o) =>
        o.setName('note').setNameLocalization('zh-TW', '備註').setDescription('備註').setMaxLength(100),
      ),
  )

  .addSubcommand((s) =>
    s
      .setName('undo')
      .setNameLocalization('zh-TW', '撤銷')
      .setDescription('撤銷一筆記錯的紀錄（保留稽核軌跡）')
      .addIntegerOption((o) =>
        o.setName('id').setNameLocalization('zh-TW', '編號').setDescription('紀錄編號，例如 12').setRequired(true).setMinValue(1),
      ),
  )

  .addSubcommand((s) =>
    s
      .setName('history')
      .setNameLocalization('zh-TW', '明細')
      .setDescription('查看帳目明細（含每次異動時間與金額）')
      .addUserOption((o) =>
        o.setName('user').setNameLocalization('zh-TW', '對象').setDescription('要查詢的人（預設為你自己）'),
      )
      .addUserOption((o) =>
        o.setName('with').setNameLocalization('zh-TW', '往來對象').setDescription('只看與此人之間的帳'),
      )
      .addIntegerOption((o) =>
        o.setName('limit').setNameLocalization('zh-TW', '筆數').setDescription('顯示筆數（預設 10）').setMinValue(1).setMaxValue(25),
      ),
  )

  .addSubcommand((s) =>
    s
      .setName('summary')
      .setNameLocalization('zh-TW', '總表')
      .setDescription('顯示目前的帳本總表')
      .addBooleanOption((o) =>
        o.setName('public').setNameLocalization('zh-TW', '公開').setDescription('是否公開顯示給頻道所有人（預設僅自己可見）'),
      ),
  )

  .addSubcommand((s) =>
    s
      .setName('panel')
      .setNameLocalization('zh-TW', '面板')
      .setDescription('叫出按鈕操作面板（新增、還款、結清、撤銷、我的帳）')
      .addBooleanOption((o) =>
        o.setName('public').setNameLocalization('zh-TW', '公開').setDescription('是否把面板公開發在頻道（預設僅自己可見）'),
      ),
  )

  .addSubcommand((s) =>
    s
      .setName('setup')
      .setNameLocalization('zh-TW', '設定')
      .setDescription('【管理員】設定常駐總表的頻道與貨幣符號')
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setNameLocalization('zh-TW', '頻道')
          .setDescription('要放置常駐總表的頻道')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      )
      .addStringOption((o) =>
        o.setName('currency').setNameLocalization('zh-TW', '貨幣').setDescription('貨幣符號，例如 NT$、$、¥').setMaxLength(8),
      ),
  );

export const commands = [debtCommand.toJSON()];
