export const MAX_MONEY = 1_000_000_000_000;

const numberFormat = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const rateFormat = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4
});

const percentFormat = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1
});

const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short'
});

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function roundMoney(value) {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function parseMoney(input, { allowEmpty = false } = {}) {
  if (input == null || input === '') {
    return allowEmpty
      ? { ok: true, value: null }
      : { ok: false, error: 'Введите сумму' };
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0 || input > MAX_MONEY) {
      return { ok: false, error: 'Сумма должна быть числом от нуля до разумного предела' };
    }
    const rounded = roundMoney(input);
    if (Math.abs(input - rounded) > 0.001) {
      return { ok: false, error: 'Сумма должна быть с точностью до копеек' };
    }
    return { ok: true, value: rounded };
  }

  if (typeof input !== 'string') {
    return { ok: false, error: 'Сумма должна быть числом' };
  }

  const normalized = input.trim().replace(/\s|\u00a0/g, '').replace(',', '.');
  if (normalized === '') {
    return allowEmpty
      ? { ok: true, value: null }
      : { ok: false, error: 'Введите сумму' };
  }
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return { ok: false, error: 'Введите неотрицательное число с точностью до копеек' };
  }

  const value = roundMoney(Number(normalized));
  if (value > MAX_MONEY) {
    return { ok: false, error: 'Слишком большая сумма' };
  }
  return { ok: true, value };
}

export function parseName(input) {
  if (typeof input !== 'string' && typeof input !== 'number') {
    return { ok: false, error: 'Введите название' };
  }
  const value = String(input).trim().replace(/\s+/g, ' ');
  if (!value) return { ok: false, error: 'Введите название' };
  if (value.length > 80) return { ok: false, error: 'Название не длиннее 80 символов' };
  return { ok: true, value };
}

export function parseDate(input) {
  const value = String(input ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { ok: false, error: 'Укажите дату' };
  }
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1990 || year > 2100) {
    return { ok: false, error: 'Дата должна быть между 1990 и 2100 годом' };
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return { ok: false, error: 'Такой даты не существует' };
  }
  return { ok: true, value };
}

export function parseComment(input) {
  const value = String(input ?? '').trim().replace(/\s+/g, ' ');
  if (value.length > 300) {
    return { ok: false, error: 'Комментарий не длиннее 300 символов' };
  }
  return { ok: true, value };
}

export function parseCurrency(input) {
  if (input === 'RUB' || input === 'USD') return { ok: true, value: input };
  return { ok: false, error: 'Выберите валюту: рубли или доллары' };
}

export function parseRate(input) {
  if (input == null || input === '') return { ok: true, value: null };
  const normalized = String(input).trim().replace(/\s|\u00a0/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,6})?$/.test(normalized)) {
    return { ok: false, error: 'Курс должен быть положительным числом' };
  }
  const value = Math.round(Number(normalized) * 10000) / 10000;
  if (value <= 0 || value > 100000) {
    return { ok: false, error: 'Курс выглядит нереалистично' };
  }
  return { ok: true, value };
}

export function todayISO(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export function formatNumber(value) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  return numberFormat.format(value);
}

export function formatRate(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return rateFormat.format(value);
}

export function formatSigned(value) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const text = formatNumber(Math.abs(value));
  return value < 0 ? `−${text}` : text;
}

export function formatShare(part, whole) {
  if (!whole) return '—';
  return `${percentFormat.format((part / whole) * 100)} %`;
}

export function formatDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '—';
  const [year, month, day] = isoDate.split('-');
  return `${day}.${month}.${year}`;
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return dateTimeFormat.format(date);
}

export function plural(count, one, few, many) {
  const abs = Math.abs(count) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last > 1 && last < 5) return few;
  if (last === 1) return one;
  return many;
}
