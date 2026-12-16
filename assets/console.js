import { permissionsScreen, clearPermissions, describePermissions } from './permissions.js';
import { activityScreen, clearActivity, openActivity, resetActivitySelection } from './activity.js';
import { demo } from './console_mode.js';

const $ = (id) => document.getElementById(id);
export function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined && text !== null) el.textContent = String(text);
  if (cls) el.className = cls;
  return el;
}
export function button(label, fn, cls = '', disabled = false) {
  const b = node('button', label, cls);
  b.type = 'button';
  b.disabled = disabled;
  b.onclick = fn;
  return b;
}
export function select(values, chosen) {
  const el = node('select');
  for (const item of values) {
    const [v, s] = Array.isArray(item) ? item : [item, item];
    el.add(new Option(s, v));
  }
  el.value = chosen;
  return el;
}
export const label = (name, item) => {
  const el = node('label', name);
  item.setAttribute('aria-label', name);
  el.append(item);
  return el;
};
export function field(value = '', type = 'text') {
  const i = node('input');
  i.type = type;
  i.value = value ?? '';
  return i;
}
export function panel(title, ...contents) {
  const el = node('section', null, 'panel');
  el.append(node('h2', title), ...contents);
  return el;
}
export const nice = (k) => k.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
export const zone = demo?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const now = () => new Date(demo?.at ?? Date.now());
$('time-zone').textContent = 'Times shown in ' + zone;
export function stamp(v, precise = false) {
  return v
    ? new Date(v).toLocaleString('en-US', {
        timeZone: zone,
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        ...(precise ? { fractionalSecondDigits: 3 } : {}),
      })
    : '—';
}
export function today() {
  return ymd(now());
}
const decimalFormats = Object.fromEntries([2, 4].map((digits) => [
  digits,
  new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
    useGrouping: false, signDisplay: 'negative',
  }),
]));
export function decimal(v, digits = 2) {
  return v == null || v === '' ? '—' : decimalFormats[digits].format(v);
}
export function show(v, key = '') {
  if (v == null || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.length ? v.map((x) => show(x, key)).join(' · ') : 'None';
  if (typeof v === 'object')
    return (
      Object.entries(v)
        .map(([k, x]) => nice(k) + ' ' + show(x, k))
        .join(' · ') || 'None'
    );
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v)) return stamp(v);
  if (Number.isFinite(Number(v))) {
    const field = key.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    if (/(^|_)(price|pnl|p_l|notional)($|_)|_usd$|^(mark|average_cost|bid|ask|fees?)$/.test(field))
      return decimal(v);
    if (/(^|_)(exposure|fraction)($|_)/.test(field)) return decimal(v, 4);
  }
  return String(v);
}
export function facts(items, cls = 'facts') {
  const el = node('dl', null, cls);
  for (const [k, v] of Object.entries(items)) {
    const key = node('dt', k),
      value = node('dd', show(v, k));
    if (cls === 'fields') el.append(key, value);
    else {
      const box = node('div');
      box.append(key, value);
      el.append(box);
    }
  }
  return el;
}
export function table(headers, rows, choose = null, selected = null) {
  const wrap = node('div', null, 'table-wrap'),
    t = node('table'),
    head = t.createTHead().insertRow();
  headers.forEach((h) => head.append(node('th', h)));
  const body = t.createTBody();
  for (const [i, values] of rows.entries()) {
    const tr = body.insertRow();
    for (const v of values) {
      const td = tr.insertCell();
      if (v instanceof Node) td.append(v);
      else td.textContent = show(v);
    }
    if (choose) {
      tr.tabIndex = 0;
      tr.className = 'pick' + (i === selected ? ' chosen' : '');
      tr.onclick = () => choose(i);
      tr.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          choose(i);
        }
      };
    }
  }
  wrap.append(t);
  if (!rows.length) wrap.append(node('p', 'No matching records.', 'empty'));
  return wrap;
}
const tabs = {
  overview: 'Overview',
  strategies: 'Strategies',
  trades: 'Trades',
  pnl: 'P&L',
  administration: 'Administration',
  engine: 'Engine',
};
const titles = { ...tabs, overview: 'Account Overview', engine: 'Engine Controls' };
const aliases = {
  orders: 'trades', executions: 'trades',
  accounts: 'administration', permissions: 'administration', operations: 'administration',
};
let session,
  owner = '',
  period = 'day',
  active = '',
  version = 0,
  live = null,
  allOwners = [],
  screenData = null,
  refreshRecordControls = null,
  operationsPanel = null;
let lastSequence = null,
  rendering = false,
  navigation = 0,
  authEpoch = 0,
  lastHeartbeat = 0,
  streamStale = false;
export const api = '/ops/v1';
const dialog = $('dialog'),
  content = $('content');
export function closeDialog() {
  dialog.close();
  $('dialog-body').replaceChildren();
  $('dialog-actions').replaceChildren();
}
dialog.addEventListener('cancel', (e) => {
  e.preventDefault();
  closeDialog();
});
export function modal(title, body, actions) {
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(...body);
  $('dialog-actions').replaceChildren(...actions);
  if (!dialog.open) dialog.showModal();
  actions[0]?.focus();
}
export function notice(msg = '') {
  $('notice').textContent = msg;
  $('notice').hidden = !msg;
}
function linkTab(k) {
  return '#' + k;
}
function clearPrivate() {
  clearPermissions();
  clearActivity();
  version++;
  authEpoch++;
  live?.close();
  live = null;
  session = null;
  allOwners = [];
  screenData = null;
  refreshRecordControls = null;
  operationsPanel = null;
  owner = '';
  notice();
  if (dialog.open) closeDialog();
  content.replaceChildren();
  $('tabs').replaceChildren();
  $('scope').replaceChildren();
  $('actor').textContent = '';
  $('account').textContent = 'Account';
  $('asof').textContent = '';
  $('connection').textContent = 'Access Closed';
}
export async function request(url, body) {
  if (demo) return demo.request(url, body);
  const opts = {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'X-Console-Time-Zone': zone },
  };
  if (body !== undefined) {
    opts.method = 'POST';
    opts.headers['Content-Type'] = 'application/json';
    opts.headers['X-Console-Request'] = '1';
    opts.body = JSON.stringify(body);
  }
  const resp = await fetch(url, opts);
  if (resp.status === 401) clearPrivate();
  let data;
  try {
    data = await resp.json();
  } catch {
    throw Object.assign(new Error('Console returned a non-JSON response (HTTP ' + resp.status + ').'), {
      status: resp.status,
      code: 'NON_JSON',
    });
  }
  if (!resp.ok) {
    throw Object.assign(new Error(data.message || 'Engine unavailable.'), {
      status: resp.status,
      code: data.code,
    });
  }
  return data;
}
export function report(e) {
  notice(e.message || String(e));
}
function query(params) {
  return new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== '' && v != null),
  ).toString();
}
export function scoped(url, extra = {}) {
  return url + '?' + query({ owner, ...extra });
}
export function disabled() {
  return Boolean(demo) || !session?.running || streamStale || Boolean(screenData?.stale);
}
function publicScope() {
  return owner || 'Entire Account';
}
function switchScope(list) {
  const opts = $('scope');
  const choices = [['', 'Entire Account'], ...list.map((x) => [x, x])];
  if (active === 'strategies' && choices.some(([id]) => id)) {
    const at = choices.findIndex(([id]) => !id);
    if (at >= 0) choices.splice(at, 1);
  }
  opts.replaceChildren(...choices.map(([v, t]) => new Option(t, v)));
  const next = choices.some(([id]) => id === owner) ? owner : choices[0]?.[0] || '';
  owner = next;
  opts.value = next;
  $('scope-label').hidden = !session.account || active === 'engine';
  const name = active === 'administration' ? 'Operations scope' : 'Scope';
  $('scope-label').firstChild.nodeValue = name + ' ';
  opts.setAttribute('aria-label', name);
}
async function sessionCheck() {
  const data = await request(api + '/session');
  const changed =
    session &&
    JSON.stringify([
      session.actor,
      session.account,
      session.instance,
      session.running,
    ]) !== JSON.stringify([data.actor, data.account, data.instance, data.running]);
  if (changed) clearPrivate();
  session = data;
  $('actor').textContent = data.actor;
  $('account').textContent = data.account;
  $('connection').textContent = demo ? 'Simulated snapshot' : data.running ? 'Engine Online' : 'Engine Stopped';
  return changed;
}
function differences(before, after, prefix = '') {
  const rows = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const k of keys) {
    const a = before?.[k],
      b = after?.[k],
      name = prefix + nice(k);
    if (
      (a && typeof a === 'object' && !Array.isArray(a)) ||
      (b && typeof b === 'object' && !Array.isArray(b))
    )
      rows.push(...differences(a || {}, b || {}, name + ' / '));
    else if (show(a) !== show(b)) rows.push([name, show(a, k), show(b, k)]);
  }
  return rows;
}
export async function command(cmd, done = () => load(), base = api) {
  const epoch = authEpoch;
  const actionLabel = { delete: 'Archive', purge: 'Delete' }[cmd.action] || nice(cmd.action);
  try {
    notice();
    const snap = await request(base + '/commands/preview', cmd);
    if (epoch !== authEpoch) return;
    const body = [
      facts({
        Account: snap.account,
        Scope: cmd.owner || 'Entire Account',
        Action: actionLabel,
        Record: cmd.id ?? cmd.owner ?? snap.instance,
      }),
    ];
    if (snap.proposed && typeof snap.proposed === 'object') {
      let current = snap.current || {},
        proposed = snap.proposed;
      if (['create', 'edit'].includes(cmd.action)) {
        const { '*': policy, ...symbols } = proposed;
        proposed = describePermissions(policy, symbols);
        if (snap.current) current = describePermissions(current.policy, current.symbols);
      }
      body.push(table(['Field', 'Current', 'Proposed'], differences(current, proposed)));
    }
    if (snap.impact) {
      const i = snap.impact;
      body.push(
        facts({
          'Active Instructions': i.instructions.length,
          'Open Orders': i.orders.length,
          'Working Shares By Order': i.orders,
          'Owner Positions': i.positions,
          'Broker Positions': i.broker_positions,
          'Outside Orders': i.outside,
          Verified: i.verified,
        }),
      );
    }
    if (snap.filled != null)
      body.push(
        facts({
          'Filled Shares': snap.filled,
          'Record Revision': snap.revision,
          'Proposed Remaining Shares': snap.remaining,
        }),
      );
    if (cmd.action === 'force_shutdown')
      body.push(
        node(
          'p',
          'Force Shutdown immediately ends this engine instance. Working broker orders can still fill.',
        ),
        facts({
          'Snapshot Time': snap.as_of,
          'Last Known Positions': snap.last_known_broker_positions,
          'Last Known Children': snap.last_known_children,
        }),
      );
    const notes = {
      shutdown: 'Close incoming trading requests and finish existing work before exiting.',
      cancel_children: 'Live parents may send new children after these cancellations settle.',
      cancel_all:
        'Fence active instructions and cancel their orders. Fills already received are retained.',
      flatten: 'Cancel work in scope, then close its positions and verify the result.',
      delete: 'Archive this ID and remove its credential. Its trading history is retained.',
      purge: 'Permanently delete this algorithm ID, its credentials, and its settings.',
      revoke: 'This algorithm loses access immediately. Admitted work continues.',
      rotate: 'The current token stops working as soon as you confirm.',
    };
    if (notes[cmd.action]) body.push(node('p', notes[cmd.action]));
    const no = button('No', closeDialog);
    const yes = button(
      'Yes',
      async () => {
        yes.disabled = true;
        no.disabled = true;
        try {
          const receipt = await request(base + '/commands', { operation_id: snap.operation_id });
          if (epoch !== authEpoch) return;
          closeDialog();
          await done();
          if (epoch !== authEpoch) return;
          notice(actionLabel + ' · ' + receipt.state + ' · ' + receipt.operation_id);
          if (receipt.token) {
            const val = node('pre', receipt.token, 'secret');
            let copied = node(
              'p',
              'Save this token in the algorithm before closing. It is displayed once.',
            );
            modal(
              'Algorithm Token',
              [
                copied,
                val,
                node(
                  'p',
                  'Register using PUT /v1/algorithms/' +
                    cmd.owner +
                    '/registration with this bearer token.',
                ),
              ],
              [
                button('Done', closeDialog),
                button(
                  'Copy Token',
                  async () => {
                    try {
                      await navigator.clipboard.writeText(val.textContent);
                      copied.textContent = 'Token copied.';
                    } catch {
                      copied.textContent = 'Select the token and use your browser’s Copy command.';
                    }
                  },
                  'primary',
                ),
              ],
            );
          }
        } catch (e) {
          if (epoch !== authEpoch) return;
          if (e.status && e.status < 500) {
            closeDialog();
            report(e);
          } else {
            no.disabled = false;
            yes.disabled = false;
            body.push(
              node(
                'p',
                'Outcome unverified. Retry this confirmation to retrieve the same operation.',
              ),
            );
            $('dialog-body').replaceChildren(...body);
            report(e);
          }
        }
      },
      'primary',
    );
    modal(cmd.action === 'purge' ? 'Are you sure?' : 'Confirm Change?', body, [no, yes]);
  } catch (e) {
    report(e);
  }
}
function controls(scope, ops = ['pause', 'resume', 'cancel_children', 'cancel_all', 'flatten']) {
  const names = {
    pause: 'Pause Incoming',
    resume: 'Resume Incoming',
    cancel_children: 'Cancel Child Orders',
    cancel_all: 'Cancel All',
    flatten: 'Flatten',
    shutdown: 'Shutdown',
    force_shutdown: 'Force Shutdown',
  };
  const list = node('div', null, 'actions');
  for (const op of ops) {
    const process = ['shutdown', 'force_shutdown'].includes(op);
    list.append(
      button(
        names[op],
        () => command({ action: op, ...(!process && scope ? { owner: scope } : {}) }),
        ['flatten', 'force_shutdown', 'cancel_all'].includes(op) ? 'danger' : '',
        !session?.running || (demo ? !['pause', 'resume'].includes(op) : op !== 'force_shutdown' && disabled()),
      ),
    );
  }
  return list;
}
function groupedTable(groups) {
  const wrap = node('div', null, 'table-wrap'),
    t = node('table', null, 'grouped-table'),
    head = t.createTHead().insertRow();
  for (const title of ['Metric', 'Value']) {
    const heading = node('th', title);
    heading.scope = 'col';
    head.append(heading);
  }
  for (const [section, items] of groups) {
    const body = t.createTBody();
    if (section) {
      const heading = node('th', section);
      heading.colSpan = 2;
      heading.scope = 'rowgroup';
      body.insertRow().append(heading);
    }
    for (const [name, value] of Object.entries(items)) {
      const row = body.insertRow();
      const key = node('th', name);
      key.scope = 'row';
      row.append(key);
      if (value instanceof Node) row.insertCell().append(value);
      else row.insertCell().textContent = show(value, name);
    }
  }
  wrap.append(t);
  return wrap;
}

function pairedColumns(left, right) {
  const grid = node('div', null, 'paired-columns');
  grid.append(left, right);
  return grid;
}

function statisticsRange() {
  const when = node('fieldset', null, 'range');
  when.append(node('legend', 'Statistics Range'));
  for (const [value, text] of [
    ['day', '1 day'], ['week', '1 week'], ['month', '1 month'], ['all', 'All history'],
  ]) {
    const opt = field(value, 'radio');
    opt.name = 'period';
    opt.checked = period === value;
    opt.onchange = () => {
      period = value;
      load();
    };
    const choice = node('label');
    choice.append(opt, document.createTextNode(' ' + text));
    when.append(choice);
  }
  return when;
}

function dashboard(d) {
  const m = d.metrics;
  const strip = node('div', null, 'strip');
  for (const [name, val] of Object.entries({
    Market: d.health.market.light,
    Session: d.health.market.session,
    Broker: d.health.broker_stream ? 'Connected' : 'Down',
    Writer: d.health.writer,
    Breaker: d.health.breaker,
  })) {
    const color = ['red', 'Down', 'Unavailable', 'Tripped'].includes(val) ? 'bad'
      : ['yellow', 'closed'].includes(val) ? 'warn' : 'good';
    strip.append(node('span', name + ' · ' + val, 'badge ' + color));
  }
  const related = (cohort) => () => openActivity({
    from: m.window_start ? ymd(m.window_start) : d.date,
    to: d.date,
    cohort,
  });
  const firstFill = m.first_fill_ms.n ? Math.round(m.first_fill_ms.mean) + ' ms' : '—';
  const cards = node('div', null, 'metrics');
  for (const [title, value, subtitle, cohort] of [
    ['Trade Instructions', m.trades, m.completed + ' complete · ' + m.failed + ' failed', 'submitted'],
    ['Physical Children Sent', m.children, m.parents + ' parents created', 'dispatched'],
    ['Original Broker Fills', m.fills, m.corrections + ' corrected · ' + m.busts + ' busted', 'original'],
    ['Mean First Fill', firstFill, m.first_fill_ms.n + ' timed children', 'timed'],
  ]) {
    const card = button('', related(cohort), 'metric');
    const label = node('div', null, 'metric-label');
    label.append(node('small', title), node('span', subtitle));
    card.append(label, node('b', value));
    cards.append(card);
  }

  const diagnosticGroups = [
    ['Admission', {
      'Admission Denials': m.denials,
      'Last Request': m.last_request,
      'Last Denial': m.last_denial ? m.last_denial.reason + ' · ' + stamp(m.last_denial.at) : null,
      'Last Accepted Trade': m.last_accepted,
    }],
    ['Trade Instructions', {
      ...(active === 'strategies' ? {
        'Trade Instructions': button(m.trades, related('submitted'), 'text-button'),
        Completed: m.completed,
        Failed: m.failed,
      } : {}),
      'Active In This Cohort': m.active,
      'No-Op Completions': m.no_op,
      Cancelled: m.cancelled,
      Expired: m.expired,
      'Oldest Open Trade': m.oldest_open,
      'Mean Trade Completion': m.completion_seconds.n ? m.completion_seconds.mean.toFixed(2) + ' s' : null,
      'P95 Completion': m.completion_seconds.n ? m.completion_seconds.p95.toFixed(2) + ' s' : null,
      'Completion Samples': m.completion_seconds.n,
    }],
    ['Orders', {
      ...(active === 'strategies' ? {
        'Physical Children Sent': button(m.children, related('dispatched'), 'text-button'),
        'Parents Created': m.parents,
        'Orders Failed': m.failed_children,
        'Mean First Fill': button(firstFill, related('timed'), 'text-button'),
        'Timed Children': m.first_fill_ms.n,
      } : {}),
      'Order Attempts': m.attempts,
      'Broker Outcomes': m.outcomes,
      'Pending Cancels': m.pending_cancels,
      'Unknown Children': m.unknown_children,
      'Unfilled Or Untimed': m.unfilled_or_untimed,
      'P95 First Fill': m.first_fill_ms.n ? Math.round(m.first_fill_ms.p95) + ' ms' : null,
      'Last Physical Send': m.last_send,
    }],
    ['Executions', {
      ...(active === 'strategies' ? {
        'Original Broker Fills': button(m.fills, related('original'), 'text-button'),
        'Corrections': m.corrections,
        'Busts': m.busts,
      } : {}),
      'Effective Fills': m.effective_fills,
      'Fill Shares': m.shares,
      'Effective Shares': m.effective_shares,
      'Fill Notional USD': m.notional,
      'Last Fill Observed': m.last_fill,
      'Last Streamed Fill': m.last_stream_receipt,
      'Ingestion Errors': m.ingestion_failures,
      'Mean Fill Notification Delay': m.notification_ms.n ? Math.round(m.notification_ms.mean) + ' ms' : null,
      'Timed Notifications': m.notification_ms.n,
    }],
  ];
  if (!owner) diagnosticGroups.push(['Attribution', {
    'System-Origin Instructions': m.system_roots,
    'Unattributed Children': m.unattributed_children,
    'Unattributed Fills': m.unattributed_fills,
  }]);
  diagnosticGroups.push(['Statistics Window', { 'Window Starts': m.window_start }]);

  const position = panel('Positions', table(
    ['Owner', 'Symbol', 'Shares', 'Working Buy / Sell', 'Average Cost', 'Broker Net', 'Unrealized P&L'],
    d.positions.map((p) => [
      p.owner, p.symbol, p.qty, p.pending_buy_qty + ' / ' + p.pending_sell_qty,
      decimal(p.average_cost), !owner ? (d.broker_positions[p.symbol] ?? '0') : null,
      decimal(p.unrealized_pnl_usd),
    ]),
  ));
  const health = panel('Engine Health', facts({
    'Last Reconciliation': d.health.reconciliation,
    'Market Status': d.health.market.reasons,
    'Quote Freshness': d.health.quote_status,
    'Writer Queue': d.health.queue,
    'Active Incident': d.health.incident,
    Monitoring: d.health.alerts.map((a) => a.message),
  }));
  const actions = panel('Controls · ' + publicScope(), controls(owner));
  actions.classList.add('controls-bar');
  const rows = d.roster;
  if (active === 'strategies') {
    const r = rows[0];
    const registration = r?.registration;
    const strategyGroups = r ? [
      ['Strategy and Access', {
        'Algorithm ID': r.owner,
        Name: r.display_name,
        Presence: r.presence,
        Access: r.access,
        Intake: r.intake,
        'Last Heartbeat': r.heartbeat,
        'Last Authenticated': r.last_request,
        'Connection Grant': r.connect,
        'Intake Gates': r.gates,
        'Open Trades': r.metrics.open_trades,
      }],
      ['Registration', {
        Mode: registration.instruction_mode,
        Execution: registration.execution_policy,
        'Carry Policy': registration.carry_policy,
        'Client Instance': registration.client_instance_id,
        'Session ID': registration.session_id,
        'Registration Revision': registration.registration_revision,
      }],
    ] : [];
    const split = r ? 2 : 3;
    const strategyTables = pairedColumns(
      groupedTable([...strategyGroups, ...diagnosticGroups.slice(0, split)]),
      groupedTable(diagnosticGroups.slice(split)),
    );
    content.replaceChildren(
      strip, actions, position, panel('Strategies', statisticsRange(), strategyTables), health,
    );
  } else {
    const roster = table(
      ['Strategy', 'Presence', 'Access', 'Last Heartbeat', 'Intake', 'Open Trades',
       'Trades / Failed', 'Orders Sent / Failed', 'Fills', 'Last Trade'],
      rows.map((r) => [
        r.display_name === r.owner ? r.owner : r.display_name + ' · ' + r.owner,
        r.presence, r.access, r.heartbeat, r.intake, r.metrics.open_trades,
        r.metrics.trades + ' / ' + r.metrics.failed,
        r.metrics.children + ' / ' + r.metrics.failed_children,
        r.metrics.fills, r.metrics.last_accepted,
      ]),
      (i) => {
        owner = rows[i].owner;
        location.hash = 'strategies';
      },
    );
    content.replaceChildren(
      strip, actions, cards, statisticsRange(), panel('Strategies', roster), position,
      panel('Activity Diagnostics', pairedColumns(
        groupedTable(diagnosticGroups.slice(0, 3)),
        groupedTable(diagnosticGroups.slice(3)),
      )), health,
    );
    if (demo && session.featured && !owner) {
      const link = node('a', `Inspect sample ${session.featured.symbol} trade`, 'text-button');
      link.href = '#trades';
      link.onclick = (event) => {
        event.preventDefault();
        openActivity({ id: session.featured.id, from: today(), to: today() });
      };
      strip.append(link);
    }
  }
}
export function ymd(v) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(v));
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [fields.year, fields.month, fields.day].join('-');
}

function accountScreen(data, generation) {
  const entries = data.brokers.map(({ id, label }) => [id, label]);
  const broker = select(entries, entries[0]?.[0]);
  const number = field();
  number.required = true;
  number.maxLength = 96;
  number.autocomplete = 'off';
  number.spellcheck = false;
  const form = node('form', null, 'form-grid account-form');
  const add = node('button', 'Add', 'primary');
  add.type = 'submit';
  if (demo) add.disabled = broker.disabled = number.disabled = true;
  form.append(label('Broker', broker), label('Account Number', number), add);
  const feedback = node('p', '', 'account-feedback');
  feedback.setAttribute('role', 'status');
  const error = node('p', '', 'account-error');
  error.setAttribute('role', 'alert');
  const roster = node('div');
  const list = node('div');
  roster.append(node('h3', 'Configured Accounts'), list);
  const names = { alpaca: 'Alpaca', sim: 'Simulator' };
  function draw() {
    list.replaceChildren(table(['Broker', 'Account Number', 'Status', 'Added'],
      data.accounts.map((row) => [names[row.broker] || row.broker,
        node('span', row.account_number, 'ticker'), node('span', 'Verified', 'badge good'),
        row.added_at_utc])));
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (add.disabled) return;
    const details = { broker_id: broker.value, account_number: number.value.trim() };
    add.disabled = broker.disabled = number.disabled = $('refresh').disabled = true;
    error.textContent = '';
    feedback.textContent = 'Verifying account…';
    try {
      const account = await request(api + '/accounts', details);
      if (version !== generation) return;
      data.accounts.unshift(account);
      draw();
      number.value = '';
      feedback.textContent = 'Account verified and added.';
      $('asof').textContent = 'As of ' + stamp(new Date());
    } catch (e) {
      if (version !== generation) return;
      feedback.textContent = '';
      error.textContent = e.message;
    } finally {
      add.disabled = broker.disabled = number.disabled = false;
      if (version === generation) {
        $('refresh').disabled = false;
        number.focus();
      }
    }
  };
  draw();
  const entry = node('div');
  entry.append(node('h3', 'Add Account'), form, feedback, error);
  const layout = node('div', null, 'admin-accounts-layout');
  layout.append(roster, entry);
  return layout;
}

function drawOperations(target, data) {
  const rows = data?.operations ?? [];
  const detail = node('div');
  target.replaceChildren(node('h3', 'Controls · ' + publicScope()), controls(owner),
    node('h3', 'Recent Operations'));
  if (!data) {
    target.append(node('p', 'Operations are available while the engine is running.', 'empty'));
    return;
  }
  target.append(table(
    ['Action', 'Operator', 'Scope', 'Status', 'ID', 'Requested'],
    rows.map((r) => [nice(r.action), r.actor, r.owner || 'Entire Account', r.phase || r.state,
      r.operation_id, r.at]),
    (i) => {
      const r = rows[i], state = r.residual || r.result || {};
      detail.replaceChildren(facts({
        'Operation ID': r.operation_id,
        Phase: r.phase || r.state,
        'Initiating Operator': r.actor,
        'Seconds Elapsed': r.elapsed_seconds == null ? null : Math.floor(r.elapsed_seconds),
        'Target Instructions': r.targets,
        'Remaining Instructions': state.instructions,
        'Working Orders': state.orders,
        'Owner Positions': state.positions ?? state.book,
        'Broker Positions': state.broker_positions ?? state.broker,
      }));
    },
  ), detail);
  for (const r of rows.filter((row) => row.action === 'flatten' && row.state === 'interrupted')) {
    target.append(button('Resume Flatten · ' + (r.owner || 'Entire Account'), () =>
      command({ action: 'resume_flatten', owner: r.owner, previous: r.operation_id }), '', disabled()));
  }
  if (data.stale) target.append(node('p', 'Last known snapshot. The engine is unavailable.', 'muted'));
}

async function refreshOperations(target = operationsPanel, gen = version) {
  if (!target) return;
  if (!session.account) {
    drawOperations(target, null);
    return;
  }
  const scope = owner;
  try {
    const data = await request(scoped(api + '/overview', { period: 'day' }));
    if (gen !== version || scope !== owner || !target.isConnected) return;
    screenData = data;
    lastSequence = data.sequence;
    drawOperations(target, data);
  } catch (error) {
    if (gen !== version || scope !== owner || !target.isConnected) return;
    screenData = null;
    drawOperations(target, null);
    if (session?.running) target.append(node('p', error.message, 'empty'));
  }
}

async function administration(gen) {
  const root = node('div', null, 'administration');
  operationsPanel = node('div');
  const accounts = node('div'), permissions = node('div');
  operationsPanel.append(node('p', 'Loading operations…', 'empty'));
  accounts.append(node('p', 'Loading accounts…', 'empty'));
  permissions.append(node('p', 'Loading permissions…', 'empty'));
  root.append(panel('Operations', operationsPanel), panel('Accounts', accounts),
    panel('Permissions', permissions));
  content.replaceChildren(root);
  const render = async (target, url, draw) => {
    try {
      const data = await request(url);
      if (gen === version) draw(data);
    } catch (error) {
      if (gen === version) target.replaceChildren(node('p', error.message, 'empty'));
    }
  };
  const base = api + '/accounts/' + encodeURIComponent(session.account) + '/algorithm-access';
  await Promise.all([
    refreshOperations(operationsPanel, gen),
    render(accounts, api + '/accounts', (data) => accounts.replaceChildren(accountScreen(data, gen))),
    session.running
      ? render(permissions, base, (data) => permissionsScreen(permissions, data, base, () => load()))
      : permissions.replaceChildren(node('p', 'Algorithm permissions are available while the engine is running.', 'empty')),
  ]);
}

function quoteAge(seconds) {
  if (seconds == null) return null;
  if (seconds < 1) return Math.round(seconds * 1000) + ' ms';
  if (seconds < 60) return seconds.toFixed(1) + ' s';
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' m';
  return minutes + ' m ' + (Math.floor(seconds) % 60) + ' s';
}

async function refreshMarketData() {
  const section = $('engine-market-data');
  if (!section || section.hasAttribute('aria-busy')) return;
  section.setAttribute('aria-busy', 'true');
  try {
    const data = await request(api + '/market-data');
    const market = data.market;
    const sessionName = {
      regular: 'Regular Hours', pre: 'Pre-market', post: 'After-hours', overnight: 'Overnight',
      closed: 'Closed',
    }[market.session];
    const subscribed = data.symbols.filter((row) => row.subscribed);
    const ages = subscribed.flatMap((row) => [row.bid_age_seconds, row.ask_age_seconds])
      .filter((value) => value != null);
    const status = node('div', null, 'strip');
    const color = { yellow: 'warn', red: 'bad', green: 'good' }[market.light];
    status.append(node('span', 'Market · ' + nice(market.light), 'badge ' + color));
    const children = [
      node('h2', 'Market Data'),
      status,
      groupedTable([[null, {
        Session: sessionName,
        'Pricing Server': data.endpoint,
        Connection: data.connection === 'idle' ? 'Not Started' : nice(data.connection),
        'Subscribed Symbols': subscribed.length,
        'Oldest Quote': ages.length ? quoteAge(Math.max(...ages)) : null,
        'Last Message Received': data.last_message_at,
        'As Of': market.as_of_utc,
      }]]),
    ];
    if (market.reasons.length) {
      const reasons = node('ul');
      reasons.append(...market.reasons.map((reason) =>
        node('li', reason[0].toUpperCase() + reason.slice(1)),
      ));
      children.push(reasons);
    }
    children.push(data.symbols.length ? table(
      ['Symbol', 'Subscription', 'Bid Age', 'Ask Age', 'Arrival Delay', 'Age Limit', 'Quote Status'],
      data.symbols.map((row) => [
        row.symbol,
        row.subscribed ? 'Subscribed' : data.connection === 'connected' ? 'Pending' : 'Requested',
        quoteAge(row.bid_age_seconds),
        quoteAge(row.ask_age_seconds),
        quoteAge(row.delay_seconds),
        quoteAge(row.max_age_seconds),
        row.issues.length ? row.issues.join(' ') : 'Fresh',
      ]),
    ) : node('p', 'The engine has not requested any symbols.', 'empty'));
    if (ages.length) {
      children.push(node('p', 'Arrival delay measures how old a quote was when the engine received it.', 'muted'));
    }
    section.replaceChildren(...children);
  } catch (error) {
    let message = 'Market data status is unavailable. ' + error.message;
    if (error.status === 404) {
      message = error.code === 'ROUTE'
        ? 'Restart trade_engine (serve) to load Market Data.'
        : 'Restart trade_engine (console) to load Market Data.';
    }
    section.replaceChildren(
      node('h2', 'Market Data'),
      node('p', message, 'empty'),
    );
  } finally {
    section.removeAttribute('aria-busy');
  }
}

async function load() {
  const gen = ++version,
    k = active;
  rendering = true;
  $('refresh').disabled = false;
  try {
    if (k === 'administration') {
      screenData = null;
      await administration(gen);
    } else if (k === 'trades' || k === 'pnl') {
      screenData = null;
      refreshRecordControls = null;
      const result = await activityScreen(content, k, () => gen === version, () => load());
      if (gen !== version) return;
      screenData = result;
      lastSequence = result.sequence;
      refreshRecordControls = result.refreshControls;
    } else if (k === 'engine') {
      const marketData = panel('Market Data', node('p', session.running
        ? 'Loading market data status…'
        : 'Market data status is available while the engine is running.', 'empty'));
      marketData.id = 'engine-market-data';
      const render = (info) => {
        screenData = info;
        const drain = info?.operations.find(
          (o) => o.action === 'shutdown' && o.state === 'running',
        );
        const process = panel(
          'Process Status',
          groupedTable([[null, {
            Account: session.account,
            Instance: session.instance,
            Process: session.running ? 'Running' : 'Stopped',
            Drain: info?.health.drain,
            'Drain Started': drain?.at,
            'Seconds Draining': drain ? Math.floor(drain.elapsed_seconds) : null,
            'Remaining Instructions': drain?.residual.instructions,
            'Working Orders': drain?.residual.orders,
            'Last Stop': session.last_stop?.state,
            'Open Instructions': info?.metrics.open_trades,
            'Open Children': info?.metrics.open_children,
            'Last Reconciliation': info?.health.reconciliation,
          }]]),
        );
        const graceful = node('div'), immediate = node('div');
        graceful.append(controls(null, ['shutdown']), node('p',
          'Close ordinary intake and wait for admitted instructions and orders to settle.', 'muted'));
        immediate.append(controls(null, ['force_shutdown']), node('p',
          'Exit this engine instance immediately. Broker orders and positions can remain live.', 'muted'));
        const status = pairedColumns(process, marketData);
        status.classList.add('engine-status');
        content.replaceChildren(status, panel('Shutdown', pairedColumns(graceful, immediate)));
      };
      render(null);
      if (session.running) {
        const marketUpdate = refreshMarketData();
        try {
          const info = await request(api + '/overview?period=day');
          if (gen === version) render(info);
        } catch (e) {
          if (gen === version) report(e);
        }
        await marketUpdate;
      }
    } else {
      const data = await request(scoped(api + '/overview', { period }));
      if (gen !== version) return;
      screenData = data;
      lastSequence = data.sequence;
      if (!owner) {
        allOwners = data.roster.map((r) => r.owner);
        switchScope(allOwners);
        if (k === 'strategies' && owner) {
          return load();
        }
      }
      dashboard(data);
      if (data.stale) notice('Last known snapshot. The engine is unavailable.');
    }
    if (gen === version) {
      $('refresh').textContent = 'Refresh';
      $('asof').textContent =
        'As of ' + stamp(screenData?.at || now());
    }
  } catch (e) {
    if (gen === version) {
      if (e.status === 403) content.replaceChildren();
      report(e);
    }
  } finally {
    if (gen === version) rendering = false;
  }
}
function watch() {
  live?.close();
  live = null;
  streamStale = false;
  lastHeartbeat = Date.now();
  if (demo || !session?.running || active === 'engine') return;
  const received = () => {
    lastHeartbeat = Date.now();
    if (streamStale) {
      streamStale = false;
      notice();
      if (active === 'administration') refreshOperations();
      else load();
    }
  };
  live = new EventSource(scoped(api + '/events'));
  live.addEventListener('snapshot', (e) => {
    received();
    const v = JSON.parse(e.data);
    if (v.sequence === lastSequence || rendering || dialog.open) return;
    if (['overview', 'strategies'].includes(active)) load();
    else if (active === 'administration') refreshOperations();
    else {
      $('refresh').textContent = 'Refresh Records';
    }
  });
  live.addEventListener('heartbeat', received);
  live.addEventListener('access', () => {
    clearPrivate();
    notice('Console access changed. Refresh to authenticate.');
  });
  live.addEventListener('unavailable', () =>
    notice('Engine stream unavailable. Displayed data may be stale.'),
  );
}
async function navigate() {
  const nav = ++navigation;
  version++;
  live?.close();
  live = null;
  streamStale = false;
  try {
    await sessionCheck();
    if (nav !== navigation) return;
    const visible = session.account ? Object.keys(tabs) : ['administration'];
    const hash = location.hash.slice(1);
    let k = aliases[hash] || hash;
    if (!visible.includes(k)) k = visible[0];
    if (active !== k) {
      if (dialog.open) closeDialog();
      content.replaceChildren();
      refreshRecordControls = null;
      operationsPanel = null;
    }
    active = k;
    notice();
    $('tabs').replaceChildren(
      ...visible.map((key) => {
        const a = node('a', tabs[key]);
        a.href = linkTab(key);
        if (key === active) a.setAttribute('aria-current', 'page');
        return a;
      }),
    );
    $('title').textContent = titles[k];
    $('account').textContent = session.account ?? '';
    if (session.running && k !== 'engine') {
      try {
        const scopes = await request(api + '/scopes');
        if (nav !== navigation) return;
        allOwners = scopes.owners;
      } catch (e) {
        if (!session) throw e;
      }
    }
    if (nav !== navigation || !session) return;
    const scope = owner;
    switchScope(allOwners);
    if (scope !== owner) resetActivitySelection();
    await load();
    if (nav === navigation) watch();
  } catch (e) {
    if (nav === navigation) report(e);
  }
}
$('scope').onchange = () => {
  owner = $('scope').value;
  resetActivitySelection();
  notice();
  if (active === 'administration') refreshOperations();
  else load();
  watch();
};
$('refresh').onclick = () => navigate();
window.addEventListener('hashchange', navigate);
if (!demo) setInterval(() => {
  if (live && !streamStale && Date.now() - lastHeartbeat > 10000) {
    streamStale = true;
    notice('Live updates are stale. Refresh to verify the current state.');
    if (dialog.open) closeDialog();
    if (active === 'trades') refreshRecordControls?.();
    else if (active === 'administration' && operationsPanel) drawOperations(operationsPanel, screenData);
    else if (screenData && ['overview', 'strategies'].includes(active)) dashboard(screenData);
  }
}, 1000);
if (!demo) setInterval(async () => {
  if (!session) return;
  try {
    if (await sessionCheck()) await navigate();
    else if (active === 'engine' && session.running) await refreshMarketData();
  } catch (e) {
    clearPrivate();
    report(e);
  }
}, 4500);
navigate();
