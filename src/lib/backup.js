import { parseRate } from './money.js';
import { normalizeStoredState } from './model.js';

export function serializeBackup(state, rate, now = new Date()) {
  return JSON.stringify({
    format: 'personal-finance-backup',
    formatVersion: 1,
    exportedAt: now.toISOString(),
    state,
    rate: rate?.rubPerUsd
      ? {
          rubPerUsd: rate.rubPerUsd,
          rateDate: rate.rateDate || rate.cbrDate || null,
          fetchedAt: rate.fetchedAt || null
        }
      : null
  }, null, 2);
}

export function parseBackup(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Файл пустой' };
  }
  if (raw.length > 2_000_000) {
    return { ok: false, error: 'Файл слишком большой' };
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Файл не является корректным JSON' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: 'В файле нет данных резервной копии' };
  }
  if (data.format && data.format !== 'personal-finance-backup') {
    return { ok: false, error: 'Этот JSON не является резервной копией «Личных финансов»' };
  }

  const source = data.sections ? data : data.state;
  const normalized = normalizeStoredState(source);
  if (!normalized.ok) return normalized;

  let rate = null;
  if (data.rate != null) {
    const parsedRate = parseRate(data.rate.rubPerUsd);
    if (!parsedRate.ok || parsedRate.value == null) {
      return { ok: false, error: 'В копии повреждён сохранённый курс' };
    }
    rate = {
      rubPerUsd: parsedRate.value,
      rateDate: typeof data.rate.rateDate === 'string'
        ? data.rate.rateDate
        : (typeof data.rate.cbrDate === 'string' ? data.rate.cbrDate : null),
      fetchedAt: typeof data.rate.fetchedAt === 'string' ? data.rate.fetchedAt : null,
      lastAttemptAt: typeof data.rate.fetchedAt === 'string' ? data.rate.fetchedAt : null,
      lastError: null
    };
  }

  return { ok: true, state: normalized.state, rate };
}
