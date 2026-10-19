import './env.js';
import { REST, Routes } from 'discord.js';
import { commands } from './commands.js';

const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !CLIENT_ID) {
  console.error('請在 .env 設定 DISCORD_TOKEN 與 CLIENT_ID');
  process.exit(1);
}

const rest = new REST().setToken(DISCORD_TOKEN);
const route = GUILD_ID
  ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID)
  : Routes.applicationCommands(CLIENT_ID);

await rest.put(route, { body: commands });
console.log(GUILD_ID ? `✅ 已註冊指令到伺服器 ${GUILD_ID}` : '✅ 已註冊全域指令（最多可能需要一小時生效）');
