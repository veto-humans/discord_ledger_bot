import './env.js';
import { Client, Events, GatewayIntentBits, PermissionFlagsBits } from 'discord.js';
import { initStore, isReady } from './store.js';
import { startHealthServer, startKeepAlive } from './health.js';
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

if (process.env.PORT) {
  const started = Date.now();
  startHealthServer({
    port: Number(process.env.PORT),
    getStatus: () => {
      const discord = client.isReady();
      const ledger = isReady();
      return { ok: discord && ledger, discord, ledger, uptimeSec: Math.floor((Date.now() - started) / 1000) };
    },
  });
  const publicUrl = process.env.KEEP_ALIVE_URL || process.env.RENDER_EXTERNAL_URL;
  if (process.env.KEEP_ALIVE === 'true') {
    if (publicUrl) startKeepAlive(publicUrl);
    else console.warn('⚠️ KEEP_ALIVE=true 但找不到公開網址，請設定 KEEP_ALIVE_URL');
  }
}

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

client.login(process.env.DISCORD_TOKEN).catch((err) => {
  if (err.code === 'TokenInvalid') {
    const t = process.env.DISCORD_TOKEN;
    console.error(
      [
        '❌ Discord 拒絕了這個 Token（401）。請到 Developer Portal → Bot → Reset Token 取得新的 Token，',
        '   再更新託管平台的 DISCORD_TOKEN 環境變數。注意不要填成 Client Secret、Public Key 或 Application ID。',
        `   目前讀到的 Token：長度 ${t.length}、由 ${t.split('.').length} 段組成（正確的 Bot Token 為 3 段，以 . 分隔）。`,
      ].join('\n'),
    );
  } else {
    console.error('❌ 登入失敗：', err);
  }
  process.exit(1);
});
