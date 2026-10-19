// 必須最先被 import，讓後續模組讀得到 .env 內的設定
import { fileURLToPath } from 'node:url';

try {
  process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
} catch {
  // 沒有 .env 檔時，直接使用系統環境變數（例如 Render 的 Environment 設定）
}

// 清掉在託管平台貼上 Token 時常見的多餘字元：前後空白、換行、引號、"Bot " 前綴
if (process.env.DISCORD_TOKEN) {
  process.env.DISCORD_TOKEN = process.env.DISCORD_TOKEN.trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .replace(/^Bot\s+/i, '')
    .trim();
}
