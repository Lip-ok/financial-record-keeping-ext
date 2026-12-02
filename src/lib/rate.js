export const RATE_URL = 'https://api.frankfurter.dev/v2/rate/usd/rub';
export const RATE_REFRESH_MS = 60 * 60 * 1000;
export const RATE_STALE_MS = 24 * 60 * 60 * 1000;

export function parseFrankfurterPayload(json) {
  const base = String(json?.base || '').toUpperCase();
  const quote = String(json?.quote || '').toUpperCase();
  const value = Number(json?.rate);
  if (base !== 'USD' || quote !== 'RUB' || !Number.isFinite(value) || value <= 0) {
    throw new Error('В ответе нет курса доллара к рублю');
  }
  const rateDate = typeof json.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(json.date) ? json.date : null;
  return {
    rubPerUsd: Math.round(value * 10000) / 10000,
    rateDate
  };
}

export async function fetchUsdRubRate(fetchImpl = globalThis.fetch, timeoutMs = 8000) {
  if (typeof fetchImpl !== 'function') throw new Error('Сеть недоступна');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(RATE_URL, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`Сервис курса ответил ошибкой ${response.status}`);
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('Не удалось разобрать ответ сервиса курса');
    }
    return parseFrankfurterPayload(json);
  } finally {
    clearTimeout(timer);
  }
}

export function mergeRateFailure(previous, error, attemptedAt = new Date().toISOString()) {
  const message = error?.name === 'AbortError'
    ? 'Превышено время ожидания ответа сервиса курса'
    : (error?.message || 'Не удалось получить курс');
  return {
    rubPerUsd: previous?.rubPerUsd ?? null,
    rateDate: previous?.rateDate || previous?.cbrDate || null,
    fetchedAt: previous?.fetchedAt ?? null,
    lastAttemptAt: attemptedAt,
    lastError: message
  };
}

export function acceptRate(rate, fetchedAt = new Date().toISOString()) {
  return {
    rubPerUsd: rate.rubPerUsd,
    rateDate: rate.rateDate || null,
    fetchedAt,
    lastAttemptAt: fetchedAt,
    lastError: null
  };
}

export async function loadFreshRate(previous, fetchImpl) {
  const fetchedAt = new Date().toISOString();
  try {
    const rate = await fetchUsdRubRate(fetchImpl);
    return acceptRate(rate, fetchedAt);
  } catch (error) {
    return mergeRateFailure(previous, error, fetchedAt);
  }
}

export function isRateStale(rate, now = Date.now()) {
  if (!rate?.rubPerUsd || !rate.fetchedAt) return true;
  const fetched = new Date(rate.fetchedAt).getTime();
  if (Number.isNaN(fetched)) return true;
  return now - fetched > RATE_STALE_MS;
}

export function needsRefresh(rate, now = Date.now()) {
  if (!rate?.rubPerUsd || !rate.fetchedAt || rate.lastError) return true;
  const fetched = new Date(rate.fetchedAt).getTime();
  if (Number.isNaN(fetched)) return true;
  return now - fetched >= RATE_REFRESH_MS;
}
