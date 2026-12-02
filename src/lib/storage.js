export const STATE_KEY = 'financeState';
export const RATE_KEY = 'fxRate';

function chromeArea() {
  try {
    return globalThis.chrome?.storage?.local || null;
  } catch {
    return null;
  }
}

function storageError() {
  try {
    return globalThis.chrome?.runtime?.lastError?.message || '';
  } catch {
    return '';
  }
}

function readLocal(key) {
  if (typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  return JSON.parse(raw);
}

function writeLocal(key, value) {
  if (typeof localStorage === 'undefined') {
    throw new Error('Локальное хранилище недоступно');
  }
  localStorage.setItem(key, JSON.stringify(value));
}

function getItem(key) {
  const area = chromeArea();
  if (!area) return Promise.resolve(readLocal(key));
  return new Promise((resolve, reject) => {
    area.get(key, (items) => {
      const message = storageError();
      if (message) reject(new Error(message));
      else resolve(items?.[key] ?? null);
    });
  });
}

function setItem(key, value) {
  const area = chromeArea();
  if (!area) {
    writeLocal(key, value);
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    area.set({ [key]: value }, () => {
      const message = storageError();
      if (message) reject(new Error(message));
      else resolve();
    });
  });
}

export function loadState() {
  return getItem(STATE_KEY);
}

export function saveState(state) {
  return setItem(STATE_KEY, state);
}

export function loadRate() {
  return getItem(RATE_KEY);
}

export function saveRate(rate) {
  return setItem(RATE_KEY, rate);
}
