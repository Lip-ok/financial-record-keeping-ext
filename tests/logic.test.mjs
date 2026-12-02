import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBackup, serializeBackup } from '../src/lib/backup.js';
import { operationsToCsv, reportToCsv } from '../src/lib/csv.js';
import { formatShare, parseDate, parseMoney } from '../src/lib/money.js';
import {
  addCategory,
  addOperation,
  approximateTotal,
  createSeedState,
  deleteCategory,
  deleteOperation,
  filterOperations,
  monthlyFlow,
  normalizeStoredState,
  patchCategory,
  periodRange,
  periodTotals,
  savingsDelta,
  sectionTotals,
  snapshot,
  sortOperations,
  updateOperation
} from '../src/lib/model.js';
import {
  isRateStale,
  loadFreshRate,
  mergeRateFailure,
  needsRefresh,
  parseFrankfurterPayload
} from '../src/lib/rate.js';

function operation(overrides) {
  return {
    date: '2026-12-03',
    type: 'expense',
    categoryName: 'Телефон',
    currency: 'RUB',
    amount: 1000,
    comment: '',
    rateAtTime: 90,
    ...overrides
  };
}

test('стартовые суммы совпадают с примером и не создают историю', () => {
  const state = createSeedState();
  assert.equal(state.operations.length, 0);
  assert.deepEqual(sectionTotals(state.sections.expenses), { rub: 146500, usd: 0 });
  assert.deepEqual(sectionTotals(state.sections.income), { rub: 254000, usd: 0 });
  assert.deepEqual(sectionTotals(state.sections.assets), { rub: 204706, usd: 0 });
  const metrics = snapshot(state);
  assert.equal(metrics.balance.rub, 107500);
  assert.equal(metrics.investments.rub, 50000);
  assert.match(formatShare(metrics.expenses.rub, metrics.income.rub), /57,7/);
  assert.match(formatShare(metrics.investments.rub, metrics.income.rub), /19,7/);
});

test('расход, доход и накопления меняют только свой раздел', () => {
  let state = createSeedState();
  const expense = addOperation(state, operation({ categoryId: 'exp-phone', amount: 1000 }));
  assert.equal(expense.ok, true);
  state = expense.state;
  assert.equal(state.sections.expenses.find((item) => item.id === 'exp-phone').amountRub, 2000);
  assert.equal(sectionTotals(state.sections.expenses).rub, 147500);
  assert.equal(sectionTotals(state.sections.income).rub, 254000);
  assert.equal(sectionTotals(state.sections.assets).rub, 204706);

  state = addOperation(state, operation({
    type: 'income',
    categoryId: 'inc-extra',
    categoryName: 'Дополнительный доход',
    amount: 5000
  })).state;
  assert.equal(state.sections.income.find((item) => item.id === 'inc-extra').amountRub, 5000);
  assert.equal(sectionTotals(state.sections.expenses).rub, 147500);

  state = addOperation(state, operation({
    type: 'savings_in',
    categoryId: 'asset-deposit',
    categoryName: 'Вклад',
    amount: 500
  })).state;
  assert.equal(state.sections.assets.find((item) => item.id === 'asset-deposit').amountRub, 152017);
  assert.equal(sectionTotals(state.sections.income).rub, 259000);
  assert.equal(sectionTotals(state.sections.expenses).rub, 147500);
  const period = periodTotals(state, periodRange(2026, 12));
  assert.equal(period.income.rub, 5000);
  assert.equal(period.expenses.rub, 1000);
  assert.deepEqual(savingsDelta(state.operations, periodRange(2026, 12)), { rub: 500, usd: 0 });
});

test('долларовая операция не переписывает рублёвую колонку', () => {
  const result = addOperation(createSeedState(), operation({
    type: 'income',
    categoryName: 'Валютный доход',
    currency: 'USD',
    amount: 10,
    rateAtTime: 100
  }));
  const created = result.state.sections.income.find((item) => item.name === 'Валютный доход');
  assert.equal(created.amountUsd, 10);
  assert.equal(created.amountRub, null);
  const totals = sectionTotals(result.state.sections.income);
  const frozen = { ...totals };
  assert.equal(approximateTotal(totals, 100, 'RUB'), 255000);
  assert.deepEqual(totals, frozen);
});

test('редактирование и удаление операции возвращают прежнюю сумму', () => {
  const added = addOperation(createSeedState(), operation({ categoryId: 'exp-phone', amount: 1000 }));
  const id = added.state.operations[0].id;
  const moved = updateOperation(added.state, id, operation({
    categoryId: 'exp-fuel',
    categoryName: 'Бензин',
    amount: 300
  }));
  assert.equal(moved.state.sections.expenses.find((item) => item.id === 'exp-phone').amountRub, 1000);
  assert.equal(moved.state.sections.expenses.find((item) => item.id === 'exp-fuel').amountRub, 4300);
  const removed = deleteOperation(moved.state, id);
  assert.equal(removed.state.sections.expenses.find((item) => item.id === 'exp-fuel').amountRub, 4000);
  assert.equal(removed.state.operations.length, 0);
});

test('недостаточно средств и отрицательные суммы отклоняются без изменения данных', () => {
  const state = createSeedState();
  const frozen = JSON.stringify(state);
  const failed = addOperation(state, operation({
    type: 'savings_out',
    categoryId: 'asset-cash',
    categoryName: 'Свободные средства',
    amount: 23001
  }));
  assert.equal(failed.ok, false);
  assert.match(failed.error, /Недостаточно средств/);
  assert.equal(JSON.stringify(state), frozen);
  assert.equal(parseMoney('-5').ok, false);
  assert.equal(parseMoney('10.999').ok, false);
  assert.equal(parseDate('2026-02-31').ok, false);
  assert.equal(patchCategory(state, 'expenses', 'exp-food', { amountRub: -1 }).ok, false);
});

test('категорию с операциями нельзя удалить, пустую можно', () => {
  const added = addOperation(createSeedState(), operation({ categoryId: 'exp-phone' }));
  assert.equal(deleteCategory(added.state, 'expenses', 'exp-phone').ok, false);
  const removed = deleteCategory(added.state, 'income', 'inc-other');
  assert.equal(removed.ok, true);
  assert.equal(removed.state.sections.income.some((item) => item.id === 'inc-other'), false);
  const duplicate = addCategory(createSeedState(), 'expenses', { name: 'квартира', amountRub: 1 });
  assert.equal(duplicate.ok, false);
});

test('период, график и поиск не считают перевод доходом', () => {
  let state = createSeedState();
  state = addOperation(state, operation({
    type: 'savings_in',
    categoryName: 'Вклад',
    categoryId: 'asset-deposit',
    date: '2026-01-15',
    amount: 100
  })).state;
  state = addOperation(state, operation({
    type: 'expense',
    categoryId: 'exp-invest',
    categoryName: 'Инвестиции',
    date: '2026-01-20',
    amount: 50
  })).state;
  state = addOperation(state, operation({
    type: 'income',
    categoryName: 'Подработка',
    date: '2026-02-02',
    amount: 80,
    currency: 'USD',
    rateAtTime: 90
  })).state;
  assert.deepEqual(periodRange(2024, 2), { from: '2024-02-01', to: '2024-02-29' });
  assert.deepEqual(periodRange(2026, 2), { from: '2026-02-01', to: '2026-02-28' });
  assert.equal(periodTotals(state, periodRange(2026, 1)).income.rub, 0);
  assert.equal(periodTotals(state, periodRange(2026, 1)).expenses.rub, 50);
  assert.equal(periodTotals(state, periodRange(2026, 1)).investments.rub, 50);
  assert.deepEqual(savingsDelta(state.operations, periodRange(2026, 1)), { rub: 100, usd: 0 });
  const flow = monthlyFlow(state.operations, 2026, 'NATIVE_RUB', 90);
  assert.equal(flow.expense[0], 50);
  assert.equal(flow.income[1], 0);
  const approx = monthlyFlow(state.operations, 2026, 'APPROX_RUB', 90);
  assert.equal(approx.income[1], 7200);
  const found = filterOperations(state.operations, { text: 'подработ', currency: 'USD' });
  assert.equal(found.length, 1);
  const sorted = sortOperations(state.operations, 'amount', 'desc', 90);
  assert.equal(sorted[0].currency, 'USD');
});

test('курс из ответа Frankfurter и ошибка сети не затирают прежний курс', async () => {
  assert.deepEqual(parseFrankfurterPayload({
    date: '2026-12-02',
    base: 'USD',
    quote: 'RUB',
    rate: 82.86
  }), { rubPerUsd: 82.86, rateDate: '2026-12-02' });
  assert.throws(() => parseFrankfurterPayload({ base: 'EUR', quote: 'USD', rate: 1.1 }), /доллара к рублю/);
  const previous = { rubPerUsd: 90, rateDate: '2026-12-01', fetchedAt: '2026-12-01T08:00:00.000Z', lastError: null };
  const failed = await loadFreshRate(previous, async () => {
    throw Object.assign(new Error('offline'), { name: 'TypeError' });
  });
  assert.equal(failed.rubPerUsd, 90);
  assert.equal(failed.rateDate, previous.rateDate);
  assert.match(failed.lastError, /offline/);
  const timedOut = mergeRateFailure(previous, { name: 'AbortError' });
  assert.match(timedOut.lastError, /ожидания/);
  assert.equal(timedOut.rubPerUsd, 90);
  const fresh = await loadFreshRate(previous, async () => ({
    ok: true,
    async text() {
      return JSON.stringify({ date: '2026-12-02', base: 'usd', quote: 'rub', rate: 82.845 });
    }
  }));
  assert.equal(fresh.rubPerUsd, 82.845);
  assert.equal(fresh.rateDate, '2026-12-02');
  assert.equal(fresh.lastError, null);
  assert.equal(needsRefresh(fresh, new Date(fresh.fetchedAt).getTime() + 1000), false);
  assert.equal(isRateStale(previous, new Date('2026-12-03T12:00:00.000Z').getTime()), true);
});

test('копия и CSV сохраняют суммы как есть и защищают текст', () => {
  const added = addOperation(createSeedState(), operation({
    categoryId: 'exp-phone',
    amount: 1000,
    comment: '=cmd;'
  }));
  const raw = serializeBackup(added.state, { rubPerUsd: 92.5, rateDate: '2026-12-03', fetchedAt: '2026-12-03T00:00:00.000Z' });
  const parsed = parseBackup(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.state.sections.expenses.find((item) => item.id === 'exp-phone').amountRub, 2000);
  assert.equal(parsed.rate.rubPerUsd, 92.5);
  assert.equal(parsed.rate.rateDate, '2026-12-03');
  const legacy = parseBackup(raw.replace('"rateDate"', '"cbrDate"'));
  assert.equal(legacy.ok, true);
  assert.equal(legacy.rate.rateDate, '2026-12-03');
  assert.equal(parseBackup('{"format":"other"}').ok, false);
  const normalized = normalizeStoredState(parsed.state);
  assert.equal(normalized.ok, true);
  const csv = operationsToCsv(added.state.operations);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes(';'));
  assert.ok(csv.includes(`'=cmd;`));
  const report = reportToCsv(createSeedState(), { rubPerUsd: 90, rateDate: '2026-12-03' });
  assert.ok(report.includes('146500,00'));
  assert.ok(report.includes('254000,00'));
  assert.ok(report.includes('204706,00'));
});
