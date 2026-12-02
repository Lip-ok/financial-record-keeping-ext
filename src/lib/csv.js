import { approximateTotal, sectionTotals, snapshot } from './model.js';

const TYPE_LABELS = {
  income: 'Доход',
  expense: 'Расход',
  savings_in: 'Пополнение накоплений',
  savings_out: 'Снятие накоплений'
};

function csvCell(value) {
  let text = value == null ? '' : String(value);
  const numeric = /^-?\d+(,\d+)?$/;
  if (!numeric.test(text) && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[";\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(rows) {
  const lines = rows.map((row) => row.map(csvCell).join(';'));
  return `\uFEFF${lines.join('\r\n')}`;
}

function moneyCell(value) {
  if (value == null) return '';
  return value.toFixed(2).replace('.', ',');
}

export function operationsToCsv(operations) {
  const rows = [['Дата', 'Тип', 'Категория', 'Комментарий', 'Валюта', 'Сумма', 'Курс USD/RUB']];
  const sorted = [...operations].sort((left, right) => (left.date < right.date ? 1 : left.date > right.date ? -1 : 0));
  for (const operation of sorted) {
    rows.push([
      operation.date,
      TYPE_LABELS[operation.type] || operation.type,
      operation.categoryName,
      operation.comment,
      operation.currency,
      moneyCell(operation.amount),
      operation.rateAtTime == null ? '' : String(operation.rateAtTime).replace('.', ',')
    ]);
  }
  return toCsv(rows);
}

export function reportToCsv(state, rate) {
  const titles = { income: 'Доходы', expenses: 'Расходы', assets: 'Накопления' };
  const rows = [['Раздел', 'Название', 'Сумма в рублях', 'Сумма в долларах', 'Инвестиция']];
  for (const key of ['income', 'expenses', 'assets']) {
    for (const item of state.sections[key]) {
      rows.push([
        titles[key],
        item.name,
        moneyCell(item.amountRub),
        moneyCell(item.amountUsd),
        item.isInvestment ? 'да' : ''
      ]);
    }
    const totals = sectionTotals(state.sections[key]);
    rows.push([titles[key], 'ИТОГО', moneyCell(totals.rub), moneyCell(totals.usd), '']);
  }

  const metrics = snapshot(state);
  const target = state.settings.displayCurrency === 'USD' ? 'USD' : 'RUB';
  rows.push([]);
  rows.push(['Показатель', 'Рубли', 'Доллары', 'Ориентир', 'Валюта ориентира']);
  const line = (label, totals) => rows.push([
    label,
    moneyCell(totals.rub),
    moneyCell(totals.usd),
    moneyCell(approximateTotal(totals, rate?.rubPerUsd, target)),
    target
  ]);
  line('Доходы', metrics.income);
  line('Расходы', metrics.expenses);
  line('Разница', metrics.balance);
  line('Накопления', metrics.assets);
  line('Инвестиции', metrics.investments);
  rows.push(['Курс USD/RUB', rate?.rubPerUsd == null ? '' : String(rate.rubPerUsd).replace('.', ','), 'Дата курса', rate?.rateDate || rate?.cbrDate || '', '']);
  return toCsv(rows);
}
