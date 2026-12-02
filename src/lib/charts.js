import { formatShare } from './money.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(name, attrs = {}) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function emptyNode(text) {
  const paragraph = document.createElement('p');
  paragraph.className = 'chart-empty';
  paragraph.textContent = text;
  return paragraph;
}

function legend(items) {
  const list = document.createElement('ul');
  list.className = 'legend';
  for (const item of items) {
    const row = document.createElement('li');
    const swatch = document.createElement('i');
    swatch.style.background = item.color;
    const label = document.createElement('span');
    label.textContent = item.label;
    row.append(swatch, label);
    if (item.value) {
      const value = document.createElement('b');
      value.textContent = item.value;
      row.append(value);
    }
    list.append(row);
  }
  return list;
}

function compactNumber(value) {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${trimCompact(value / 1_000_000)} млн`;
  if (abs >= 10_000) return `${trimCompact(value / 1000)} тыс.`;
  return String(Math.round(value));
}

function trimCompact(value) {
  const rounded = Math.round(value * 10) / 10;
  return String(rounded).replace('.', ',');
}

export function mountBarChart(host, { labels, series, emptyText, activeIndex = null }) {
  host.replaceChildren();
  const hasValue = series.some((item) => item.values.some((value) => value > 0));
  if (!hasValue) {
    host.append(emptyNode(emptyText));
    return;
  }

  const width = 720;
  const height = 280;
  const pad = { left: 58, right: 12, top: 16, bottom: 36 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const peak = Math.max(...series.flatMap((item) => item.values), 0) * 1.15 || 1;
  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img' });
  svg.setAttribute('aria-label', 'Доходы и расходы по месяцам');

  for (let step = 0; step <= 4; step += 1) {
    const value = (peak * step) / 4;
    const y = pad.top + plotH - (value / peak) * plotH;
    svg.append(svgEl('line', { x1: pad.left, x2: width - pad.right, y1: y, y2: y, class: 'grid' }));
    const label = svgEl('text', { x: pad.left - 8, y: y + 4, 'text-anchor': 'end' });
    label.textContent = compactNumber(value);
    svg.append(label);
  }

  const groupW = plotW / labels.length;
  const barW = Math.min(14, (groupW * 0.62) / series.length);
  labels.forEach((label, index) => {
    const text = svgEl('text', {
      x: pad.left + groupW * index + groupW / 2,
      y: height - 12,
      'text-anchor': 'middle'
    });
    text.textContent = label;
    svg.append(text);
    series.forEach((item, seriesIndex) => {
      const value = item.values[index] || 0;
      const barH = (value / peak) * plotH;
      const x = pad.left + groupW * index + groupW / 2 - (series.length * barW) / 2 + seriesIndex * barW;
      const rect = svgEl('rect', {
        x,
        y: pad.top + plotH - barH,
        width: Math.max(barW - 3, 2),
        height: Math.max(barH, 0),
        rx: 3,
        fill: item.color
      });
      if (activeIndex != null && index !== activeIndex) rect.setAttribute('opacity', '0.35');
      svg.append(rect);
    });
  });

  host.append(svg, legend(series.map((item) => ({ label: item.name, color: item.color }))));
}

export function mountLineChart(host, { labels, values, emptyText, color, activeIndex = null }) {
  host.replaceChildren();
  if (values.every((value) => value === 0)) {
    host.append(emptyNode(emptyText));
    return;
  }

  const width = 720;
  const height = 280;
  const pad = { left: 58, right: 12, top: 16, bottom: 36 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min || 1;
  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img' });
  svg.setAttribute('aria-label', 'Динамика накоплений');
  const yFor = (value) => pad.top + plotH - ((value - min) / span) * plotH;
  const groupW = plotW / labels.length;

  for (let step = 0; step <= 4; step += 1) {
    const value = min + (span * step) / 4;
    const y = yFor(value);
    svg.append(svgEl('line', { x1: pad.left, x2: width - pad.right, y1: y, y2: y, class: 'grid' }));
    const label = svgEl('text', { x: pad.left - 8, y: y + 4, 'text-anchor': 'end' });
    label.textContent = compactNumber(value);
    svg.append(label);
  }

  const zeroY = yFor(0);
  svg.append(svgEl('line', { x1: pad.left, x2: width - pad.right, y1: zeroY, y2: zeroY, class: 'zero' }));

  const coords = values.map((value, index) => [
    pad.left + groupW * index + groupW / 2,
    yFor(value)
  ]);
  svg.append(svgEl('polyline', {
    points: coords.map((point) => point.join(',')).join(' '),
    fill: 'none',
    stroke: color,
    'stroke-width': 2.5,
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round'
  }));

  coords.forEach(([x, y], index) => {
    const dot = svgEl('circle', { cx: x, cy: y, r: index === activeIndex ? 5 : 3.5, fill: color });
    if (activeIndex != null && index !== activeIndex) dot.setAttribute('opacity', '0.4');
    svg.append(dot);
    const text = svgEl('text', { x, y: height - 12, 'text-anchor': 'middle' });
    text.textContent = labels[index];
    svg.append(text);
  });

  host.append(svg);
}

export function mountDonut(host, { slices, emptyText, formatValue }) {
  host.replaceChildren();
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  if (!slices.length || total <= 0) {
    host.append(emptyNode(emptyText));
    return;
  }

  const svg = svgEl('svg', { viewBox: '0 0 220 220', role: 'img' });
  svg.setAttribute('aria-label', 'Структура сумм');
  svg.append(svgEl('circle', {
    cx: 110, cy: 110, r: 68, fill: 'none', stroke: '#2a3140', 'stroke-width': 24
  }));

  const radius = 68;
  const circumference = 2 * Math.PI * radius;
  if (slices.length === 1) {
    svg.append(svgEl('circle', {
      cx: 110, cy: 110, r: radius, fill: 'none', stroke: slices[0].color, 'stroke-width': 24
    }));
  } else {
    let offset = 0;
    for (const slice of slices) {
      const length = (slice.value / total) * circumference;
      const ring = svgEl('circle', {
        cx: 110,
        cy: 110,
        r: radius,
        fill: 'none',
        stroke: slice.color,
        'stroke-width': 24,
        'stroke-dasharray': `${length} ${circumference - length}`,
        'stroke-dashoffset': -offset,
        'stroke-linecap': 'butt'
      });
      ring.setAttribute('transform', 'rotate(-90 110 110)');
      svg.append(ring);
      offset += length;
    }
  }

  const layout = document.createElement('div');
  layout.className = 'donut-layout';
  layout.append(svg);
  layout.append(legend(slices.map((slice) => ({
    label: slice.label,
    color: slice.color,
    value: `${formatValue(slice.value)} · ${formatShare(slice.value, total)}`
  }))));
  host.append(layout);
}
