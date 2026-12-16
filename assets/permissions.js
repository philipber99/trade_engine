import {
  node,
  button,
  label,
  field,
  select,
  table,
  facts,
  panel,
  command,
  notice,
} from './console.js';
import { demo } from './console_mode.js';

const limits = {
  max_trade_usd: 'Per Trade',
  max_gross_usd: 'Gross',
  max_net_usd: 'Absolute Net',
  max_symbol_gross_usd: 'Per-Symbol Gross',
  capital_per_unit_usd: 'Capital Per Exposure Unit',
};
const perSymbol = ['max_trade_usd', 'max_symbol_gross_usd', 'capital_per_unit_usd'];
const money = (v) =>
  v == null
    ? 'Inherit'
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(v));
const names = ['No Trading', 'Listed Symbols', 'All Eligible Symbols'];
const supersedeLabel = 'Supersede Exposure Targets';
const drawdownKey = 'drawdown_limit_usd';
const drawdownLabel = 'Drawdown Limit';
const drawdownMoney = (v) => v != null && Number(v) <= 0 ? 'Disabled' : money(v);
const supersedeFact = (policy) => typeof policy.allow_supersede === 'boolean'
  ? { [supersedeLabel]: policy.allow_supersede ? 'Allowed' : 'Denied' }
  : {};
const modeOf = (r) =>
  r.policy.allow_trade
    ? names[2]
    : Object.values(r.symbols).some((x) => x.allow_trade)
      ? names[1]
      : names[0];

export function describePermissions(policy, symbols) {
  const limitsFor = (row, keys) =>
    Object.fromEntries(keys.map((key) => [limits[key] + ' (USD)', row[key]]));
  return {
    Connection: policy.allow_connect ? 'Allowed' : 'Denied',
    'Trading Policy': modeOf({ policy, symbols }),
    ...supersedeFact(policy),
    'Algorithm Limits': {
      ...limitsFor(policy, Object.keys(limits)),
      ...(Object.hasOwn(policy, drawdownKey)
        ? { [drawdownLabel + ' (USD)']: drawdownMoney(policy[drawdownKey]) }
        : {}),
    },
    ...Object.fromEntries(
      Object.entries(symbols).map(([symbol, row]) => [
        symbol,
        { Trading: row.allow_trade ? 'Allow' : 'Deny', ...limitsFor(row, perSymbol) },
      ]),
    ),
  };
}

let picked = null,
  search = '',
  filter = 'Current',
  bound = null;

export function clearPermissions() {
  picked = null;
  search = '';
  filter = 'Current';
  bound = null;
}

export function permissionsScreen(root, data, base, refresh) {
  if (bound !== base) {
    clearPermissions();
    bound = base;
  }
  const detail = panel('Algorithm Details'),
    roster = panel('Algorithm Credentials');
  detail.classList.add('admin-permission-section');
  roster.classList.add('admin-permission-section');
  const drawdownSupported = data.policy_fields?.includes(drawdownKey);
  const tools = node('div', null, 'section-head');
  const inputs = node('div', null, 'filters'),
    q = field(search, 'search'),
    visibility = select(['Current', 'Archived', 'All'], filter);
  q.placeholder = 'Algorithm ID';
  inputs.append(label('Find Algorithm', q), label('Show', visibility));
  const grid = node('div');
  tools.append(
    inputs,
    button('New Algorithm', () => edit(null), 'primary', Boolean(demo)),
  );
  roster.append(tools, grid);
  root.replaceChildren(roster, detail);
  function draw() {
    const list = data.items.filter(
      (r) =>
        r.owner.toLowerCase().includes(search.toLowerCase()) &&
        (filter === 'All' || r.archived === (filter === 'Archived')),
    );
    if (!list.some((r) => r.owner === picked)) picked = list[0]?.owner || null;
    grid.replaceChildren(
      table(
        [
          'Algorithm ID',
          'Connection',
          'Credential ID',
          'Trading Policy',
          'Registration',
          'Last Authenticated',
        ],
        list.map((r) => [
          r.owner,
          r.archived ? 'Archived' : r.policy.allow_connect ? 'Allowed' : 'Denied',
          r.credential_id || 'No Active Token',
          modeOf(r),
          r.registered ? 'Registered' : 'Awaiting Registration',
          r.last_authenticated,
        ]),
        (i) => {
          picked = list[i].owner;
          draw();
        },
        list.findIndex((r) => r.owner === picked),
      ),
    );
    const r = list.find((row) => row.owner === picked);
    detail.replaceChildren();
    if (!r) {
      detail.append(node('p', 'Select an algorithm or choose New Algorithm.', 'empty'));
      return;
    }
    function effective(k, symbol = '*') {
      const override = r.symbols[symbol]?.[k];
      if (k === 'capital_per_unit_usd') return money(override ?? r.policy[k]);
      if (r.effective_limits) return money(r.effective_limits[symbol][k]);
      // A writer running the previous version still enforces its config ceilings.
      const values = [data.limits[k], r.policy[k], override].filter((v) => v != null);
      return money(values.length ? Math.min(...values.map(Number)) : null);
    }
    const summary = node('div', null, 'permissions-summary');
    const limitSection = node('div', null, 'permission-limits');
    const statuses = facts({
      Connection: r.policy.allow_connect ? 'Allowed' : 'Denied',
      'Trading Policy': modeOf(r),
      ...supersedeFact(r.policy),
      'Credential ID': r.credential_id,
    });
    statuses.classList.add('permission-statuses');
    limitSection.append(node('h3', 'Algorithm Limits'));
    if (!r.effective_limits) {
      limitSection.append(node('p', 'Restart the trade engine to give saved caps precedence over config.ini.', 'muted'));
    }
    const rows = Object.entries(limits).map(([k, title]) => [
      title,
      money(r.policy[k]),
      data.limits[k] == null ? null : money(data.limits[k]),
      effective(k),
    ]);
    if (drawdownSupported) {
      rows.push([
        drawdownLabel,
        drawdownMoney(r.policy[drawdownKey]),
        drawdownMoney(data.limits[drawdownKey]),
        drawdownMoney(r.effective_limits['*'][drawdownKey]),
      ]);
    }
    limitSection.append(table(['Limit', 'Configured', 'Config Default', 'Effective'], rows));
    summary.append(statuses, limitSection);
    detail.append(summary);
    if (Object.keys(r.symbols).length)
      detail.append(
        table(
          [
            'Symbol',
            'Trade',
            'Effective Per Trade',
            'Effective Symbol Gross',
            'Capital Per Exposure Unit',
          ],
          Object.entries(r.symbols).map(([s, row]) => [
            s,
            row.allow_trade ? 'Allow' : 'Deny',
            ...perSymbol.map((k) => {
              const value = effective(k, s);
              return row[k] == null && value !== 'Inherit' ? `${value} (Inherited)` : value;
            }),
          ]),
        ),
      );
    const impact = r.impact;
    detail.append(
      facts({
        'Active Instructions': impact.instructions.length,
        'Open Orders': impact.orders.length,
        'Nonflat Positions': Object.keys(impact.positions).length,
        'Unresolved Orders': impact.unresolved.length,
        Reconciled: impact.verified,
      }),
    );
    const act = (action) =>
      command({ action, owner: r.owner, revision: r.revision }, refresh, base);
    const actions = node('div', null, 'actions');
    if (demo) return;
    if (!r.archived) {
      actions.append(
        button('Edit Permissions', () => edit(r), 'primary'),
        button(r.credential_id ? 'Rotate Token' : 'Issue Token', () =>
          act(r.credential_id ? 'rotate' : 'issue'),
        ),
      );
      if (r.credential_id) actions.append(button('Revoke Token', () => act('revoke'), 'danger'));
      actions.append(button('Archive', () => act('delete'), 'danger'));
    }
    actions.append(button('Delete', () => act('purge'), 'danger'));
    detail.append(actions);
  }
  q.oninput = () => {
    search = q.value;
    draw();
  };
  visibility.onchange = () => {
    filter = visibility.value;
    draw();
  };
  function edit(r) {
    detail.replaceChildren(node('h2', r ? 'Edit Permissions · ' + r.owner : 'New Algorithm'));
    const form = node('form'),
      head = node('div', null, 'form-grid'),
      id = field(r?.owner),
      connect = select(['Allowed', 'Denied'], r && !r.policy.allow_connect ? 'Denied' : 'Allowed'),
      supersede = data.policy_fields?.includes('allow_supersede')
        ? select(['Allowed', 'Denied'], r?.policy.allow_supersede === false ? 'Denied' : 'Allowed')
        : null,
      mode = select(names, r ? modeOf(r) : names[0]);
    id.readOnly = Boolean(r);
    id.required = true;
    id.maxLength = 64;
    head.append(
      label('Algorithm ID', id),
      label('Connection', connect),
      label('Trading Policy', mode),
    );
    if (supersede) head.append(label(supersedeLabel, supersede));
    form.append(head);
    const caps = node('div', null, 'form-grid'),
      boxes = {};
    function amount(v, k) {
      const x = field(v, 'number');
      x.min = k === 'capital_per_unit_usd' ? '0.01' : '0';
      x.step = '0.01';
      x.placeholder = 'Inherit';
      return x;
    }
    for (const [k, name] of Object.entries(limits)) {
      boxes[k] = amount(r?.policy[k], k);
      caps.append(label(name + ' (USD)', boxes[k]));
    }
    form.append(
      node('h3', 'Algorithm Limits'),
      caps,
      node(
        'p',
        'Blank algorithm caps use config.ini defaults. Blank symbol values inherit the algorithm settings. Symbol caps can further reduce algorithm caps. Zero blocks capacity. Exposure capital must be positive.',
        'muted',
      ),
    );
    const savedDrawdown = r?.policy[drawdownKey];
    const inheritsDrawdown = Boolean(r && savedDrawdown == null);
    const drawdown = drawdownSupported
      ? amount(Number(savedDrawdown) > 0 ? savedDrawdown : null, drawdownKey)
      : null;
    let drawdownEdited = false;
    if (drawdown) {
      if (inheritsDrawdown) {
        const defaultLimit = data.limits[drawdownKey];
        drawdown.value = Number(defaultLimit) > 0 ? defaultLimit : '0';
      }
      drawdown.placeholder = 'Disabled';
      drawdown.oninput = () => { drawdownEdited = true; };
      caps.append(label(drawdownLabel + ' (USD)', drawdown));
      form.append(node(
        'p',
        'Clear the drawdown field or enter 0 to disable the limit for this algorithm.',
        'muted',
      ));
    }
    const section = node('div'),
      wrap = node('div', null, 'table-wrap'),
      t = node('table', null, 'rule-edit'),
      headRow = t.createTHead().insertRow();
    ['Symbol', 'Trading', 'Per Trade', 'Symbol Gross', 'Exposure Capital', ''].forEach((k) =>
      headRow.append(node('th', k)),
    );
    const body = t.createTBody(),
      rules = new Map();
    function add(s = '', v = { allow_trade: true }) {
      const row = body.insertRow(),
        sym = field(s),
        trade = select(['Allow', 'Deny'], v.allow_trade ? 'Allow' : 'Deny'),
        nums = {};
      sym.setAttribute('aria-label', 'Symbol');
      sym.maxLength = 32;
      sym.required = true;
      row.insertCell().append(sym);
      row.insertCell().append(trade);
      trade.setAttribute('aria-label', 'Symbol trading permission');
      for (const k of perSymbol) {
        nums[k] = amount(v[k], k);
        nums[k].setAttribute('aria-label', limits[k] + ' for symbol');
        row.insertCell().append(nums[k]);
      }
      row.insertCell().append(
        button('Remove', () => {
          rules.delete(row);
          row.remove();
        }),
      );
      rules.set(row, { sym, trade, nums });
    }
    Object.entries(r?.symbols || {}).forEach(([s, row]) => add(s, row));
    wrap.append(t);
    section.append(
      node('h3', 'Symbol Rules'),
      wrap,
      button('Add Symbol', () => add()),
    );
    function updateMode() {
      section.hidden = mode.value === names[0];
      for (const rule of rules.values()) rule.sym.required = !section.hidden;
    }
    mode.onchange = updateMode;
    updateMode();
    form.append(section);
    const actions = node('div', null, 'actions'),
      save = node('button', r ? 'Review Changes' : 'Review Creation', 'primary');
    save.type = 'submit';
    actions.append(button('Cancel', draw), save);
    form.append(actions);
    detail.append(form);
    id.focus();
    function values(boxes) {
      return Object.fromEntries(
        Object.entries(boxes)
          .filter(([, x]) => x.value !== '')
          .map(([k, x]) => [k, x.value]),
      );
    }
    form.onsubmit = (evt) => {
      evt.preventDefault();
      const syms = {};
      if (mode.value !== names[0])
        for (const row of rules.values()) {
          const key = row.sym.value.trim().toUpperCase();
          if (!/^[A-Z][A-Z0-9.-]{0,31}$/.test(key) || Object.hasOwn(syms, key)) {
            notice('Enter each valid symbol exactly once.');
            return;
          }
          syms[key] = { allow_trade: row.trade.value === 'Allow', ...values(row.nums) };
        }
      if (mode.value === names[1] && !Object.values(syms).some((v) => v.allow_trade)) {
        notice('Add an allowed symbol or choose No Trading.');
        return;
      }
      const owner = id.value.trim(),
        cmd = {
          action: r ? 'edit' : 'create',
          owner,
          policy: {
            allow_connect: connect.value === 'Allowed',
            allow_trade: mode.value === names[2],
            ...values(boxes),
          },
          symbols: syms,
        };
      if (r) cmd.revision = r.revision;
      if (supersede) cmd.policy.allow_supersede = supersede.value === 'Allowed';
      if (drawdown && (!inheritsDrawdown || drawdownEdited)) {
        cmd.policy[drawdownKey] = drawdown.value || null;
      }
      command(
        cmd,
        () => {
          picked = owner;
          filter = 'Current';
          search = '';
          return refresh();
        },
        base,
      );
    };
  }
  draw();
}
