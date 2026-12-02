import { loadFreshRate } from './lib/rate.js';
import { loadRate, saveRate } from './lib/storage.js';

const ALARM = 'fx-refresh';

async function refreshFx() {
  const previous = await loadRate();
  const next = await loadFreshRate(previous);
  await saveRate(next);
}

async function ensureAlarm() {
  const existing = await chrome.alarms.get(ALARM);
  if (!existing) await chrome.alarms.create(ALARM, { periodInMinutes: 60 });
}

async function openCabinet() {
  const url = chrome.runtime.getURL('src/dashboard.html');
  try {
    if (chrome.runtime.getContexts) {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['TAB'],
        documentUrls: [url]
      });
      const tabId = contexts.find((item) => item.tabId != null)?.tabId;
      if (tabId != null) {
        await chrome.tabs.update(tabId, { active: true });
        return;
      }
    }
  } catch {
    // Если уже открытую вкладку найти нельзя, ниже откроется новая.
  }
  await chrome.tabs.create({ url });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  refreshFx();
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  refreshFx();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) refreshFx();
});

chrome.action.onClicked.addListener(() => {
  openCabinet();
});
