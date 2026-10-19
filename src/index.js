import './env.js';
import { Client, Events, GatewayIntentBits, PermissionFlagsBits } from 'discord.js';
import { initStore } from './store.js';
import { listConfiguredGuilds } from './settings.js';
import { refreshSummary } from './summary.js';
import { handleDebtCommand } from './handlers.js';
import { handleComponent } from './panel.js';

const { DISCORD_TOKEN, STORAGE_CHANNEL_ID } = process.env;
if (!DISCORD_TOKEN || !STORAGE_CHANNEL_ID) {
  console.error('缺少 DISCORD_TOKEN 或 STORAGE_CHANNEL_ID，請先複製 .env.example 為 .env 並填入設定。');
  process.exit(1);
}

// 只用斜線指令，不需要讀取訊息內容等特權 Intent（機器人讀取「自己發的」訊息內容不受限制）
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  try {
    const storage = await c.channels.fetch(STORAGE_CHANNEL_ID);
    if (!storage?.isTextBased() || storage.isDMBased()) throw new Error('STORAGE_CHANNEL_ID 不是伺服器文字頻道');
    const needed = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
    ];
    if (!storage.permissionsFor(c.user)?.has(needed)) {
      throw new Error('機器人在儲存頻道缺少「檢視頻道、發送訊息、讀取訊息歷史」權限');
    }
    if (storage.permissionsFor(storage.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) {
      console.warn('⚠️ 儲存頻道對 @everyone 可見，建議設為私人頻道');
    }

    const started = Date.now();
    const count = await initStore(storage, c.user.id);
    console.log(`✅ 已登入 ${c.user.tag}，從 #${storage.name} 載入 ${count} 筆紀錄（${Date.now() - started} ms）`);
  } catch (err) {
    console.error('❌ 無法載入儲存頻道：', err.message);
    process.exit(1);
  }

  // 重新啟動後同步所有常駐總表（也會補回被刪除的總表訊息）
  await Promise.all(listConfiguredGuilds().map((guildId) => refreshSummary(c, guildId)));
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.inGuild()) return;
  if (interaction.isChatInputCommand() && interaction.commandName === 'debt') {
    await handleDebtCommand(interaction);
  } else if (
    (interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) &&
    interaction.customId.startsWith('ledger:')
  ) {
    await handleComponent(interaction);
  }
});

function shutdown() {
  client.destroy();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

client.login(DISCORD_TOKEN);
