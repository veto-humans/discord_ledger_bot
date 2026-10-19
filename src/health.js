// 給 Render Web Service 等託管平台使用的 HTTP 健康檢查端點。
// 只有在設定了 PORT 環境變數時才會啟動（Render 的 Web Service 會自動設定），本機執行時不會開 port。
import http from 'node:http';

/**
 * @param {object} options
 * @param {number} options.port
 * @param {() => object} options.getStatus 回傳目前狀態，需包含 ok 布林值
 */
export function startHealthServer({ port, getStatus }) {
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    if (req.url === '/health') {
      // 機器人與帳本都就緒才回 200，讓平台在斷線時能自動重啟
      const status = getStatus();
      res.writeHead(status.ok ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(status));
      return;
    }
    // 其他路徑一律回 200，給外部監控服務（例如 UptimeRobot）定期戳一下用
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('OK');
  });
  server.listen(port, () => console.log(`🩺 健康檢查端點已啟動：port ${port}，路徑 /health`));
  return server;
}

/**
 * Render 免費方案的 Web Service 在 15 分鐘沒有外部請求時會休眠，休眠中機器人會離線。
 * 設定 KEEP_ALIVE=true 時，每 10 分鐘透過公開網址請求自己一次以保持喚醒。
 */
export function startKeepAlive(publicUrl, intervalMs = 10 * 60 * 1000) {
  const target = new URL('/health', publicUrl).toString();
  const timer = setInterval(() => {
    fetch(target).catch((err) => console.warn('[keep-alive] 請求失敗：', err.message));
  }, intervalMs);
  timer.unref();
  console.log(`⏰ 已啟用保持喚醒：每 ${intervalMs / 60000} 分鐘請求 ${target}`);
}
