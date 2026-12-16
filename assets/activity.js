import {
  api, button, closeDialog, command, decimal, disabled, facts, field, label, modal, nice, node, panel,
  report, request, scoped, select, show, stamp, table, today, ymd,
} from './console.js';
import { lineChart } from './charts.js';

const columns = {
  trades: { id: 'ID', symbol: 'Symbol', kind: 'Kind', state: 'State', at: 'Date' },
  orders: {
    id: 'ID', level: 'Level', symbol: 'Symbol', side: 'Side', order_type: 'Type',
    quantity: 'Shares', filled_qty: 'Filled', state: 'State', details: 'Actions',
  },
  executions: {
    id: 'ID', order_id: 'Child', at: 'Executed', side: 'Side', quantity: 'Shares',
    price: 'Price', state: 'Status',
  },
  pnl_trades: {
    id: 'Trade ID', owner: 'Strategy', symbol: 'Symbol', at: 'Last Execution',
    executions: 'Fills', closed_qty: 'Closed Shares', allocated_fees_usd: 'Closing Fees',
    net_pnl_usd: 'Realized P&L',
  },
};
const presets = [['1d', 1], ['1w', 7], ['1month', 30]];
const cohortNames = {
  submitted: 'Trade Instructions', dispatched: 'Physical Children Sent',
  timed: 'Timed Children', original: 'Original Broker Fills',
};
let activityFilter = null, pnlFilter = null;
const selection = { trade: null, execution: null, tradeOpen: false };

export function resetActivitySelection() {
  selection.trade = selection.execution = null;
  selection.tradeOpen = false;
}

export function clearActivity() {
  activityFilter = pnlFilter = null;
  resetActivitySelection();
}

export function openActivity(filter) {
  activityFilter = filter;
  resetActivitySelection();
  selection.trade = filter.id ?? null;
  location.hash = 'trades';
}

function presetDates(days) {
  const end = today(), start = new Date(end + 'T00:00:00Z');
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { from: start.toISOString().slice(0, 10), to: end };
}

function rangeButtons(filter, reload) {
  const group = node('div', null, 'chart-ranges');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'History range');
  for (const [name, days] of presets) {
    const range = presetDates(days);
    const control = button(name, () => {
      Object.assign(filter, range);
      delete filter.id;
      resetActivitySelection();
      reload();
    });
    control.setAttribute('aria-pressed', String(filter.from === range.from && filter.to === range.to));
    group.append(control);
  }
  return group;
}

function dateFields(filter, reload) {
  const bar = node('div', null, 'filters trade-filters');
  const from = field(filter.from, 'date'), to = field(filter.to, 'date');
  const search = field(filter.search, 'search');
  search.placeholder = 'ID, symbol, state…';
  const update = (changed) => {
    if (!from.value || !to.value) return;
    if (from.value > to.value) {
      if (changed === from) to.value = from.value;
      else from.value = to.value;
    }
    Object.assign(filter, { from: from.value, to: to.value, search: search.value });
    resetActivitySelection();
    reload();
  };
  from.onchange = () => update(from);
  to.onchange = () => update(to);
  search.onchange = () => update(search);
  bar.append(label('From', from), label('To', to), label('Search Trades', search));
  if (filter.cohort || filter.id) {
    bar.append(
      node('span', cohortNames[filter.cohort] || 'Trade ' + filter.id, 'badge'),
      button('Clear Linked Filter', () => {
        delete filter.cohort;
        delete filter.id;
        resetActivitySelection();
        reload();
      }),
    );
  }
  return bar;
}

function split(left, right) {
  const row = node('div', null, 'activity-row');
  row.append(left, right);
  return row;
}

const loading = (text) => node('p', text, 'empty');
const recordUrl = (kind, params) => scoped(api + '/records/' + kind, params);
const chartUrl = (kind, range) => scoped(api + '/history/' + kind, range);

async function tradeActivity(id) {
  try {
    return await request(recordUrl('trade-activity', { id }));
  } catch (error) {
    if (error.status !== 404 || error.code !== 'BROWSER') throw error;
  }

  // An already-running writer may still serve activity at the original route.
  try {
    return await request(scoped(api + '/trade-activity/' + id));
  } catch (error) {
    if (error.status === 404 && error.code === 'NON_JSON')
      throw new Error('Restart trade_engine (console) to load the Trade Timeline.');
    if (error.status === 404 && error.code === 'ROUTE')
      throw new Error('Restart trade_engine (serve) to load the Trade Timeline.');
    throw error;
  }
}

function recordTable(target, kind, params, page, current, pick = null, selected = null, cell = null) {
  const rows = page.items.slice();
  const keys = Object.keys(columns[kind]);
  function highlight() {
    if (!selected) return;
    for (const [i, row] of target.querySelectorAll('tbody tr').entries()) {
      const chosen = selected() === rows[i].id;
      row.classList.toggle('chosen', chosen);
      if (chosen) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
  }
  function draw() {
    const choose = pick && ((i) => { pick(rows[i]); highlight(); });
    const values = rows.map((r) => keys.map((key) => cell?.(r, key) ?? show(r[key], key)));
    const paging = node('div', null, 'record-paging');
    paging.append(node('span', rows.length + ' of ' + page.total + ' records', 'muted'));
    if (page.next_cursor) paging.append(button('Load More', async (event) => {
      const control = event.currentTarget;
      control.disabled = true;
      try {
        const result = await request(recordUrl(kind, { ...params, cursor: page.next_cursor }));
        if (!current()) return;
        page = result;
        rows.push(...result.items);
        draw();
      } catch (error) {
        if (current()) report(error);
      } finally {
        control.disabled = false;
      }
    }));
    target.replaceChildren(table(Object.values(columns[kind]), values, choose), paging);
    highlight();
  }
  draw();
  return highlight;
}

function detail(row, kind) {
  const box = node('div', null, 'detail');
  if (!row) return loading('Select an execution to see its details.');
  const name = { trades: 'Trade', orders: 'Order', executions: 'Execution' }[kind];
  box.append(node('h3', name + ' ' + row.id));
  const write = !disabled() && row.owner != null;
  if (kind !== 'executions') {
    const order = kind === 'orders';
    const active = ['WORKING', 'QUEUED', 'ACCEPTED'].includes(order ? row.source_state : row.state);
    const orderLive = active && ![
      'FILLED', 'CANCELLED', 'EXPIRED', 'REJECTED', 'REPLACED', 'CANCEL_PENDING',
    ].includes(row.state);
    const amend = write && (order
      ? orderLive && ['market', 'limit'].includes(row.order_type) && !row.group_ref
        && row.purpose === 'ordinary' && !['UNKNOWN', 'SUBMITTING', 'REPLACE_PENDING'].includes(row.state)
      : active && (row.kind === 'trade' || (row.kind === 'exposure' && row.state === 'WORKING'
        && Number(row.total_qty) !== 0 && Number(row.exposure) !== 0)));
    const form = node('div', null, 'form-grid');
    const qty = field(order ? row.quantity : row.total_qty, 'number');
    qty.min = '0';
    qty.step = 'any';
    qty.disabled = !amend;
    form.append(label('Total Shares', qty));
    const terms = () => ({ qty: qty.value });
    let orderTerms = terms;
    if (order) {
      const allowed = [['market', 'MARKET'], ['limit', 'LIMIT']];
      if (!allowed.some(([type]) => type === row.order_type))
        allowed.push([row.order_type, nice(row.order_type)]);
      const type = select(allowed, row.order_type);
      const tif = select([['day', 'DAY'], ['gtc', 'GTC']], row.time_in_force);
      const price = field(row.limit_price == null ? '' : decimal(row.limit_price), 'number');
      let priceEdited = false;
      price.oninput = () => { priceEdited = true; };
      price.step = 'any';
      type.disabled = tif.disabled = !amend;
      price.disabled = !amend || type.value !== 'limit';
      type.onchange = () => { price.disabled = !amend || type.value !== 'limit'; };
      form.append(label('Order Type', type), label('Limit Price', price), label('Time In Force', tif));
      orderTerms = () => ({
        ...terms(), order_type: type.value, time_in_force: tif.value,
        ...(type.value === 'limit' ? {
          limit_price: priceEdited || row.limit_price == null ? price.value : row.limit_price,
        } : {}),
      });
    }
    box.append(form);
    const spec = { owner: row.owner, id: row.id, revision: row.revision };
    const controls = node('div', null, 'actions');
    controls.append(
      button(order ? 'Amend order' : 'Amend trade', () => command({
        action: order ? 'amend_order' : 'amend_trade', ...spec, terms: orderTerms(),
      }), 'primary', !amend),
      button(order ? 'Cancel Order' : 'Cancel Instruction', () => command({
        action: order ? 'cancel_order' : 'cancel_trade', ...spec,
      }), 'danger', !write || !(order ? orderLive : active)),
    );
    box.append(controls);
  }
  const values = facts(Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'id')
    .map(([k, v]) => [nice(k), show(v, k)])), 'fields');
  values.tabIndex = -1;
  if (kind === 'executions')
    box.append(button('Review execution', () => values.focus(), 'text-button'));
  box.append(values);
  return box;
}

function disclosure(title) {
  const root = node('details', null, 'record-disclosure');
  const body = node('div');
  root.append(node('summary', title), body);
  root.hidden = true;
  return { root, body };
}

const severityNames = {
  normal: 'Normal',
  recoverable: 'Recoverable',
  unrecoverable: 'Unrecoverable',
};

function timeline(events, trade) {
  const key = node('div', null, 'timeline-key muted');
  for (const [severity, name] of Object.entries(severityNames)) {
    const label = node('span', name);
    label.prepend(node('i', null, 'timeline-dot ' + severity));
    key.append(label);
  }
  const list = node('ol', null, 'trade-timeline');
  list.tabIndex = 0;
  list.setAttribute('aria-label', 'Trade ' + trade.id + ' lifecycle');
  for (const event of events) {
    const severity = event.severity || 'normal';
    const item = node('li');
    item.dataset.severity = severity;
    const marker = node('span', null, 'timeline-marker');
    marker.setAttribute('aria-hidden', 'true');
    marker.append(node('i', null, 'timeline-dot ' + severity));
    const body = node('div', null, 'timeline-event');
    const time = node('time', stamp(event.at, true));
    time.dateTime = event.at;
    const heading = node('div', null, 'timeline-event-heading');
    heading.append(node('strong', event.title), time);
    const description = [];
    if (event.instruction_id != null && event.instruction_id !== trade.id)
      description.push('Trade ' + event.instruction_id);
    if (event.symbol && event.symbol !== trade.symbol) description.push(event.symbol);
    if (event.order_id != null) description.push((event.order_level ?? 'Order') + ' ' + event.order_id);
    if (event.command_id != null) description.push('Command ' + event.command_id);
    if (event.quantity != null) description.push(event.quantity + ' shares' +
      (event.price != null ? ' @ ' + decimal(event.price) : ''));
    if (event.detail) description.push(event.detail);
    if (event.estimated) description.push('Estimated send time');
    body.append(node('span', severityNames[severity], 'visually-hidden'), heading);
    if (description.length) body.append(node('p', description.join(' · '), 'muted'));
    item.append(marker, body);
    list.append(item);
  }
  return [key, list];
}

function orderAction(row, key) {
  if (key !== 'details') return null;
  const control = button('Details', () => modal('Order Details', [detail(row, 'orders')],
    [button('Close', closeDialog)]), 'text-button');
  control.setAttribute('aria-label', 'Details for order ' + row.id);
  return control;
}

async function tradesScreen(root, filter, current, reload) {
  const range = { from: filter.from, to: filter.to };
  const tradeParams = {
    ...range, search: filter.search, id: filter.id,
    cohort: filter.cohort === 'submitted' ? filter.cohort : null,
  };
  const tradeList = node('div'), orderList = node('div'), executionList = node('div');
  const tradeInfo = disclosure('Trade Details');
  tradeInfo.root.open = selection.tradeOpen;
  tradeInfo.root.ontoggle = () => { if (current()) selection.tradeOpen = tradeInfo.root.open; };
  const tradeTimeline = node('div', null, 'trade-timeline-content'), executionInfo = node('div');
  const clearTrade = button('Clear Trade Selection', () => chooseTrade(null), 'text-button');
  const orderHeading = node('div', null, 'order-picker-tools');
  const tradeContext = node('span', '', 'muted');
  clearTrade.hidden = true;
  orderHeading.append(tradeContext, clearTrade);
  const graph = node('div');
  graph.append(loading('Loading positions…'));
  const chart = panel('Position History', rangeButtons(filter, reload), graph);
  const tradePicker = panel('Trade Picker', dateFields(filter, reload), tradeList, tradeInfo.root);
  const orders = panel('Orders', orderHeading, orderList);
  const timelinePanel = panel('Trade Timeline', tradeTimeline);
  timelinePanel.classList.add('trade-timeline-panel');
  const executionPicker = panel('Executions', executionList);
  const executionDetails = panel('Execution Details', executionInfo);
  root.replaceChildren(split(tradePicker, timelinePanel), split(orders, chart),
    split(executionPicker, executionDetails));
  let trade = null, highlightTrade = () => {}, selectionRequest = 0;
  const refreshControls = () => {
    tradeInfo.body.replaceChildren(...(trade ? [detail(trade, 'trades')] : []));
    tradeInfo.root.hidden = !trade;
  };

  function chooseExecution(row) {
    selection.execution = row?.id ?? null;
    executionInfo.replaceChildren(detail(row, 'executions'));
  }
  function chooseTrade(row) {
    if (selection.trade === (row?.id ?? null)) return;
    selection.trade = row?.id ?? null;
    selection.execution = null;
    tradeInfo.root.open = false;
    trade = row;
    highlightTrade();
    refreshControls();
    loadSelection();
  }

  function loadSelection() {
    const ticket = ++selectionRequest;
    const stillCurrent = () => current() && ticket === selectionRequest;
    const chosen = trade;
    tradeContext.textContent = chosen
      ? ['Trade ' + chosen.id, chosen.symbol].filter(Boolean).join(' · ')
      : 'All trades in range';
    clearTrade.hidden = !chosen;
    const params = {
      ...range, trade_id: chosen?.id,
      cohort: ['dispatched', 'timed'].includes(filter.cohort) ? filter.cohort : null,
    };
    orderList.replaceChildren(loading('Loading orders…'));
    const orderTask = request(recordUrl('orders', params)).then((page) => {
      if (stillCurrent()) recordTable(orderList, 'orders', params, page, stillCurrent,
        null, null, orderAction);
    }).catch((error) => {
      if (stillCurrent()) orderList.replaceChildren(loading(error.message));
    });

    executionInfo.replaceChildren(detail(null, 'executions'));
    if (!chosen) {
      tradeTimeline.replaceChildren(loading('Select a trade to see its lifecycle.'));
      if (filter.cohort !== 'original') {
        executionList.replaceChildren(loading('Select a trade to see its executions.'));
        return orderTask;
      }
      const fillsParams = { ...range, cohort: 'original' };
      executionList.replaceChildren(loading('Loading fills…'));
      const fillsTask = request(recordUrl('executions', fillsParams)).then((page) => {
        if (stillCurrent()) recordTable(executionList, 'executions', fillsParams,
          page, stillCurrent, chooseExecution, () => selection.execution);
      }).catch((error) => {
        if (stillCurrent()) executionList.replaceChildren(loading(error.message));
      });
      return Promise.all([orderTask, fillsTask]);
    }

    tradeTimeline.replaceChildren(loading('Loading trade timeline…'));
    executionList.replaceChildren(loading('Loading executions…'));
    const activityTask = tradeActivity(chosen.id).then((result) => {
      if (!stillCurrent()) return;
      tradeTimeline.replaceChildren(...timeline(result.events, chosen));
      const rows = result.executions;
      recordTable(executionList, 'executions', {}, { items: rows, total: rows.length },
        stillCurrent, chooseExecution, () => selection.execution);
      chooseExecution(rows.find((row) => row.id === selection.execution));
    }).catch((error) => {
      if (!stillCurrent()) return;
      tradeTimeline.replaceChildren(loading(error.message));
      executionList.replaceChildren(loading('Trade executions are unavailable.'));
    });
    return Promise.all([orderTask, activityTask]);
  }

  const chartTask = (async () => {
    try {
      const data = await request(chartUrl('positions', range));
      if (current()) graph.replaceChildren(lineChart(data, {
        title: 'Net position in shares by symbol', empty: 'No positions during this range.',
      }));
      return data;
    } catch (error) {
      if (current()) graph.replaceChildren(loading(error.message));
      return null;
    }
  })();
  const listTask = (async () => {
    tradeList.append(loading('Loading trades…'));
    try {
      const page = await request(recordUrl('trades', tradeParams));
      if (!current()) return null;
      trade = page.items.find((row) => row.id === selection.trade) ?? null;
      if (!trade) resetActivitySelection();
      highlightTrade = recordTable(tradeList, 'trades', tradeParams, page, current,
        chooseTrade, () => selection.trade);
      refreshControls();
      await loadSelection();
      return page;
    } catch (error) {
      if (current()) {
        tradeList.replaceChildren(loading(error.message));
        await loadSelection();
      }
      return null;
    }
  })();
  const [data, page] = await Promise.all([chartTask, listTask]);
  return { at: page?.at ?? data?.at, sequence: page?.sequence ?? data?.sequence, refreshControls };
}

async function pnlScreen(root, filter, current, reload) {
  const totals = node('div', null, 'pnl-totals');
  const graph = node('div'), list = node('div');
  graph.append(loading('Loading P&L history…'));
  list.append(loading('Loading trades…'));
  root.replaceChildren(totals, panel('P&L History', rangeButtons(filter, reload), graph),
    panel('Trade P&L', list));
  const [chart, records] = await Promise.allSettled([
    request(chartUrl('pnl', filter)), request(recordUrl('pnl_trades', filter)),
  ]);
  if (!current()) return {};
  const data = chart.status === 'fulfilled' ? chart.value : null;
  totals.replaceChildren(facts({
    'Total Realized P&L': data?.current?.realized_usd ?? 'Unavailable',
    'Current Unrealized P&L': data?.current?.unrealized_usd ?? 'Unavailable',
  }));
  graph.replaceChildren(data ? lineChart(data, {
    title: 'Realized and unrealized P&L in USD', currency: true, empty: 'No P&L history during this range.',
  }) : loading(chart.reason.message));
  if (data?.note) graph.append(node('p', data.note, 'muted'));
  if (records.status === 'fulfilled') {
    recordTable(list, 'pnl_trades', filter, records.value, current, null, null, (r, key) => {
      if (key !== 'id') return null;
      return button(r.id, () => openActivity({ id: r.id, from: ymd(r.trade_at), to: filter.to }),
        'text-button');
    });
  } else list.replaceChildren(loading(records.reason.message));
  return { at: data?.at ?? records.value?.at, sequence: data?.sequence ?? records.value?.sequence };
}

export function activityScreen(root, kind, current, reload) {
  if (kind === 'trades')
    return tradesScreen(root, (activityFilter ??= presetDates(1)), current, reload);
  return pnlScreen(root, (pnlFilter ??= presetDates(1)), current, reload);
}
