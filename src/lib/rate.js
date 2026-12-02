export const CBR_URL = 'https://www.cbr-xml-daily.ru/daily_json.js';
export const RATE_REFRESH_MS = 60 * 60 * 1000;
export const RATE_STALE_MS = 24 * 60 * 60 * 1000;

export function parseCbrPayload(json) {
  const usd = json?.Valute?.USD;
  const nominal = Number(usd?.Nominal);
  const value = Number(usd?.Value);
  if (!usd || !Number.isFinite(nominal) || nominal <= 0 || !Number.isFinite(value) || value <= 0) {
    throw new Error('В ответе Банка России нет курса доллара');
  }
  return {
    rubPerUsd: Math.round((value / nominal) * 10000) / 10000,
    cbrDate: typeof json.Date === 'string' ? json.Date : null
  };
}

export async function fetchCbrRate(fetchImpl = globalThis.fetch, timeoutMs = 8000) {
  if (typeof fetchImpl !== 'function') throw new Error('Сеть недоступна');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(CBR_URL, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`Сервис курса ответил ошибкой ${response.status}`);
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('Не удалось разобрать ответ Банка России');
    }
    return parseCbrPayload(json);
  } finally {
    clearTimeout(timer);
  }
}

export function mergeRateFailure(previous, error, attemptedAt = new Date().toISOString()) {
  const message = error?.name === 'AbortError'
    ? 'Превышено время ожидания ответа Банка России'
    : (error?.message || 'Не удалось получить курс');
  return {
    rubPerUsd: previous?.rubPerUsd ?? null,
    cbrDate: previous?.cbrDate ?? null,
    fetchedAt: previous?.fetchedAt ?? null,
    lastAttemptAt: attemptedAt,
    lastError: message
  };
}

export function acceptRate(rate, fetchedAt = new Date().toISOString()) {
  return {
    rubPerUsd: rate.rubPerUsd,
    cbrDate: rate.cbrDate,
    fetchedAt,
    lastAttemptAt: fetchedAt,
    lastError: null
  };
}

export async function loadFreshRate(previous, fetchImpl) {
  const fetchedAt = new Date().toISOString();
  try {
    const rate = await fetchCbrRate(fetchImpl);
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
