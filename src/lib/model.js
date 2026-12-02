import {
  clone,
  parseComment,
  parseCurrency,
  parseDate,
  parseMoney,
  parseName,
  parseRate,
  roundMoney
} from './money.js';

export const TYPE_LABELS = {
  income: 'Доход',
  expense: 'Расход',
  savings_in: 'Пополнение накоплений',
  savings_out: 'Снятие накоплений'
};

export const SECTION_BY_TYPE = {
  income: 'income',
  expense: 'expenses',
  savings_in: 'assets',
  savings_out: 'assets'
};

export const MONTHS_SHORT = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
export const MONTHS_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

const SECTION_KEYS = ['expenses', 'income', 'assets'];

function category(id, name, amountRub, extra = {}) {
  return {
    id,
    name,
    amountRub,
    amountUsd: null,
    isInvestment: Boolean(extra.isInvestment)
  };
}

export function createEmptyState(displayCurrency = 'RUB') {
  return {
    version: 1,
    settings: { displayCurrency: displayCurrency === 'USD' ? 'USD' : 'RUB' },
    sections: { expenses: [], income: [], assets: [] },
    operations: []
  };
}

export function createSeedState() {
  return {
    version: 1,
    settings: { displayCurrency: 'RUB' },
    sections: {
      expenses: [
        category('exp-rent', 'Квартира', 34500),
        category('exp-fuel', 'Бензин', 4000),
        category('exp-food', 'Питание', 40000),
        category('exp-fun', 'Развлечения', 15000),
        category('exp-phone', 'Телефон', 1000),
        category('exp-net', 'Интернет', 2000),
        category('exp-invest', 'Инвестиции', 50000, { isInvestment: true })
      ],
      income: [
        category('inc-main', 'Постоянный доход', 254000),
        category('inc-extra', 'Дополнительный доход', null),
        category('inc-other', 'Другие поступления', null)
      ],
      assets: [
        category('asset-deposit', 'Вклад', 151517),
        category('asset-gold', 'Золотой счёт', 15163),
        category('asset-cashback', 'Накопительный кешбэк', 15026),
        category('asset-cash', 'Свободные средства', 23000)
      ]
    },
    operations: []
  };
}

export function uid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function sectionTotals(list) {
  let rub = 0;
  let usd = 0;
  for (const item of list) {
    rub += item.amountRub || 0;
    usd += item.amountUsd || 0;
  }
  return { rub: roundMoney(rub), usd: roundMoney(usd) };
}

export function snapshot(state) {
  const income = sectionTotals(state.sections.income);
  const expenses = sectionTotals(state.sections.expenses);
  const assets = sectionTotals(state.sections.assets);
  const investments = sectionTotals(state.sections.expenses.filter((item) => item.isInvestment));
  return {
    income,
    expenses,
    assets,
    investments,
    balance: {
      rub: roundMoney(income.rub - expenses.rub),
      usd: roundMoney(income.usd - expenses.usd)
    }
  };
}

export function approximateTotal(totals, rubPerUsd, target) {
  const rub = totals.rub || 0;
  const usd = totals.usd || 0;
  if (target === 'USD') {
    if (rub === 0) return roundMoney(usd);
    if (!rubPerUsd) return null;
    return roundMoney(usd + rub / rubPerUsd);
  }
  if (usd === 0) return roundMoney(rub);
  if (!rubPerUsd) return null;
  return roundMoney(rub + usd * rubPerUsd);
}

export function periodRange(year, month) {
  const numericYear = Number(year);
  if (!Number.isInteger(numericYear)) return {};
  if (month == null || month === '' || month === 'all') {
    return { from: `${numericYear}-01-01`, to: `${numericYear}-12-31` };
  }
  const numericMonth = Number(month);
  if (!Number.isInteger(numericMonth) || numericMonth < 1 || numericMonth > 12) return {};
  const label = String(numericMonth).padStart(2, '0');
  const lastDay = new Date(Date.UTC(numericYear, numericMonth, 0)).getUTCDate();
  return {
    from: `${numericYear}-${label}-01`,
    to: `${numericYear}-${label}-${String(lastDay).padStart(2, '0')}`
  };
}

function inRange(date, range) {
  if (range.from && date < range.from) return false;
  if (range.to && date > range.to) return false;
  return true;
}

export function savingsDelta(operations, range = {}) {
  let rub = 0;
  let usd = 0;
  for (const operation of operations) {
    if (!inRange(operation.date, range)) continue;
    const sign = operation.type === 'savings_in' ? 1 : operation.type === 'savings_out' ? -1 : 0;
    if (!sign) continue;
    if (operation.currency === 'USD') usd += sign * operation.amount;
    else rub += sign * operation.amount;
  }
  return { rub: roundMoney(rub), usd: roundMoney(usd) };
}

export function periodTotals(state, range = {}) {
  let incomeRub = 0;
  let incomeUsd = 0;
  let expenseRub = 0;
  let expenseUsd = 0;
  let investRub = 0;
  let investUsd = 0;
  const investmentIds = new Set(
    state.sections.expenses.filter((item) => item.isInvestment).map((item) => item.id)
  );

  for (const operation of state.operations) {
    if (!inRange(operation.date, range)) continue;
    const usd = operation.currency === 'USD';
    if (operation.type === 'income') {
      if (usd) incomeUsd += operation.amount;
      else incomeRub += operation.amount;
    } else if (operation.type === 'expense') {
      if (usd) expenseUsd += operation.amount;
      else expenseRub += operation.amount;
      if (investmentIds.has(operation.categoryId)) {
        if (usd) investUsd += operation.amount;
        else investRub += operation.amount;
      }
    }
  }

  return {
    income: { rub: roundMoney(incomeRub), usd: roundMoney(incomeUsd) },
    expenses: { rub: roundMoney(expenseRub), usd: roundMoney(expenseUsd) },
    investments: { rub: roundMoney(investRub), usd: roundMoney(investUsd) },
    balance: {
      rub: roundMoney(incomeRub - expenseRub),
      usd: roundMoney(incomeUsd - expenseUsd)
    }
  };
}

function convertAmount(operation, mode, fallbackRate) {
  if (mode === 'NATIVE_RUB') {
    return operation.currency === 'RUB' ? { value: operation.amount } : { skip: true };
  }
  if (mode === 'NATIVE_USD') {
    return operation.currency === 'USD' ? { value: operation.amount } : { skip: true };
  }
  const target = mode === 'APPROX_USD' ? 'USD' : 'RUB';
  if (operation.currency === target) return { value: operation.amount };
  const rate = operation.rateAtTime || fallbackRate;
  if (!rate) return { missingRate: true };
  return { value: target === 'RUB' ? operation.amount * rate : operation.amount / rate };
}

export function monthlyFlow(operations, year, mode, fallbackRate) {
  const income = Array(12).fill(0);
  const expense = Array(12).fill(0);
  let missingRate = 0;
  const prefix = `${year}-`;
  for (const operation of operations) {
    if (!operation.date.startsWith(prefix)) continue;
    if (operation.type !== 'income' && operation.type !== 'expense') continue;
    const converted = convertAmount(operation, mode, fallbackRate);
    if (converted.skip) continue;
    if (converted.missingRate) {
      missingRate += 1;
      continue;
    }
    const month = Number(operation.date.slice(5, 7)) - 1;
    if (operation.type === 'income') income[month] = roundMoney(income[month] + converted.value);
    else expense[month] = roundMoney(expense[month] + converted.value);
  }
  return { income, expense, missingRate };
}

export function savingsSeries(operations, year, mode, fallbackRate) {
  const net = Array(12).fill(0);
  let missingRate = 0;
  const prefix = `${year}-`;
  for (const operation of operations) {
    if (!operation.date.startsWith(prefix)) continue;
    const sign = operation.type === 'savings_in' ? 1 : operation.type === 'savings_out' ? -1 : 0;
    if (!sign) continue;
    const converted = convertAmount(operation, mode, fallbackRate);
    if (converted.skip) continue;
    if (converted.missingRate) {
      missingRate += 1;
      continue;
    }
    const month = Number(operation.date.slice(5, 7)) - 1;
    net[month] = roundMoney(net[month] + sign * converted.value);
  }
  let running = 0;
  const cumulative = net.map((value) => {
    running = roundMoney(running + value);
    return running;
  });
  return { net, cumulative, missingRate };
}

export function balanceSlices(categories, currency) {
  return categories
    .map((item) => ({
      id: item.id,
      label: item.name,
      value: currency === 'USD' ? item.amountUsd || 0 : item.amountRub || 0
    }))
    .filter((item) => item.value > 0);
}

export function convertedSlices(categories, mode, rubPerUsd) {
  const slices = [];
  let missingRate = false;
  for (const item of categories) {
    const rub = item.amountRub || 0;
    const usd = item.amountUsd || 0;
    let value = 0;
    if (mode === 'NATIVE_RUB') value = rub;
    else if (mode === 'NATIVE_USD') value = usd;
    else if (mode === 'APPROX_USD') {
      if (rub > 0 && !rubPerUsd) missingRate = true;
      value = usd + (rubPerUsd ? rub / rubPerUsd : 0);
    } else {
      if (usd > 0 && !rubPerUsd) missingRate = true;
      value = rub + usd * (rubPerUsd || 0);
    }
    value = roundMoney(value);
    if (value > 0) slices.push({ id: item.id, label: item.name, value });
  }
  return { slices, missingRate };
}

export function operationSlices(operations, range, mode, fallbackRate) {
  const groups = new Map();
  let missingRate = 0;
  for (const operation of operations) {
    if (operation.type !== 'expense' || !inRange(operation.date, range)) continue;
    const converted = convertAmount(operation, mode, fallbackRate);
    if (converted.skip) continue;
    if (converted.missingRate) {
      missingRate += 1;
      continue;
    }
    groups.set(operation.categoryName, roundMoney((groups.get(operation.categoryName) || 0) + converted.value));
  }
  return {
    slices: [...groups.entries()]
      .filter(([, value]) => value > 0)
      .map(([label, value]) => ({ label, value })),
    missingRate
  };
}

export function parseOperationInput(input) {
  const date = parseDate(input?.date);
  if (!date.ok) return date;
  if (!Object.prototype.hasOwnProperty.call(TYPE_LABELS, input?.type)) {
    return { ok: false, error: 'Выберите тип операции' };
  }
  const name = parseName(input?.categoryName);
  if (!name.ok) return { ok: false, error: 'Выберите или введите категорию' };
  const comment = parseComment(input?.comment);
  if (!comment.ok) return comment;
  const currency = parseCurrency(input?.currency);
  if (!currency.ok) return currency;
  const amount = parseMoney(input?.amount);
  if (!amount.ok) return amount;
  if (amount.value <= 0) {
    return { ok: false, error: 'Сумма операции должна быть больше нуля' };
  }
  const rate = parseRate(input?.rateAtTime);
  if (!rate.ok) return rate;
  if (input?.id != null && typeof input.id !== 'string') {
    return { ok: false, error: 'Некорректный идентификатор операции' };
  }
  return {
    ok: true,
    value: {
      id: input.id || uid(),
      date: date.value,
      type: input.type,
      categoryId: typeof input.categoryId === 'string' && input.categoryId ? input.categoryId : null,
      categoryName: name.value,
      comment: comment.value,
      currency: currency.value,
      amount: amount.value,
      rateAtTime: rate.value,
      createdAt: typeof input.createdAt === 'string' ? input.createdAt : new Date().toISOString(),
      updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : null
    }
  };
}

function negativeMessage(category, operation) {
  const name = category?.name || operation.categoryName;
  if (operation.type === 'savings_out') {
    return `Недостаточно средств в активе «${name}». Снятие не должно делать сумму отрицательной.`;
  }
  return `Операция сделала бы сумму категории «${name}» отрицательной. Сначала скорректируйте остаток в таблице.`;
}

function applyTo(state, operation, direction) {
  const section = SECTION_BY_TYPE[operation.type];
  if (!section) return { ok: false, error: 'Неизвестный тип операции' };
  const list = state.sections[section];
  let category = operation.categoryId
    ? list.find((item) => item.id === operation.categoryId)
    : null;
  if (!category) {
    category = list.find((item) => item.name.toLowerCase() === operation.categoryName.toLowerCase());
  }

  const field = operation.currency === 'USD' ? 'amountUsd' : 'amountRub';
  const sign = operation.type === 'savings_out' ? -1 : 1;
  const current = category ? Number(category[field] || 0) : 0;
  const nextAmount = roundMoney(current + direction * sign * operation.amount);
  if (nextAmount < 0) return { ok: false, error: negativeMessage(category, operation) };

  if (!category) {
    if (direction < 0) {
      return { ok: false, error: `Категория «${operation.categoryName}» не найдена` };
    }
    category = {
      id: operation.categoryId || uid(),
      name: operation.categoryName,
      amountRub: null,
      amountUsd: null,
      isInvestment: false
    };
    list.push(category);
  }

  operation.categoryId = category.id;
  category[field] = nextAmount;
  return { ok: true };
}

export function addOperation(state, input) {
  const parsed = parseOperationInput(input);
  if (!parsed.ok) return parsed;
  const next = clone(state);
  const operation = parsed.value;
  const applied = applyTo(next, operation, 1);
  if (!applied.ok) return applied;
  next.operations.push(operation);
  return { ok: true, state: next };
}

export function updateOperation(state, id, input) {
  const next = clone(state);
  const index = next.operations.findIndex((item) => item.id === id);
  if (index < 0) return { ok: false, error: 'Операция не найдена' };
  const previous = next.operations[index];
  const parsed = parseOperationInput({
    ...input,
    id,
    createdAt: previous.createdAt,
    updatedAt: new Date().toISOString()
  });
  if (!parsed.ok) return parsed;
  const reverted = applyTo(next, clone(previous), -1);
  if (!reverted.ok) return reverted;
  const applied = applyTo(next, parsed.value, 1);
  if (!applied.ok) return applied;
  next.operations[index] = parsed.value;
  return { ok: true, state: next };
}

export function deleteOperation(state, id) {
  const next = clone(state);
  const index = next.operations.findIndex((item) => item.id === id);
  if (index < 0) return { ok: false, error: 'Операция не найдена' };
  const reverted = applyTo(next, clone(next.operations[index]), -1);
  if (!reverted.ok) return reverted;
  next.operations.splice(index, 1);
  return { ok: true, state: next };
}

export function addCategory(state, section, input) {
  if (!SECTION_KEYS.includes(section)) return { ok: false, error: 'Неизвестный раздел' };
  const name = parseName(input?.name);
  if (!name.ok) return name;
  const rub = parseMoney(input?.amountRub, { allowEmpty: true });
  if (!rub.ok) return rub;
  const usd = parseMoney(input?.amountUsd, { allowEmpty: true });
  if (!usd.ok) return usd;
  const next = clone(state);
  const list = next.sections[section];
  if (list.some((item) => item.name.toLowerCase() === name.value.toLowerCase())) {
    return { ok: false, error: 'Такая категория уже есть в этом разделе' };
  }
  list.push({
    id: uid(),
    name: name.value,
    amountRub: rub.value,
    amountUsd: usd.value,
    isInvestment: section === 'expenses' && Boolean(input?.isInvestment)
  });
  return { ok: true, state: next };
}

export function patchCategory(state, section, id, patch) {
  if (!SECTION_KEYS.includes(section)) return { ok: false, error: 'Неизвестный раздел' };
  const next = clone(state);
  const category = next.sections[section].find((item) => item.id === id);
  if (!category) return { ok: false, error: 'Категория не найдена' };

  if (patch.name != null) {
    const name = parseName(patch.name);
    if (!name.ok) return name;
    const duplicate = next.sections[section].some(
      (item) => item.id !== id && item.name.toLowerCase() === name.value.toLowerCase()
    );
    if (duplicate) return { ok: false, error: 'Такая категория уже есть в этом разделе' };
    category.name = name.value;
    for (const operation of next.operations) {
      if (operation.categoryId === id) operation.categoryName = name.value;
    }
  }

  if ('amountRub' in patch) {
    const amount = parseMoney(patch.amountRub, { allowEmpty: true });
    if (!amount.ok) return amount;
    category.amountRub = amount.value;
  }
  if ('amountUsd' in patch) {
    const amount = parseMoney(patch.amountUsd, { allowEmpty: true });
    if (!amount.ok) return amount;
    category.amountUsd = amount.value;
  }
  if ('isInvestment' in patch && section === 'expenses') {
    category.isInvestment = Boolean(patch.isInvestment);
  }
  return { ok: true, state: next };
}

export function deleteCategory(state, section, id) {
  if (!SECTION_KEYS.includes(section)) return { ok: false, error: 'Неизвестный раздел' };
  const category = state.sections[section].find((item) => item.id === id);
  if (!category) return { ok: false, error: 'Категория не найдена' };
  const used = state.operations.some((operation) => {
    if (operation.categoryId === id) return true;
    return operation.categoryId == null
      && operation.categoryName === category.name
      && SECTION_BY_TYPE[operation.type] === section;
  });
  if (used) {
    return {
      ok: false,
      error: 'Сначала удалите или измените операции этой категории. Так сумма не будет учтена дважды и не потеряется из истории.'
    };
  }
  const next = clone(state);
  next.sections[section] = next.sections[section].filter((item) => item.id !== id);
  return { ok: true, state: next };
}

export function filterOperations(operations, query = {}) {
  const text = String(query.text || '').trim().toLowerCase();
  return operations.filter((operation) => {
    if (query.type && query.type !== 'all' && operation.type !== query.type) return false;
    if (query.currency && query.currency !== 'all' && operation.currency !== query.currency) return false;
    if (query.category && query.category !== 'all' && operation.categoryName !== query.category) return false;
    if (query.from && operation.date < query.from) return false;
    if (query.to && operation.date > query.to) return false;
    if (!text) return true;
    const haystack = [
      operation.categoryName,
      operation.comment,
      operation.amount,
      TYPE_LABELS[operation.type],
      operation.currency
    ].join(' ').toLowerCase();
    return haystack.includes(text);
  });
}

function sortValue(operation, rubPerUsd) {
  if (operation.currency === 'RUB') return operation.amount;
  const rate = operation.rateAtTime || rubPerUsd;
  return rate ? operation.amount * rate : operation.amount;
}

export function sortOperations(operations, key = 'date', direction = 'desc', rubPerUsd = null) {
  const sign = direction === 'asc' ? 1 : -1;
  return [...operations].sort((left, right) => {
    let compare = 0;
    if (key === 'amount') compare = sortValue(left, rubPerUsd) - sortValue(right, rubPerUsd);
    else compare = left.date < right.date ? -1 : left.date > right.date ? 1 : 0;
    if (compare === 0) {
      compare = left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0;
    }
    return compare * sign;
  });
}

function readCategory(row, section) {
  const name = parseName(row?.name);
  if (!name.ok) return { ok: false, error: `Категория: ${name.error}` };
  if (typeof row.id !== 'string' || !row.id) {
    return { ok: false, error: `У категории «${name.value}» нет идентификатора` };
  }
  const rub = parseMoney(row.amountRub ?? null, { allowEmpty: true });
  if (!rub.ok) return { ok: false, error: `«${name.value}»: ${rub.error}` };
  const usd = parseMoney(row.amountUsd ?? null, { allowEmpty: true });
  if (!usd.ok) return { ok: false, error: `«${name.value}»: ${usd.error}` };
  return {
    ok: true,
    value: {
      id: row.id,
      name: name.value,
      amountRub: rub.value,
      amountUsd: usd.value,
      isInvestment: section === 'expenses' && Boolean(row.isInvestment)
    }
  };
}

export function normalizeStoredState(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Сохранённые данные имеют неизвестный формат' };
  }
  if (input.version != null && input.version !== 1) {
    return { ok: false, error: 'Эта версия данных не поддерживается' };
  }
  if (!input.sections || typeof input.sections !== 'object') {
    return { ok: false, error: 'В данных нет разделов доходов, расходов и накоплений' };
  }

  const sections = {};
  for (const key of SECTION_KEYS) {
    if (!Array.isArray(input.sections[key])) {
      return { ok: false, error: 'В данных нет разделов доходов, расходов и накоплений' };
    }
    const names = new Set();
    const ids = new Set();
    sections[key] = [];
    for (const row of input.sections[key]) {
      const parsed = readCategory(row, key);
      if (!parsed.ok) return parsed;
      const marker = parsed.value.name.toLowerCase();
      if (names.has(marker)) {
        return { ok: false, error: `Повторяется категория «${parsed.value.name}»` };
      }
      if (ids.has(parsed.value.id)) {
        return { ok: false, error: `Повторяется идентификатор категории «${parsed.value.name}»` };
      }
      names.add(marker);
      ids.add(parsed.value.id);
      sections[key].push(parsed.value);
    }
  }

  if (!Array.isArray(input.operations)) {
    return { ok: false, error: 'В данных нет списка операций' };
  }
  const operationIds = new Set();
  const operations = [];
  for (const row of input.operations) {
    const parsed = parseOperationInput(row);
    if (!parsed.ok) return { ok: false, error: `Операция: ${parsed.error}` };
    if (operationIds.has(parsed.value.id)) {
      return { ok: false, error: 'В данных повторяется операция' };
    }
    operationIds.add(parsed.value.id);
    operations.push(parsed.value);
  }

  return {
    ok: true,
    state: {
      version: 1,
      settings: { displayCurrency: input.settings?.displayCurrency === 'USD' ? 'USD' : 'RUB' },
      sections,
      operations
    }
  };
}
