// The demo serves these console requests from a single static, fictional snapshot.
const zone = 'America/New_York';
const offsetFormatter = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
const pageSize = 40;
const intakePaused = new Set();
const localOperations = [];
let nextOperation = 0;
let pending;
let data;
let load;

function error(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

async function snapshot() {
  load ??= fetch(new URL('./snapshot.json', import.meta.url), { credentials: 'omit', redirect: 'error' })
    .then((response) => {
      if (!response.ok) throw new Error('The sample snapshot could not be loaded.');
      return response.json();
    })
    .catch((reason) => {
      load = null;
      throw reason;
    });
  data = await load;
}

function midnight(day) {
  const asUtc = day + 'T00:00:00';
  const offset = offsetFormatter.formatToParts(new Date(asUtc + 'Z'))
    .find((part) => part.type === 'timeZoneName').value.slice(3);
  return Date.parse(asUtc + offset);
}

function range(params, trailingDay = false) {
  const day = data.overview[''].date;
  const from = params.get('from') || day, to = params.get('to') || day;
  if (trailingDay && from === day && to === day) {
    const end = Date.parse(data.overview[''].at);
    return [end - 24 * 60 * 60 * 1000, end];
  }
  if (![from, to].every((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)) || from > to)
    throw error(422, 'DATES', 'Choose a valid inclusive date range.');
  const next = new Date(to + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return [midnight(from), midnight(next.toISOString().slice(0, 10))];
}

function pnlTrades(fills) {
  const effects = new Map(data.records.pnl.filter((row) => row.state === 'Effective').map((row) => [row.id, row]));
  const received = new Map(data.records.trades.map((row) => [row.id, row.at]));
  const grouped = new Map();
  for (const fill of fills) {
    const id = fill.instruction_id;
    if (!grouped.has(id)) grouped.set(id, {
      id, owner: fill.owner, symbol: fill.symbol, trade_at: received.get(id), at: fill.at,
      executions: 0, closed_qty: 0, allocated_fees_usd: 0, net_pnl_usd: 0,
    });
    const row = grouped.get(id);
    if (fill.at > row.at) row.at = fill.at;
    if (['Effective', 'Corrected'].includes(fill.state)) row.executions++;
    const close = effects.get(fill.id);
    if (close) {
      row.closed_qty += Number(close.closed_qty);
      row.allocated_fees_usd += Number(close.allocated_fees_usd);
      row.net_pnl_usd += Number(close.net_pnl_usd);
    }
  }
  return [...grouped.values()];
}

function records(kind, scope, params) {
  const [start, end] = range(params, kind === 'pnl_trades');
  const cohort = params.get('cohort');
  const trade = params.get('trade_id');
  const query = params.get('search')?.trim().toLowerCase();
  const id = params.get('id');
  const source = data.records[kind === 'pnl_trades' ? 'executions' : kind];
  if (!Array.isArray(source)) throw error(404, 'BROWSER', 'Unknown sample record browser.');
  const rows = source.filter((row) => {
    if (scope && row.owner !== scope || trade && String(row.instruction_id) !== trade || id && String(row.id) !== id)
      return false;
    let at = row.at;
    if (cohort === 'submitted' && (row.origin !== 'algorithm' || !['trade', 'exposure'].includes(row.kind)))
      return false;
    if (cohort === 'dispatched' || cohort === 'timed') {
      at = row.first_sent;
      if (cohort === 'timed' && row.first_fill_ms == null) return false;
    }
    if (cohort === 'original') {
      at = row.observed;
      if (row.supersedes_execution_id) return false;
    }
    return at && Date.parse(at) >= start && Date.parse(at) < end &&
      (!query || Object.values(row).some((value) => String(value).toLowerCase().includes(query)));
  });
  const ordered = (kind === 'pnl_trades' ? pnlTrades(rows) : rows)
    .sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id);
  const offset = Number(params.get('cursor') ?? 0);
  if (!Number.isInteger(offset) || offset < 0 || offset % pageSize || (offset && offset >= ordered.length))
    throw error(410, 'CURSOR', 'Refresh the sample records.');
  return {
    items: ordered.slice(offset, offset + pageSize), total: ordered.length,
    next_cursor: offset + pageSize < ordered.length ? String(offset + pageSize) : null,
    at: data.overview[''].at, sequence: data.overview[''].sequence,
  };
}

function chart(kind, scope, params) {
  const source = data.charts[scope][kind];
  if (!source) throw error(404, 'CHART', 'Unknown sample chart.');
  const [start, until] = range(params, kind === 'pnl');
  const end = Math.min(until, Date.parse(source.at));
  const startIso = new Date(start).toISOString();
  const endIso = new Date(end > start ? end : until).toISOString();
  if (end <= start) return { ...source, start: startIso, end: endIso, series: [] };
  const series = source.series.flatMap(({ name, points }) => {
    const window = points.filter(([at]) => Date.parse(at) >= start && Date.parse(at) <= end);
    const realized = name === 'Realized P&L';
    const step = kind === 'positions' || realized;
    const prior = points.findLast(([at]) => Date.parse(at) < start);
    if (step) {
      if (Date.parse(window[0]?.[0]) !== start) window.unshift([startIso, prior?.[1] ?? '0']);
      if (Date.parse(window.at(-1)[0]) !== end) window.push([endIso, window.at(-1)[1]]);
    }
    if (!window.length || (kind === 'positions' && !window.some(([, qty]) => Number(qty)))) return [];
    if (realized) {
      const baseline = Number(prior?.[1] ?? window[0][1]);
      return [{ name: 'Realized P&L in range', step, points: window.map(([at, value]) => [at, Number(value) - baseline]) }];
    }
    return [{ name, points: window }];
  });
  const timeBreaks = kind === 'pnl'
    ? (data.pnl_breaks ?? []).filter(([from, to]) => Date.parse(from) < end && Date.parse(to) > start)
    : [];
  const note = timeBreaks.length
    ? source.note + ' Weekend and holiday closures are stitched at 5 p.m. Pacific.' : source.note;
  return { ...source, start: startIso, end: endIso, series, timeBreaks, note };
}

function overview(scope, params) {
  const result = structuredClone(data.overview[scope]);
  const period = params.get('period') || 'day';
  if (!Object.hasOwn(result.periods, period)) throw error(422, 'WINDOW', 'Unknown sample period.');
  result.metrics = result.periods[period];
  delete result.periods;
  for (const row of result.roster) {
    row.metrics = structuredClone(data.overview[row.owner].periods[period]);
    if (intakePaused.has('') || intakePaused.has(row.owner)) {
      row.intake = 'Incoming Paused';
      row.gates = [{ actor: data.session.actor, at: result.at }];
    }
  }
  result.operations = [...localOperations.filter((op) => !scope || scope === op.owner), ...result.operations]
    .slice(0, 20);
  return result;
}

function command(path, body) {
  if (path === '/ops/v1/commands/preview' && ['pause', 'resume'].includes(body.action) &&
      (!body.owner || data.owners.includes(body.owner))) {
    const operation_id = 'demo-' + (++nextOperation);
    const { instance, account, actor } = data.session;
    pending = { operation_id, instance, account, actor, action: body.action, owner: body.owner || null,
      at: data.overview[''].at, state: 'complete' };
    return structuredClone(pending);
  }
  if (path === '/ops/v1/commands' && pending && pending.operation_id === body.operation_id) {
    const scope = pending.owner || '';
    if (pending.action === 'pause') intakePaused.add(scope);
    else intakePaused.delete(scope);
    localOperations.unshift(pending);
    if (localOperations.length > 20) localOperations.pop();
    const receipt = pending;
    pending = null;
    return structuredClone(receipt);
  }
  throw error(403, 'DEMO', 'Only Pause and Resume Incoming are available in this preview.');
}

async function request(url, body) {
  await snapshot();
  const { origin, pathname, searchParams } = new URL(url, location.origin);
  if (origin !== location.origin) throw error(404, 'DEMO', 'Unknown sample resource.');
  if (body !== undefined) return command(pathname, body);
  const scope = searchParams.get('owner') || '';
  if (scope && !data.owners.includes(scope)) throw error(404, 'SCOPE', 'Unknown sample strategy.');
  if (pathname === '/ops/v1/overview') return overview(scope, searchParams);
  if (pathname === '/ops/v1/records/trade-activity') {
    const id = searchParams.get('id');
    if (!Object.hasOwn(data.activity, id) || (scope && !data.records.trades.some((r) => String(r.id) === id && r.owner === scope)))
      throw error(404, 'TRADE', 'Unknown sample trade.');
    return structuredClone(data.activity[id]);
  }
  if (pathname.startsWith('/ops/v1/records/')) return records(pathname.split('/').at(-1), scope, searchParams);
  if (pathname.startsWith('/ops/v1/history/')) return chart(pathname.split('/').at(-1), scope, searchParams);
  const resources = {
    '/ops/v1/session': data.session,
    '/ops/v1/scopes': { owners: data.owners },
    '/ops/v1/accounts': data.accounts,
    '/ops/v1/market-data': data.market,
    [`/ops/v1/accounts/${data.session.account}/algorithm-access`]: data.permissions,
  };
  if (!Object.hasOwn(resources, pathname)) throw error(404, 'DEMO', 'Unknown sample resource.');
  return structuredClone(resources[pathname]);
}

export const demo = { zone, get at() { return data?.overview[''].at; }, request };
