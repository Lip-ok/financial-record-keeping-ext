import { parseBackup, serializeBackup } from './lib/backup.js';
import { mountBarChart, mountDonut, mountLineChart } from './lib/charts.js';
import { operationsToCsv, reportToCsv } from './lib/csv.js';
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatRate,
  formatShare,
  formatSigned,
  parseMoney,
  roundMoney,
  plural,
  todayISO
} from './lib/money.js';
import {
  MONTHS_FULL,
  MONTHS_SHORT,
  SECTION_BY_TYPE,
  TYPE_LABELS,
  addCategory,
  addOperation,
  approximateTotal,
  balanceSlices,
  convertedSlices,
  createEmptyState,
  deleteCategory,
  deleteOperation,
  filterOperations,
  monthlyFlow,
  normalizeStoredState,
  operationSlices,
  patchCategory,
  periodRange,
  periodTotals,
  savingsDelta,
  savingsSeries,
  sectionTotals,
  snapshot,
  sortOperations,
  updateOperation
} from './lib/model.js';
import { isRateStale, loadFreshRate, needsRefresh } from './lib/rate.js';
import { RATE_KEY, loadRate, loadState, saveRate, saveState } from './lib/storage.js';

const VIEWS = ['overview', 'operations', 'analytics', 'data'];
const SECTIONS = ['expenses', 'income', 'assets'];
const PALETTE = ['#ff7a70', '#e7a15a', '#e6c36a', '#3ecf8e', '#5ec8d8', '#8eb6ff', '#c4a6ff', '#f09ac4', '#9ad7b2', '#d7c4a3'];
const HINTS = {
  expense: 'Сумма увеличит выбранную статью расходов. На доходы и накопления это не влияет.',
  income: 'Сумма увеличит выбранный источник дохода. Это не пополнение накоплений.',
  savings_in: 'Деньги переходят в выбранный актив. Доход и расход не изменятся.',
  savings_out: 'Сумма уменьшит выбранный актив и не станет новым доходом.'
};
const CHART_NOTES = {
  NATIVE_RUB: 'На графике только суммы в рублях. Доллары не смешиваются с ними.',
  NATIVE_USD: 'На графике только суммы в долларах.',
  APPROX_RUB: 'Ориентир в рублях: другая валюта пересчитана по курсу операции или по текущему курсу. Исходные суммы не менялись.',
  APPROX_USD: 'Ориентир в долларах: другая валюта пересчитана по курсу операции или по текущему курсу. Исходные суммы не менялись.'
};

const state = {
  data: createEmptyState(),
  rate: null,
  blocked: false,
  rateLoading: false,
  view: 'overview',
  structureMode: 'balances',
  sortKey: 'date',
  sortDir: 'desc',
  editingId: null,
  year: new Date().getFullYear(),
  month: 'all'
};

let preview = null;
let saveTimer = 0;
let confirmResolver = null;

function $(id) {
  return document.getElementById(id);
}

function toast(message, isError = false) {
  const host = $('toasts');
  const node = document.createElement('div');
  node.className = isError ? 'toast is-error' : 'toast';
  node.textContent = message;
  host.append(node);
  while (host.children.length > 3) host.firstElementChild.remove();
  setTimeout(() => node.remove(), 3400);
}

function markSaved() {
  const time = new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date());
  $('save-status').textContent = `Сохранено в ${time}`;
}

function scheduleSave() {
  if (state.blocked) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => persist(false), 250);
}

async function persist(announce) {
  if (state.blocked) return;
  try {
    await saveState(state.data);
    markSaved();
    if (announce) toast('Сохранено');
  } catch (error) {
    toast(`Не удалось сохранить данные: ${error.message}`, true);
  }
}

function guard() {
  if (!state.blocked) return false;
  toast('Автосохранение остановлено, пока данные в хранилище не приведены в порядок.', true);
  return true;
}

function moneyToInput(value) {
  if (value == null) return '';
  return String(value).replace('.', ',');
}

function rowId(input) {
  return input.closest('tr')?.dataset.id || '';
}

function displayCurrency() {
  return state.data.settings.displayCurrency === 'USD' ? 'USD' : 'RUB';
}

function moneyPair(totals) {
  return `${formatNumber(totals.rub)} ₽ · ${formatNumber(totals.usd)} $`;
}

function signedPair(totals) {
  return `${formatSigned(totals.rub)} ₽ · ${formatSigned(totals.usd)} $`;
}

function rubToUsd(amountRub) {
  const rate = state.rate?.rubPerUsd;
  if (amountRub == null || !rate) return null;
  return roundMoney(Number(amountRub) / rate);
}

function usdCellText(amountRub) {
  const value = rubToUsd(amountRub);
  return value == null ? '—' : formatNumber(value);
}

function tableMoney(totals, signed = false) {
  const format = signed ? formatSigned : formatNumber;
  const usd = rubToUsd(totals.rub);
  const usdText = usd == null ? '—' : `${format(usd)} $`;
  return `${format(totals.rub)} ₽ · ${usdText}`;
}

function ratePhrase() {
  const rate = state.rate?.rubPerUsd;
  if (!rate) return '';
  const date = state.rate.rateDate || state.rate.cbrDate;
  const when = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? ` на ${formatDate(date)}` : '';
  return `Курс ${formatRate(rate)} ₽ за 1 $${when}`;
}

function shownApprox(totals) {
  const rate = state.rate?.rubPerUsd;
  const target = displayCurrency();
  const other = target === 'USD' ? (totals.rub || 0) : (totals.usd || 0);
  const shown = rate && !other ? (target === 'USD' ? 'RUB' : 'USD') : target;
  return {
    value: approximateTotal(totals, rate, shown),
    unit: shown === 'USD' ? '$' : '₽'
  };
}

function approxLine(totals) {
  const phrase = ratePhrase();
  const { value, unit } = shownApprox(totals);
  if (value == null) return 'Ориентир недоступен без курса';
  const text = `Ориентир ${formatSigned(value)} ${unit}`;
  return phrase ? `${text} · ${phrase}` : text;
}

function signOf(totals) {
  const { rub, usd } = totals;
  if (rub === 0 && usd === 0) return 'zero';
  if ((rub < 0 && usd <= 0) || (usd < 0 && rub <= 0)) return 'neg';
  if ((rub > 0 && usd >= 0) || (usd > 0 && rub >= 0)) return 'pos';
  return 'mixed';
}

function tip(text) {
  const span = document.createElement('span');
  span.className = 'tip';
  span.tabIndex = 0;
  span.setAttribute('aria-label', text);
  span.dataset.tip = text;
  span.textContent = '?';
  return span;
}

function mountKpis(host, items) {
  host.replaceChildren();
  for (const item of items) {
    const card = document.createElement('article');
    card.className = `kpi tone-${item.tone}`;
    const header = document.createElement('header');
    const title = document.createElement('h3');
    title.textContent = item.title;
    header.append(title, tip(item.tip));
    const main = document.createElement('p');
    main.className = 'kpi-main';
    if (item.sign) main.classList.add(`is-${item.sign}`);
    main.textContent = item.main;
    const extra = document.createElement('p');
    extra.className = 'kpi-extra';
    extra.textContent = item.extra || '';
    card.append(header, main, extra);
    host.append(card);
  }
}

function shareText(part, whole) {
  const rub = `${formatShare(part.rub, whole.rub)} в ₽`;
  if (!whole.usd && !part.usd) return rub;
  return `${rub} · ${formatShare(part.usd, whole.usd)} в $`;
}

function renderKpis() {
  const metrics = snapshot(state.data);
  mountKpis($('overview-kpis'), [
    { title: 'Доходы', tone: 'income', main: tableMoney(metrics.income), extra: ratePhrase() || 'Курс ещё не получен', tip: 'Доллары в таблице равны рублям, делённым на текущий курс.' },
    { title: 'Расходы', tone: 'expense', main: tableMoney(metrics.expenses), extra: ratePhrase() || 'Курс ещё не получен', tip: 'Доллары в таблице равны рублям, делённым на текущий курс.' },
    { title: 'Разница', tone: 'balance', main: tableMoney(metrics.balance, true), extra: ratePhrase() || 'Курс ещё не получен', sign: signOf(metrics.balance), tip: 'Доходы минус расходы. Доллары пересчитаны из рублёвой разницы.' },
    { title: 'Накопления', tone: 'asset', main: tableMoney(metrics.assets), extra: ratePhrase() || 'Курс ещё не получен', tip: 'Доллары в таблице равны рублям, делённым на текущий курс.' }
  ]);

  mountKpis($('analytics-now'), [
    { title: 'Общий доход', tone: 'income', main: tableMoney(metrics.income), extra: ratePhrase() || 'Курс ещё не получен', tip: 'Текущая сумма раздела «Доходы». Доллары равны рублям, делённым на курс.' },
    { title: 'Общие расходы', tone: 'expense', main: tableMoney(metrics.expenses), extra: ratePhrase() || 'Курс ещё не получен', tip: 'Текущая сумма раздела «Расходы». Доллары равны рублям, делённым на курс.' },
    { title: 'Разница', tone: 'balance', main: tableMoney(metrics.balance, true), extra: ratePhrase() || 'Курс ещё не получен', sign: signOf(metrics.balance), tip: 'Текущие доходы минус текущие расходы. Доллары пересчитаны из рублёвой разницы.' },
    { title: 'Общая сумма накоплений', tone: 'asset', main: tableMoney(metrics.assets), extra: ratePhrase() || 'Курс ещё не получен', tip: 'Текущая сумма активов. Доллары равны рублям, делённым на курс.' },
    { title: 'Доля расходов от дохода', tone: 'expense', main: shareText(metrics.expenses, metrics.income), extra: 'По текущим суммам таблиц', tip: 'Текущие расходы, делённые на текущий доход, отдельно по рублям и долларам.' },
    { title: 'Доля инвестиций от дохода', tone: 'asset', main: shareText(metrics.investments, metrics.income), extra: approxLine(metrics.investments), tip: 'Сумма статей расходов с отметкой «Инвестиция», делённая на доход.' }
  ]);
}

function renderPeriodKpis() {
  const range = periodRange(state.year, state.month);
  const period = periodTotals(state.data, range);
  const delta = savingsDelta(state.data.operations, range);
  const monthLabel = state.month === 'all' ? `${state.year} год` : `${MONTHS_FULL[state.month - 1]} ${state.year}`;
  $('period-heading').textContent = `За период: ${monthLabel}`;
  mountKpis($('analytics-period'), [
    { title: 'Доход за период', tone: 'income', main: moneyPair(period.income), extra: 'Только операции «Доход»', tip: 'Считается по операциям, а не по стартовым суммам таблицы.' },
    { title: 'Расход за период', tone: 'expense', main: moneyPair(period.expenses), extra: 'Только операции «Расход»', tip: 'Пополнения и снятия накоплений сюда не входят.' },
    { title: 'Разница за период', tone: 'balance', main: signedPair(period.balance), extra: approxLine(period.balance), sign: signOf(period.balance), tip: 'Доход периода минус расход периода.' },
    { title: 'Изменение накоплений', tone: 'asset', main: signedPair(delta), extra: approxLine(delta), sign: signOf(delta), tip: 'Пополнения минус снятия за выбранный период. Это не новый доход и не новый расход.' },
    { title: 'Доля расходов за период', tone: 'expense', main: shareText(period.expenses, period.income), extra: monthLabel, tip: 'Расходные операции периода, делённые на доходные операции периода.' },
    { title: 'Доля инвестиций за период', tone: 'asset', main: shareText(period.investments, period.income), extra: 'По статьям с отметкой «Инвестиция»', tip: 'Расходные операции инвестиционных категорий за период, делённые на доход периода.' }
  ]);
}

function totalsFor(section) {
  if (preview?.section === section) {
    const list = state.data.sections[section].map((item) => (
      item.id === preview.id ? { ...item, [preview.field]: preview.value } : item
    ));
    return sectionTotals(list);
  }
  return sectionTotals(state.data.sections[section]);
}

function renderTotals() {
  for (const section of SECTIONS) {
    const totals = totalsFor(section);
    refreshRowUsd(section);
    const foot = $(`foot-${section}`);
    foot.replaceChildren();
    const row = document.createElement('tr');
    row.className = 'total-row';
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = 'ИТОГО';
    const rub = document.createElement('td');
    rub.className = 'num';
    rub.textContent = formatNumber(totals.rub);
    const usd = document.createElement('td');
    usd.className = 'num';
    usd.textContent = usdCellText(totals.rub);
    row.append(name, rub, usd, document.createElement('td'));
    const note = document.createElement('tr');
    note.className = 'approx-row';
    const cell = document.createElement('td');
    cell.colSpan = 4;
    const phrase = ratePhrase();
    cell.textContent = phrase
      ? `${phrase}. Столбец в долларах = сумма в рублях / курс.`
      : 'Курс ещё не получен, поэтому столбец в долларах пуст. Рублёвые суммы не изменены.';
    note.append(cell);
    foot.append(row, note);
  }
}

function refreshRowUsd(section) {
  const rows = $(`rows-${section}`);
  if (!rows) return;
  for (const item of state.data.sections[section]) {
    const cell = rows.querySelector(`tr[data-id="${CSS.escape(item.id)}"] .calc-usd`);
    if (!cell) continue;
    const amount = preview?.section === section && preview.id === item.id && preview.field === 'amountRub'
      ? preview.value
      : item.amountRub;
    cell.textContent = usdCellText(amount);
  }
}

function amountInput(field, value, label) {
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.className = 'cell-input num-input';
  input.dataset.field = field;
  input.value = moneyToInput(value);
  input.placeholder = '—';
  input.setAttribute('aria-label', label);
  input.autocomplete = 'off';
  return input;
}

function renderSection(section) {
  const tbody = $(`rows-${section}`);
  tbody.replaceChildren();
  for (const item of state.data.sections[section]) {
    const row = document.createElement('tr');
    row.dataset.id = item.id;
    const nameCell = document.createElement('td');
    const wrap = document.createElement('div');
    wrap.className = 'name-cell';
    const name = document.createElement('input');
    name.type = 'text';
    name.maxLength = 80;
    name.className = 'cell-input name-input';
    name.dataset.field = 'name';
    name.value = item.name;
    name.setAttribute('aria-label', `Название: ${item.name}`);
    wrap.append(name);
    if (section === 'expenses') {
      const label = document.createElement('label');
      label.className = 'invest';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.dataset.field = 'isInvestment';
      box.checked = item.isInvestment;
      const text = document.createElement('span');
      text.textContent = 'Инвестиция';
      label.append(box, text);
      wrap.append(label);
    }
    nameCell.append(wrap);
    const rub = document.createElement('td');
    rub.className = 'num';
    rub.append(amountInput('amountRub', item.amountRub, `Рубли, ${item.name}`));
    const usd = document.createElement('td');
    usd.className = 'num';
    const usdValue = document.createElement('span');
    usdValue.className = 'calc-usd';
    usdValue.textContent = usdCellText(item.amountRub);
    usdValue.setAttribute('aria-label', `Доллары, ${item.name}`);
    usd.append(usdValue);
    const action = document.createElement('td');
    action.className = 'act';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn';
    remove.dataset.action = 'delete-category';
    remove.textContent = 'Удалить';
    remove.setAttribute('aria-label', `Удалить «${item.name}»`);
    action.append(remove);
    row.append(nameCell, rub, usd, action);
    tbody.append(row);
  }
}

function renderSections() {
  for (const section of SECTIONS) renderSection(section);
  renderTotals();
}

function setSectionError(section, message) {
  $(`error-${section}`).textContent = message || '';
}

function afterDataChange({ operations = false } = {}) {
  renderTotals();
  renderKpis();
  renderPeriodKpis();
  updateOpCount();
  syncCurrencySelects();
  renderDataSummary();
  if (operations || !$('view-operations').hidden) renderOperations();
  if (!$('view-analytics').hidden) renderAnalytics();
}

function commitAmount(section, input) {
  if (state.blocked) {
    input.value = input.dataset.original ?? '';
    preview = null;
    renderTotals();
    return;
  }
  const parsed = parseMoney(input.value, { allowEmpty: true });
  if (!parsed.ok) {
    input.value = input.dataset.original ?? '';
    input.classList.remove('is-invalid');
    setSectionError(section, '');
    preview = null;
    renderTotals();
    return;
  }
  const result = patchCategory(state.data, section, rowId(input), { [input.dataset.field]: parsed.value });
  preview = null;
  if (!result.ok) {
    setSectionError(section, result.error);
    input.value = input.dataset.original ?? '';
    renderTotals();
    return;
  }
  const changed = JSON.stringify(result.state) !== JSON.stringify(state.data);
  state.data = result.state;
  input.dataset.original = moneyToInput(parsed.value);
  input.value = input.dataset.original;
  input.classList.remove('is-invalid');
  setSectionError(section, '');
  afterDataChange();
  if (changed) scheduleSave();
}

function commitName(section, input) {
  if (state.blocked) {
    input.value = input.dataset.original ?? input.value;
    return;
  }
  const result = patchCategory(state.data, section, rowId(input), { name: input.value });
  if (!result.ok) {
    setSectionError(section, result.error);
    input.value = input.dataset.original ?? '';
    return;
  }
  const changed = result.state !== state.data && JSON.stringify(result.state) !== JSON.stringify(state.data);
  state.data = result.state;
  input.dataset.original = input.value.trim().replace(/\s+/g, ' ');
  input.value = input.dataset.original;
  setSectionError(section, '');
  afterDataChange({ operations: true });
  if (changed) scheduleSave();
}

function previewAmount(section, input) {
  if (state.blocked) return;
  const parsed = parseMoney(input.value, { allowEmpty: true });
  input.classList.toggle('is-invalid', !parsed.ok);
  if (!parsed.ok) {
    setSectionError(section, parsed.error);
    preview = null;
    renderTotals();
    return;
  }
  setSectionError(section, '');
  preview = { section, id: rowId(input), field: input.dataset.field, value: parsed.value };
  renderTotals();
}

async function removeCategory(section, id) {
  if (guard()) return;
  const item = state.data.sections[section].find((row) => row.id === id);
  if (!item) return;
  const ok = await confirmDialog({
    title: 'Удалить категорию?',
    text: `«${item.name}» исчезнет из таблицы. Запись в истории из-за этого не появится.`,
    confirmLabel: 'Удалить',
    danger: true
  });
  if (!ok) return;
  const result = deleteCategory(state.data, section, id);
  if (!result.ok) {
    toast(result.error, true);
    return;
  }
  state.data = result.state;
  renderSection(section);
  afterDataChange();
  await persist(false);
  toast('Категория удалена');
}

async function submitComposer(form) {
  if (guard()) return;
  const section = form.dataset.composer;
  const data = new FormData(form);
  const result = addCategory(state.data, section, {
    name: data.get('name'),
    amountRub: data.get('amountRub'),
    amountUsd: data.get('amountUsd')
  });
  if (!result.ok) {
    setSectionError(section, result.error);
    return;
  }
  state.data = result.state;
  form.reset();
  setSectionError(section, '');
  renderSection(section);
  afterDataChange();
  await persist(false);
  toast('Категория добавлена');
  form.querySelector('input[name="name"]').focus();
}

function updateOpCount() {
  const count = state.data.operations.length;
  $('op-count').textContent = count ? String(count) : '';
}

function operationQuery() {
  return {
    text: $('op-search').value,
    type: $('op-type-filter').value,
    currency: $('op-currency-filter').value,
    category: $('op-category-filter').value,
    from: $('op-from').value,
    to: $('op-to').value
  };
}

function syncOperationCategories() {
  const select = $('op-category-filter');
  const previous = select.value || 'all';
  const names = new Set();
  for (const section of SECTIONS) {
    for (const item of state.data.sections[section]) names.add(item.name);
  }
  for (const operation of state.data.operations) names.add(operation.categoryName);
  select.replaceChildren();
  const all = document.createElement('option');
  all.value = 'all';
  all.textContent = 'Все категории';
  select.append(all);
  for (const name of [...names].sort((a, b) => a.localeCompare(b, 'ru'))) {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    select.append(option);
  }
  select.value = [...select.options].some((option) => option.value === previous) ? previous : 'all';
}

function renderOperations() {
  syncOperationCategories();
  const filtered = sortOperations(
    filterOperations(state.data.operations, operationQuery()),
    state.sortKey,
    state.sortDir,
    state.rate?.rubPerUsd
  );
  const tbody = $('op-rows');
  tbody.replaceChildren();
  for (const operation of filtered) {
    const row = document.createElement('tr');
    const date = document.createElement('td');
    date.textContent = formatDate(operation.date);
    const type = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = `pill pill-${operation.type}`;
    pill.textContent = TYPE_LABELS[operation.type];
    type.append(pill);
    const category = document.createElement('td');
    category.textContent = operation.categoryName;
    const comment = document.createElement('td');
    comment.className = 'comment-cell';
    comment.textContent = operation.comment || '—';
    comment.title = operation.comment || '';
    const currency = document.createElement('td');
    currency.textContent = operation.currency === 'USD' ? '$' : '₽';
    const amount = document.createElement('td');
    amount.className = 'num';
    amount.textContent = formatNumber(operation.amount);
    const rate = document.createElement('td');
    rate.className = 'num';
    rate.textContent = operation.rateAtTime == null ? '—' : formatRate(operation.rateAtTime);
    const actions = document.createElement('td');
    actions.className = 'act';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'icon-btn';
    edit.dataset.action = 'edit-operation';
    edit.dataset.id = operation.id;
    edit.textContent = 'Изменить';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn';
    remove.dataset.action = 'delete-operation';
    remove.dataset.id = operation.id;
    remove.textContent = 'Удалить';
    actions.append(edit, remove);
    row.append(date, type, category, comment, currency, amount, rate, actions);
    tbody.append(row);
  }

  const total = state.data.operations.length;
  const noun = plural(filtered.length, 'операция', 'операции', 'операций');
  $('op-summary').textContent = total
    ? `Показаны ${filtered.length} ${noun} из ${total}. Сортировка суммы переводит доллары в рубли по курсу операции, если он сохранён.`
    : 'История пуста. Стартовые суммы в таблицах не создают операций.';
  const empty = $('op-empty');
  empty.hidden = filtered.length > 0;
  empty.textContent = total
    ? 'Нет операций по этим условиям.'
    : 'Добавьте доход, расход или перевод в накопления.';
  $('op-rows').closest('table').hidden = filtered.length === 0;

  for (const button of document.querySelectorAll('[data-sort]')) {
    button.removeAttribute('aria-sort');
    if (button.dataset.sort === state.sortKey) {
      button.setAttribute('aria-sort', state.sortDir === 'asc' ? 'ascending' : 'descending');
    }
  }
}

function colorize(slices) {
  return [...slices]
    .sort((a, b) => b.value - a.value)
    .map((slice, index) => ({ ...slice, color: PALETTE[index % PALETTE.length] }));
}

function activeMonthIndex() {
  return state.month === 'all' ? null : Number(state.month) - 1;
}

function syncYearOptions() {
  const years = new Set([new Date().getFullYear()]);
  for (const operation of state.data.operations) years.add(Number(operation.date.slice(0, 4)));
  const list = [...years].sort((a, b) => b - a);
  const select = $('filter-year');
  const signature = list.join(',');
  if (select.dataset.signature !== signature) {
    select.dataset.signature = signature;
    select.replaceChildren();
    for (const year of list) {
      const option = document.createElement('option');
      option.value = String(year);
      option.textContent = String(year);
      select.append(option);
    }
  }
  if (!list.includes(state.year)) state.year = list[0];
  select.value = String(state.year);
}

function renderAnalytics() {
  syncYearOptions();
  renderPeriodKpis();
  const mode = $('filter-chart-mode').value;
  state.month = $('filter-month').value || 'all';
  const flow = monthlyFlow(state.data.operations, state.year, mode, state.rate?.rubPerUsd);
  const activeIndex = activeMonthIndex();
  mountBarChart($('chart-flow'), {
    labels: MONTHS_SHORT,
    series: [
      { name: 'Доходы', color: '#3ecf8e', values: flow.income },
      { name: 'Расходы', color: '#ff7a70', values: flow.expense }
    ],
    emptyText: 'За этот год ещё нет доходных и расходных операций. Стартовые суммы таблиц сюда не входят.',
    activeIndex
  });
  $('note-flow').textContent = `${CHART_NOTES[mode]} ${flow.missingRate ? `Пропущено операций без курса: ${flow.missingRate}.` : ''}`.trim();

  const range = periodRange(state.year, state.month);
  let structure;
  if (state.structureMode === 'operations') {
    const grouped = operationSlices(state.data.operations, range, mode, state.rate?.rubPerUsd);
    structure = { slices: grouped.slices, missing: grouped.missingRate };
  } else if (mode === 'NATIVE_USD' || mode === 'NATIVE_RUB') {
    structure = {
      slices: balanceSlices(state.data.sections.expenses, mode === 'NATIVE_USD' ? 'USD' : 'RUB'),
      missing: 0
    };
  } else {
    const converted = convertedSlices(state.data.sections.expenses, mode, state.rate?.rubPerUsd);
    structure = { slices: converted.slices, missing: converted.missingRate ? 1 : 0 };
  }
  mountDonut($('chart-structure'), {
    slices: colorize(structure.slices),
    emptyText: 'В выбранной валюте нет расходных сумм.',
    formatValue: formatNumber
  });
  $('note-structure').textContent = state.structureMode === 'operations'
    ? `Суммы расходных операций за выбранный период. ${CHART_NOTES[mode]}`
    : `Текущие статьи расходов. ${CHART_NOTES[mode]}`;

  const savings = savingsSeries(state.data.operations, state.year, mode, state.rate?.rubPerUsd);
  mountLineChart($('chart-savings'), {
    labels: MONTHS_SHORT,
    values: savings.cumulative,
    color: '#d7c4a3',
    emptyText: 'За этот год нет пополнений и снятий накоплений.',
    activeIndex
  });
  $('note-savings').textContent = 'Линия — накопительное изменение с января, а не абсолютный остаток в таблице. Ручная правка актива в эту линию не попадает.';

  let assetSlices;
  let assetMissing = false;
  if (mode === 'NATIVE_RUB' || mode === 'NATIVE_USD') {
    assetSlices = balanceSlices(state.data.sections.assets, mode === 'NATIVE_USD' ? 'USD' : 'RUB');
  } else {
    const converted = convertedSlices(state.data.sections.assets, mode, state.rate?.rubPerUsd);
    assetSlices = converted.slices;
    assetMissing = converted.missingRate;
  }
  mountDonut($('chart-assets'), {
    slices: colorize(assetSlices),
    emptyText: 'В выбранной валюте нет сумм активов.',
    formatValue: formatNumber
  });
  $('note-assets').textContent = assetMissing
    ? 'Часть суммы показана без пересчёта: нет курса для второй валюты. Распределение берётся из текущей таблицы, а не из фильтра месяца.'
    : 'Текущее распределение активов. Фильтр месяца на этот график не влияет: истории остатков по месяцам нет.';

  for (const button of document.querySelectorAll('[data-structure]')) {
    const active = button.dataset.structure === state.structureMode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function renderDataSummary() {
  const income = state.data.sections.income.length;
  const expenses = state.data.sections.expenses.length;
  const assets = state.data.sections.assets.length;
  const operations = state.data.operations.length;
  $('data-summary').textContent = `${income} ${plural(income, 'источник', 'источника', 'источников')} дохода, ${expenses} ${plural(expenses, 'статья', 'статьи', 'статей')} расходов, ${assets} ${plural(assets, 'актив', 'актива', 'активов')} и ${operations} ${plural(operations, 'операция', 'операции', 'операций')}.`;
}

function syncCurrencySelects() {
  const value = displayCurrency();
  $('display-currency').value = value;
  $('data-currency').value = value;
}

function renderRate() {
  const value = $('rate-value');
  const meta = $('rate-meta');
  const banner = $('rate-banner');
  if (state.rateLoading) meta.textContent = 'Запрашиваем курс…';
  if (!state.rate?.rubPerUsd) value.textContent = 'нет данных';
  else value.textContent = formatRate(state.rate.rubPerUsd);
  if (!state.rateLoading) {
    if (!state.rate?.rubPerUsd) meta.textContent = 'Курс ещё не получен';
    else {
      const parts = [];
      const rateDate = state.rate.rateDate || state.rate.cbrDate;
      if (rateDate) {
        const label = /^\d{4}-\d{2}-\d{2}$/.test(rateDate) ? formatDate(rateDate) : formatDateTime(rateDate);
        parts.push(`курс на ${label}`);
      }
      if (state.rate.fetchedAt) parts.push(`получен ${formatDateTime(state.rate.fetchedAt)}`);
      meta.textContent = parts.join(' · ');
    }
  }

  if (state.blocked) return;
  const failed = state.rate?.lastError;
  const stale = isRateStale(state.rate);
  if (state.rateLoading) {
    banner.hidden = false;
    banner.textContent = state.rate?.rubPerUsd
      ? 'Обновляем курс. Суммы в таблицах при этом не меняются.'
      : 'Запрашиваем курс. Суммы в рублях и долларах уже сохранены отдельно и не изменятся.';
    return;
  }
  if (failed && state.rate?.rubPerUsd) {
    banner.hidden = false;
    banner.textContent = `Не удалось обновить курс (${failed}). Показан последний сохранённый курс от ${formatDateTime(state.rate.fetchedAt)}. Финансовые данные не изменены.`;
    return;
  }
  if (failed || !state.rate?.rubPerUsd) {
    banner.hidden = false;
    banner.textContent = `Не удалось получить курс${failed ? `: ${failed}` : ''}. Суммы в рублях и долларах сохранены отдельно, ориентировочный пересчёт появится после успешного обновления.`;
    return;
  }
  if (stale) {
    banner.hidden = false;
    banner.textContent = `Курс старше суток (${formatDateTime(state.rate.fetchedAt)}). Нажмите «Обновить курс». Исходные суммы не меняются.`;
    return;
  }
  banner.hidden = true;
  banner.textContent = '';
}

function renderAll() {
  renderRate();
  renderSections();
  renderKpis();
  renderOperations();
  renderAnalytics();
  renderDataSummary();
  syncCurrencySelects();
  updateOpCount();
}

function showView(view, updateHash = true) {
  if (!VIEWS.includes(view)) view = 'overview';
  state.view = view;
  for (const name of VIEWS) {
    $(`view-${name}`).hidden = name !== view;
    const button = document.querySelector(`[data-view="${name}"]`);
    button.classList.toggle('is-active', name === view);
    if (name === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (view === 'operations') renderOperations();
  if (view === 'analytics') renderAnalytics();
  if (updateHash && location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
}

function toggleNewCategory() {
  const created = $('op-category').value === '__new__';
  $('op-new-wrap').hidden = !created;
  if (created) $('op-new-name').focus();
}

function fillCategories(preferredId, preferredName) {
  const section = SECTION_BY_TYPE[$('op-type').value];
  const select = $('op-category');
  select.replaceChildren();
  for (const item of state.data.sections[section]) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.name;
    select.append(option);
  }
  const created = document.createElement('option');
  created.value = '__new__';
  created.textContent = 'Новая категория…';
  select.append(created);
  if (preferredId && [...select.options].some((option) => option.value === preferredId)) select.value = preferredId;
  else if (preferredName) {
    const match = state.data.sections[section].find((item) => item.name.toLowerCase() === preferredName.toLowerCase());
    if (match) select.value = match.id;
    else {
      select.value = '__new__';
      $('op-new-name').value = preferredName;
    }
  } else select.selectedIndex = 0;
  $('op-new-wrap').hidden = select.value !== '__new__';
}

function updateOpHint() {
  $('op-hint').textContent = HINTS[$('op-type').value] || '';
}

function openOperationModal(preset = {}) {
  if (guard()) return;
  state.editingId = preset.id || null;
  $('op-title').textContent = state.editingId ? 'Изменить операцию' : (preset.title || 'Новая операция');
  $('op-submit').textContent = state.editingId ? 'Сохранить изменения' : 'Сохранить';
  $('op-date').value = preset.date || todayISO();
  $('op-type').value = preset.type || 'expense';
  $('op-comment').value = preset.comment || '';
  $('op-currency').value = preset.currency || 'RUB';
  $('op-amount').value = preset.amount == null ? '' : moneyToInput(preset.amount);
  $('op-new-name').value = '';
  const storedRate = preset.rateAtTime != null ? preset.rateAtTime : (state.editingId ? null : state.rate?.rubPerUsd);
  $('op-rate').value = storedRate == null ? '' : moneyToInput(storedRate);
  $('op-error').textContent = '';
  fillCategories(preset.categoryId, preset.categoryName);
  updateOpHint();
  $('op-modal').hidden = false;
  $('op-amount').focus();
}

function closeOperationModal() {
  $('op-modal').hidden = true;
  state.editingId = null;
}

async function submitOperation(event) {
  event.preventDefault();
  if (guard()) return;
  const type = $('op-type').value;
  const section = SECTION_BY_TYPE[type];
  const selected = $('op-category').value;
  let categoryId = null;
  let categoryName = '';
  if (selected === '__new__') categoryName = $('op-new-name').value;
  else {
    categoryId = selected;
    categoryName = state.data.sections[section].find((item) => item.id === categoryId)?.name || '';
  }
  const editingId = state.editingId;
  const existing = state.data.operations.find((item) => item.id === editingId);
  const input = {
    id: editingId || undefined,
    date: $('op-date').value,
    type,
    categoryId,
    categoryName,
    comment: $('op-comment').value,
    currency: $('op-currency').value,
    amount: $('op-amount').value,
    rateAtTime: $('op-rate').value,
    createdAt: existing?.createdAt
  };
  const result = editingId
    ? updateOperation(state.data, editingId, input)
    : addOperation(state.data, input);
  if (!result.ok) {
    $('op-error').textContent = result.error;
    return;
  }
  state.data = result.state;
  closeOperationModal();
  renderSections();
  afterDataChange({ operations: true });
  await persist(false);
  toast(editingId ? 'Операция изменена' : 'Операция добавлена');
}

async function removeOperation(id) {
  if (guard()) return;
  const operation = state.data.operations.find((item) => item.id === id);
  if (!operation) return;
  const ok = await confirmDialog({
    title: 'Удалить операцию?',
    text: `Запись «${operation.categoryName}» от ${formatDate(operation.date)} будет удалена, а сумма категории вернётся к значению без неё.`,
    confirmLabel: 'Удалить',
    danger: true
  });
  if (!ok) return;
  const result = deleteOperation(state.data, id);
  if (!result.ok) {
    toast(result.error, true);
    return;
  }
  state.data = result.state;
  renderSections();
  afterDataChange({ operations: true });
  await persist(false);
  toast('Операция удалена');
}

function confirmDialog({ title, text, confirmLabel, danger = false, checkLabel = '' }) {
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  const ok = $('confirm-ok');
  ok.textContent = confirmLabel;
  ok.classList.toggle('btn-danger', danger);
  ok.classList.toggle('btn-primary', !danger);
  const wrap = $('confirm-check-wrap');
  const check = $('confirm-check');
  check.checked = false;
  if (checkLabel) {
    wrap.hidden = false;
    $('confirm-check-label').textContent = checkLabel;
    ok.disabled = true;
  } else {
    wrap.hidden = true;
    ok.disabled = false;
  }
  $('confirm').hidden = false;
  (checkLabel ? check : ok).focus();
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function finishConfirm(value) {
  $('confirm').hidden = true;
  const resolve = confirmResolver;
  confirmResolver = null;
  if (resolve) resolve(value);
}

function downloadText(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function setCurrency(value) {
  const next = value === 'USD' ? 'USD' : 'RUB';
  if (next === state.data.settings.displayCurrency) return;
  state.data = { ...state.data, settings: { displayCurrency: next } };
  syncCurrencySelects();
  afterDataChange();
  scheduleSave();
  toast('Валюта ориентировочного пересчёта сохранена');
}

async function refreshRate({ silent = false, force = false } = {}) {
  if (!force && !needsRefresh(state.rate)) {
    renderRate();
    return;
  }
  state.rateLoading = true;
  renderRate();
  $('rate-refresh').disabled = true;
  try {
    const fresh = await loadFreshRate(state.rate);
    state.rate = fresh;
    state.rateLoading = false;
    try {
      await saveRate(fresh);
    } catch (error) {
      toast(`Курс получен, но не сохранился: ${error.message}`, true);
    }
    renderRate();
    afterDataChange();
    if (!silent && !fresh.lastError) toast('Курс доллара обновлён');
    if (!silent && fresh.lastError) toast(fresh.lastError, true);
  } finally {
    state.rateLoading = false;
    $('rate-refresh').disabled = false;
    renderRate();
  }
}

function clearBlocked() {
  state.blocked = false;
  $('app-banner').hidden = true;
  $('app-banner').textContent = '';
}

async function importBackup(file) {
  let parsed;
  try {
    parsed = parseBackup(await file.text());
  } catch (error) {
    toast(`Не удалось прочитать файл: ${error.message}`, true);
    return;
  }
  if (!parsed.ok) {
    toast(parsed.error, true);
    return;
  }
  const ok = await confirmDialog({
    title: 'Заменить текущие данные?',
    text: 'Категории и операции на этом устройстве будут заменены содержимым файла. Повторного проведения операций не будет.',
    confirmLabel: 'Заменить',
    danger: true,
    checkLabel: 'Я понимаю, что текущие данные будут заменены'
  });
  if (!ok) return;
  clearBlocked();
  state.data = parsed.state;
  if (parsed.rate) {
    state.rate = { ...state.rate, ...parsed.rate, lastError: null };
    try { await saveRate(state.rate); } catch { /* курс в копии необязателен для самих сумм */ }
  }
  renderAll();
  await persist(false);
  toast('Резервная копия загружена');
}

async function resetData() {
  const ok = await confirmDialog({
    title: 'Удалить все финансовые данные?',
    text: 'Категории и операции будут стёрты с этого устройства. Курс доллара останется. Без резервной копии это не восстановить.',
    confirmLabel: 'Удалить всё',
    danger: true,
    checkLabel: 'Я понимаю, что данные будут удалены'
  });
  if (!ok) return;
  clearBlocked();
  state.data = createEmptyState(displayCurrency());
  renderAll();
  await persist(false);
  toast('Данные удалены');
}

function showBlocked(message) {
  const banner = $('app-banner');
  banner.hidden = false;
  banner.textContent = `${message} Автосохранение остановлено, чтобы не затереть данные в браузере. Импортируйте исправную резервную копию.`;
  $('save-status').textContent = 'Сохранение остановлено';
}

function bind() {
  document.body.addEventListener('click', (event) => {
    const view = event.target.closest('[data-view]');
    if (view) showView(view.dataset.view);
    const quick = event.target.closest('[data-quick]');
    if (quick) {
      const type = quick.dataset.quick;
      const titles = {
        income: 'Новый доход',
        expense: 'Новый расход',
        savings_in: 'Пополнение накоплений',
        any: 'Новая операция'
      };
      openOperationModal({
        type: type === 'any' ? 'expense' : type,
        title: titles[type]
      });
    }
    const structure = event.target.closest('[data-structure]');
    if (structure) {
      state.structureMode = structure.dataset.structure;
      renderAnalytics();
    }
    const sort = event.target.closest('[data-sort]');
    if (sort) {
      const key = sort.dataset.sort;
      if (state.sortKey === key) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      else {
        state.sortKey = key;
        state.sortDir = 'desc';
      }
      renderOperations();
    }
    const action = event.target.closest('[data-action]');
    if (!action) return;
    const row = action.closest('tr');
    if (action.dataset.action === 'delete-category') {
      const section = action.closest('tbody')?.id.replace('rows-', '');
      removeCategory(section, row?.dataset.id);
    }
    if (action.dataset.action === 'edit-operation') {
      const operation = state.data.operations.find((item) => item.id === action.dataset.id);
      if (operation) openOperationModal(operation);
    }
    if (action.dataset.action === 'delete-operation') removeOperation(action.dataset.id);
  });

  for (const section of SECTIONS) {
    const tbody = $(`rows-${section}`);
    tbody.addEventListener('focusin', (event) => {
      if (event.target.matches('input[data-field]')) event.target.dataset.original = event.target.value;
    });
    tbody.addEventListener('input', (event) => {
      const input = event.target;
      if (input.dataset?.field === 'amountRub' || input.dataset?.field === 'amountUsd') previewAmount(section, input);
    });
    tbody.addEventListener('focusout', (event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement)) return;
      if (input.dataset.reverting === '1') {
        delete input.dataset.reverting;
        input.value = input.dataset.original ?? '';
        input.classList.remove('is-invalid');
        preview = null;
        setSectionError(section, '');
        renderTotals();
        return;
      }
      if (input.dataset.field === 'name') commitName(section, input);
      if (input.dataset.field === 'amountRub' || input.dataset.field === 'amountUsd') commitAmount(section, input);
    });
    tbody.addEventListener('change', (event) => {
      const input = event.target;
      if (input.dataset?.field !== 'isInvestment') return;
      if (state.blocked) {
        input.checked = !input.checked;
        return;
      }
      const result = patchCategory(state.data, section, rowId(input), { isInvestment: input.checked });
      if (!result.ok) {
        toast(result.error, true);
        input.checked = !input.checked;
        return;
      }
      state.data = result.state;
      afterDataChange();
      scheduleSave();
    });
    tbody.addEventListener('keydown', (event) => {
      if (!(event.target instanceof HTMLInputElement)) return;
      if (event.key === 'Escape' && event.target.type !== 'checkbox') {
        event.target.dataset.reverting = '1';
        event.target.blur();
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        event.target.blur();
      }
    });
  }

  for (const form of document.querySelectorAll('[data-composer]')) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submitComposer(form);
    });
  }

  for (const id of ['op-search', 'op-type-filter', 'op-currency-filter', 'op-category-filter', 'op-from', 'op-to']) {
    $(id).addEventListener('input', () => renderOperations());
    $(id).addEventListener('change', () => renderOperations());
  }
  $('filter-year').addEventListener('change', () => {
    state.year = Number($('filter-year').value);
    renderAnalytics();
  });
  $('filter-month').addEventListener('change', () => renderAnalytics());
  $('filter-chart-mode').addEventListener('change', () => renderAnalytics());
  $('display-currency').addEventListener('change', (event) => setCurrency(event.target.value));
  $('data-currency').addEventListener('change', (event) => setCurrency(event.target.value));
  $('rate-refresh').addEventListener('click', () => refreshRate({ force: true }));
  $('op-form').addEventListener('submit', submitOperation);
  $('op-cancel').addEventListener('click', closeOperationModal);
  $('op-type').addEventListener('change', () => {
    const select = $('op-category');
    const typedName = select.value === '__new__' ? $('op-new-name').value.trim() : '';
    fillCategories(null, typedName);
    updateOpHint();
  });
  $('op-category').addEventListener('change', toggleNewCategory);
  $('op-modal').addEventListener('click', (event) => {
    if (event.target.id === 'op-modal') closeOperationModal();
  });
  $('confirm').addEventListener('click', (event) => {
    if (event.target.id === 'confirm') finishConfirm(false);
  });
  $('confirm-cancel').addEventListener('click', () => finishConfirm(false));
  $('confirm-ok').addEventListener('click', () => finishConfirm(true));
  $('confirm-check').addEventListener('change', (event) => {
    $('confirm-ok').disabled = !event.target.checked;
  });
  $('export-json').addEventListener('click', () => {
    if (guard()) return;
    downloadText(`lichnye-finansy-${todayISO()}.json`, serializeBackup(state.data, state.rate), 'application/json');
    toast('Файл резервной копии сформирован');
  });
  $('export-ops').addEventListener('click', () => {
    if (guard()) return;
    downloadText(`operacii-${todayISO()}.csv`, operationsToCsv(state.data.operations), 'text/csv;charset=utf-8');
    toast('CSV операций сформирован');
  });
  $('export-report').addEventListener('click', () => {
    if (guard()) return;
    downloadText(`otchet-${todayISO()}.csv`, reportToCsv(state.data, state.rate), 'text/csv;charset=utf-8');
    toast('CSV отчёта сформирован');
  });
  $('import-button').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (event) => {
    const [file] = event.target.files || [];
    event.target.value = '';
    if (file) await importBackup(file);
  });
  $('reset-data').addEventListener('click', resetData);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!$('confirm').hidden) finishConfirm(false);
    else if (!$('op-modal').hidden) closeOperationModal();
  });
  window.addEventListener('hashchange', () => {
    const next = location.hash.replace('#', '');
    if (VIEWS.includes(next) && next !== state.view) showView(next, false);
  });
  window.addEventListener('pagehide', () => {
    if (!state.blocked && state.data) saveState(state.data);
  });
  if (globalThis.chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[RATE_KEY]?.newValue) return;
      state.rate = changes[RATE_KEY].newValue;
      renderRate();
      afterDataChange();
    });
  }
}

async function boot() {
  bind();
  try {
    const stored = await loadState();
    if (!stored) {
      state.data = createEmptyState();
      await saveState(state.data);
      markSaved();
    } else {
      const normalized = normalizeStoredState(stored);
      if (!normalized.ok) {
        state.blocked = true;
        state.data = createEmptyState();
        showBlocked(normalized.error);
      } else {
        state.data = normalized.state;
        $('save-status').textContent = 'Восстановлено из браузера';
      }
    }
  } catch (error) {
    state.blocked = true;
    state.data = createEmptyState();
    showBlocked(error.message || 'Не удалось прочитать локальные данные');
  }
  try {
    state.rate = await loadRate();
  } catch {
    state.rate = null;
  }
  const hash = location.hash.replace('#', '');
  if (VIEWS.includes(hash)) state.view = hash;
  if (!state.blocked && needsRefresh(state.rate)) state.rateLoading = true;
  renderAll();
  showView(state.view, false);
  if (!state.blocked) refreshRate({ silent: true });
}

boot().catch((error) => {
  const banner = $('app-banner');
  banner.hidden = false;
  banner.textContent = `Не удалось открыть кабинет: ${error.message}`;
});
