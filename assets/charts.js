import { button, node, stamp } from './console.js';
import { demo } from './console_mode.js';

const colors = ['#1b694e', '#315fa8', '#a65314', '#883b86', '#14757b', '#a3384d', '#625091', '#71630e'];
const shares = new Intl.NumberFormat('en-US', { maximumFractionDigits: 9 });
const axisShares = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', signDisplay: 'negative' });
const timeZone = demo?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const hour = new Intl.DateTimeFormat('en-US', {
  timeZone, hour: 'numeric', minute: '2-digit',
});
const day = new Intl.DateTimeFormat('en-US', {
  timeZone, month: 'short', day: 'numeric',
});

function previousIndex(values, at) {
  let low = 0, high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (values[mid] <= at) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

function timeScale(start, end, timeBreaks = []) {
  const intervals = timeBreaks.map(([a, b]) => [Date.parse(a), Date.parse(b)]);
  start = intervals.find(([a, b]) => a <= start && start < b)?.[1] ?? start;
  end = intervals.find(([a, b]) => a < end && end <= b)?.[0] ?? end;
  const cuts = intervals.filter(([a, b]) => start < a && b < end);
  const elapsed = (at) => cuts.reduce((total, [a, b]) => total - Math.max(0, Math.min(at, b) - a), at - start);
  function timestamp(offset) {
    let at = start + offset;
    for (const [a, b] of cuts) {
      if (at < a) break;
      at += b - a;
    }
    return at;
  }
  return { start, end, elapsed, timestamp, duration: elapsed(end),
    contains: (at) => at >= start && at <= end && !cuts.some(([a, b]) => a < at && at < b) };
}

function axis(series, money) {
  let lo = 0, hi = 0;
  for (const item of series) for (const value of item.values) {
    if (value == null) continue;
    lo = Math.min(lo, value);
    hi = Math.max(hi, value);
  }
  const raw = Math.max((hi - lo) / 4, money ? 0.01 : 0.000001);
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(money ? 0.01 : 0, unit * ([1, 2, 5, 10].find((n) => n >= raw / unit) ?? 10));
  const bottom = Math.floor(lo / step), top = Math.max(bottom + 1, Math.ceil(hi / step));
  const ticks = [];
  for (let i = bottom; i <= top; i++) ticks.push(i * step);
  return ticks;
}

export function lineChart(data, { title, currency = false, empty }) {
  const root = node('div', null, 'chart');
  const scale = data && timeScale(Date.parse(data.start), Date.parse(data.end), data.timeBreaks);
  const series = data?.series.map(({ name, points, step = !currency || name === 'Realized P&L' }, i) => {
    const color = colors[i % colors.length];
    const samples = points.map(([time, value]) => [Date.parse(time), value]).filter(([at]) => scale.contains(at));
    const times = samples.map(([at]) => at);
    const elapsed = times.map(scale.elapsed);
    const values = samples.map(([, value]) => value == null ? null : Number(value));
    return { name, color, step, times, elapsed, values, hidden: false, pattern: i >= colors.length ? [6, 3] : [] };
  });
  if (!series?.some(({ values }) => values.some((value) => value != null))) {
    root.append(node('p', empty, 'chart-empty'));
    return root;
  }
  const legend = node('div', null, 'chart-legend');
  for (const item of series) {
    const toggle = button(item.name, () => {
      item.hidden = !item.hidden;
      toggle.setAttribute('aria-pressed', String(!item.hidden));
      draw();
    }, 'chart-series');
    toggle.setAttribute('aria-pressed', 'true');
    const swatch = node('span', null, 'chart-swatch');
    swatch.style.backgroundColor = item.color;
    toggle.prepend(swatch);
    legend.append(toggle);
  }
  const canvas = node('canvas', title, 'chart-canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', title + '. Use the arrow keys to read values.');
  const readout = node('output', null, 'chart-readout');
  root.append(legend, canvas, readout);
  const context = canvas.getContext('2d');
  if (!context) return root;
  let cursor = null, plot, dates = [];

  function draw() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    const pixels = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== pixels[0] || canvas.height !== pixels[1])
      [canvas.width, canvas.height] = pixels;
    const ctx = context;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.font = '11px system-ui, sans-serif';
    const visible = series.filter((item) => !item.hidden);
    dates = [...new Set(visible.flatMap((item) => item.times))].sort((a, b) => a - b);
    const ticks = axis(visible, currency);
    const labels = ticks.map((value) => currency ? usd.format(value) : axisShares.format(value));
    const left = Math.max(...labels.map((label) => ctx.measureText(label).width)) + 12;
    const right = width - 8, top = 12, bottom = height - 25;
    const floor = ticks[0], ceiling = ticks.at(-1);
    const x = (elapsed) => left + elapsed / Math.max(scale.duration, 1) * (right - left);
    const y = (value) => bottom - (value - floor) / (ceiling - floor) * (bottom - top);
    plot = { left, right };
    ctx.fillStyle = '#556d66';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const [i, value] of ticks.entries()) {
      const py = y(value);
      ctx.strokeStyle = value === 0 ? '#a1b9ad' : '#e1e8e2';
      ctx.beginPath();
      ctx.moveTo(left, py);
      ctx.lineTo(right, py);
      ctx.stroke();
      ctx.fillText(labels[i], left - 7, py);
    }
    const tickCount = Math.max(2, Math.min(5, Math.floor((right - left) / 80)));
    const formatter = scale.end - scale.start > 86400000 ? day : hour;
    for (let i = 0; i < tickCount; i++) {
      const elapsed = scale.duration * i / (tickCount - 1);
      ctx.textAlign = i === 0 ? 'left' : i === tickCount - 1 ? 'right' : 'center';
      ctx.fillText(formatter.format(scale.timestamp(elapsed)), x(elapsed), bottom + 15);
    }

    for (const item of visible) {
      ctx.strokeStyle = ctx.fillStyle = item.color;
      ctx.lineWidth = 2;
      ctx.setLineDash(item.pattern);
      let previous = null;
      ctx.beginPath();
      for (const [i, value] of item.values.entries()) {
        if (value == null) {
          previous = null;
          continue;
        }
        const px = x(item.elapsed[i]), py = y(value);
        if (previous == null) ctx.moveTo(px, py);
        else {
          if (item.step) ctx.lineTo(px, previous);
          ctx.lineTo(px, py);
        }
        previous = py;
      }
      ctx.stroke();
      ctx.setLineDash([]);
      for (const [i, value] of item.values.entries()) {
        if (value == null || item.values[i - 1] != null || item.values[i + 1] != null) continue;
        ctx.beginPath();
        ctx.arc(x(item.elapsed[i]), y(value), 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const at = cursor ?? scale.end;
    if (cursor != null) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#718d81';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x(scale.elapsed(at)), top);
      ctx.lineTo(x(scale.elapsed(at)), bottom);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    readout.replaceChildren(node('span', stamp(at)));
    for (const item of visible) {
      const i = previousIndex(item.times, at);
      const value = item.step || item.times[i] === at ? item.values[i] : null;
      if (value == null) continue;
      const detail = currency ? usd.format(value) : shares.format(value) + ' shares';
      readout.append(node('span', item.name + ' ' + detail));
    }
  }
  canvas.onpointermove = (event) => {
    if (!plot || !dates.length) return;
    const fraction = (event.offsetX - plot.left) / (plot.right - plot.left);
    const elapsed = scale.duration * Math.max(0, Math.min(1, fraction));
    const i = previousIndex(dates, scale.timestamp(elapsed));
    const before = dates[i] ?? dates[0], after = dates[i + 1] ?? dates.at(-1);
    cursor = elapsed - scale.elapsed(before) <= scale.elapsed(after) - elapsed ? before : after;
    draw();
  };
  canvas.onpointerleave = canvas.onblur = () => { cursor = null; draw(); };
  canvas.onkeydown = (event) => {
    if (!dates.length || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const i = previousIndex(dates, cursor ?? scale.end);
    cursor = event.key === 'Home' ? dates[0] : event.key === 'End' ? dates.at(-1)
      : dates[Math.min(dates.length - 1, Math.max(0, i + (event.key === 'ArrowLeft' ? -1 : 1)))];
    draw();
  };
  const observer = new ResizeObserver(() => {
    if (canvas.isConnected) draw();
    else observer.disconnect();
  });
  observer.observe(canvas);
  return root;
}
