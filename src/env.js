// 必須最先被 import，讓後續模組讀得到 .env 內的設定
import { fileURLToPath } from 'node:url';

try {
  process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
} catch {
  // 沒有 .env 檔時，直接使用系統環境變數
}
