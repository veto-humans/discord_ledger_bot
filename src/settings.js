import { allGuildStates, commit, guildState } from './store.js';

export function getSettings(guildId) {
  return guildState(guildId).settings;
}

/** 設定變更也是一筆紀錄寫進儲存頻道，重播時以最後一筆為準 */
export function saveSettings(guildId, patch) {
  return commit(() => ({ type: 'settings', guild_id: guildId, ...patch, updated_at: Date.now() }));
}

export function getCurrency(guildId) {
  return getSettings(guildId).currency || process.env.DEFAULT_CURRENCY || 'NT$';
}

export function listConfiguredGuilds() {
  return [...allGuildStates()]
    .filter(([, g]) => g.settings.summary_channel_id)
    .map(([guildId]) => guildId);
}
