import { USAGE_MODES, USAGE_FILTERS, usageRequestState, usageSeriesValue, usageExportPath, summaryUsageMode, usageModeCapability } from './usage-requests-contract.mjs';

const number = n => n === null || n === undefined ? '未提供' : String(n);
const money = n => n === null || n === undefined ? '未提供' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 });
const labels = { calls: '请求数', tokens: 'Token（含缓存）', cost: '费用 USD' };

export function mountUsageTools(doc, { h, button, store }) {
  const node = h('section', { className: 'usage-tools', hidden: true, 'aria-label': '统计视图与筛选' });
  const modes = h('div', { className: 'header-actions', role: 'group', 'aria-label': '统计视图' });
  const modeButtons = USAGE_MODES.map(([id, label]) => button(label, 'usage-mode', '', { 'data-mode': id }));
  modes.append(...modeButtons);
  const form = h('form', { className: 'usage-filters panel', 'aria-label': '请求统计筛选' });
  const primary = h('div', { className: 'usage-filter-grid' });
  const more = h('details', { className: 'usage-filter-more' }, h('summary', { text: '更多筛选：账号、调用密钥、路由与请求状态' }));
  const fields = h('div', { className: 'usage-filter-grid' });
  const inputs = {}, suggestions = {};
  const selectOptions = {
    via: [['', '全部服务器记录'], ['through', '通过网关'], ['reported', '客户端上报']],
    failed: [['', '全部'], ['1', '仅请求失败'], ['0', '不限失败']],
    retried: [['', '全部'], ['1', '仅重试后成功'], ['0', '不限重试']],
  };
  const titles = { q: '搜索模型 / 供应商', provider: '供应商 ID', model: '模型 ID', agent: '客户端 ID',
    account: '账号', callerKey: '调用密钥 ID（不是密钥正文）', purpose: '用途', route: '路由 ID', day: '单日（服务器日期）', failed: '失败筛选', retried: '重试筛选', via: '记录来源' };
  for (const key of USAGE_FILTERS) {
    const input = h(selectOptions[key] ? 'select' : 'input', { 'aria-label': titles[key], 'data-usage-filter': key,
      ...(!selectOptions[key] ? { type: key === 'day' ? 'date' : key === 'q' ? 'search' : 'text', autocomplete: 'off', spellcheck: 'false' } : {}) });
    if (selectOptions[key]) input.append(...selectOptions[key].map(([value, title]) => h('option', { value, text: title })));
    if (['provider', 'model', 'agent', 'account', 'callerKey', 'purpose'].includes(key)) {
      const id = 'usage-choice-' + key, list = h('datalist', { id });
      input.setAttribute('list', id); suggestions[key] = list; node.append(list);
    }
    inputs[key] = input;
    (['q', 'provider', 'model', 'via'].includes(key) ? primary : fields).append(h('label', { className: 'field', text: titles[key] }, input));
  }
  const limit = h('select', { 'aria-label': '每页条数', 'data-usage-limit': '' });
  limit.append(...[25, 50, 100, 250, 500].map(n => h('option', { value: n, text: String(n) })));
  fields.append(h('label', { className: 'field', text: '每页条数' }, limit));
  more.append(fields);
  const apply = h('button', { type: 'submit', className: 'button primary', text: '应用筛选' });
  const reset = h('button', { type: 'button', className: 'button', text: '清空筛选', 'data-usage-reset': '' });
  const active = h('span', { className: 'small-note', role: 'status' });
  form.append(primary, more, h('div', { className: 'header-actions' }, apply, reset, active));
  const note = h('p', { className: 'small-note', text: '筛选只读；编辑时不会自动提交。实时刷新只更新已应用筛选的结果，保留输入与焦点。' });
  form.addEventListener('submit', event => {
    event.preventDefault();
    void store.applyUsageFilters(Object.fromEntries(USAGE_FILTERS.map(k => [k, inputs[k].value])), Number(limit.value));
  });
  reset.addEventListener('click', () => { void store.applyUsageFilters({}, 50); });
  node.append(modes, form, note);
  const children = [...node.children];
  let applied, drawn;
  return { node, render(state) {
    node.hidden = state.page !== 'usage';
    if (node.hidden) { node.replaceChildren(); return; }
    if (!node.children.length) node.append(...children);
    const caps = state.capabilities.data?.shared || [];
    for (const b of modeButtons) {
      const mode = b.dataset.mode, cap = usageModeCapability(mode);
      b.disabled = !caps.includes(cap); b.className = 'button' + (mode === state.usageMode ? ' primary' : '');
      b.setAttribute('aria-pressed', String(mode === state.usageMode));
    }
    form.hidden = note.hidden = summaryUsageMode(state.usageMode);
    const unavailable = !caps.includes('usage-' + state.usageMode + '-read');
    apply.disabled = reset.disabled = unavailable;
    inputs.day.disabled = limit.disabled = state.usageMode === 'heatmap';
    active.textContent = state.usageMode === 'heatmap' ? '固定近 53 周；不使用所选周期、单日或分页。' : `已应用 ${Object.keys(state.usageFilters).length} 项筛选；每页 ${state.usageLimit} 行。`;
    if (applied !== state.usageFilters) {
      applied = state.usageFilters;
      for (const key of USAGE_FILTERS) inputs[key].value = applied[key] || '';
      limit.value = String(state.usageLimit);
    }
    const data = state.view.data;
    if (state.view.status === 'ready' && data?.mode === 'requests' && drawn !== data) {
      drawn = data;
      const options = { provider: data.providers, model: data.by.model, agent: data.agents, account: data.accounts,
        callerKey: data.callerKeys, purpose: data.purposes.map(id => ({ id })) };
      for (const [key, list] of Object.entries(suggestions)) list.replaceChildren(...options[key].filter(r => r.id).map(r => h('option', { value: r.id, text: r.name || r.id })));
    }
  } };
}

function section(h, title, note = '') {
  return h('section', { className: 'panel usage-section' }, h('div', { className: 'panel-bar' }, h('h2', { text: title }), h('span', { className: 'small-note', text: note })));
}
function table(h, title, columns, rows) {
  const panel = section(h, title);
  if (!rows.length) panel.append(h('p', { className: 'usage-empty', text: '当前筛选暂无原生记录。' }));
  else panel.append(h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': title + '，可横向滚动' },
    h('table', {}, h('thead', {}, h('tr', {}, columns.map(c => h('th', { scope: 'col', text: c })))),
      h('tbody', {}, rows.map(row => h('tr', {}, row.map(c => h('td', {}, c?.nodeType ? c : number(c)))))))));
  return panel;
}
function metricControls(h, onChange) {
  const select = h('select', { 'aria-label': '图表指标', 'data-usage-metric': '' });
  select.append(...Object.entries(labels).map(([value, text]) => h('option', { value, text })));
  select.value = 'calls'; select.addEventListener('change', () => onChange(select.value));
  return h('label', { className: 'field usage-metric', text: '图表指标' }, select);
}
function trend(h, data) {
  const panel = section(h, '请求趋势', '按服务器时区；单日筛选不裁掉整段趋势');
  const plot = h('div', { className: 'usage-trend', role: 'list', 'aria-label': '原生时间序列柱状图' });
  const draw = metric => {
    const values = data.series.map(p => usageSeriesValue(p, metric)), max = Math.max(0, ...values.filter(v => v !== null));
    plot.replaceChildren(...data.series.map((row, index) => {
      const value = values[index], label = `${row.time}；${labels[metric]} ${value === null ? '未提供' : metric === 'cost' ? money(value) : value}`;
      const bar = h('meter', { min: 0, max: max || 1, value: value ?? 0, 'aria-label': label });
      return h('div', { className: 'usage-trend-point', role: 'listitem', title: label },
        h('span', { className: 'small-note', text: row.label || row.time }), value === null ? h('span', { text: '未提供' }) : bar,
        h('span', { className: 'usage-number', text: value === null ? '' : metric === 'cost' ? money(value) : String(value) }));
    }));
  };
  panel.append(metricControls(h, draw), plot);
  if (!data.series.length) plot.append(h('p', { text: '服务器未提供时间序列，不补造趋势。' })); else draw('calls');
  return panel;
}

export function renderUsageRequests(doc, { h, button, state }) {
  const data = state.view.data, wrap = h('div', { className: 'usage-results' });
  const exportable = state.capabilities.data?.shared.includes('usage-export-read');
  wrap.append(h('p', { className: 'notice', text: `服务器日志 · ${data.timeZone} · ${data.period}。逐尝试行数不等于请求总数；转交失败尝试保留 token/费用，本地拒绝不计总量。费用按原生当前计价，未计价不等于免费。` }));
  const summary = [['请求总数', data.totals.calls], ['请求失败', data.totals.errors], ['重试成功', data.totals.retried],
    ['Token（含缓存）', usageSeriesValue(data.totals, 'tokens')], ['费用 USD', money(data.totals.cost)], ['未计价', data.totals.unpriced]];
  wrap.append(h('dl', { className: 'usage-kpis' }, ...summary.map(([name, value]) => h('div', {}, h('dt', { text: name }), h('dd', { text: number(value) })))));
  wrap.append(trend(h, data));
  const rankings = h('details', { className: 'panel usage-rankings' }, h('summary', { text: '原生维度排名（当前维度过滤时保留其他可选项）' }));
  for (const [key, title] of [['provider', '供应商'], ['agent', '客户端'], ['model', '模型']]) rankings.append(table(h, title,
    ['名称', '请求', 'Token（含缓存）', '费用 USD', '未计价'], data.by[key].map(r => [r.name || r.id, r.calls, usageSeriesValue(r, 'tokens'), money(r.cost), r.unpriced])));
  wrap.append(rankings);
  if (exportable) wrap.append(h('div', { className: 'header-actions' },
    h('a', { className: 'button', href: usageExportPath(data.period, state.usageFilters), download: '', text: '导出当前筛选 CSV', 'data-usage-export': '' }),
    h('span', { className: 'small-note', text: '导出全部匹配行，含失败尝试和本地拒绝，不受当前分页限制。' })));
  const pager = h('div', { className: 'header-actions usage-pager', 'aria-label': '请求明细分页' },
    button('上一页', 'usage-page', '', { 'data-delta': -1, disabled: data.offset === 0 }),
    h('span', { text: data.total ? `第 ${data.offset + 1}–${data.offset + data.rows.length} 行 / 共 ${data.total} 行` : '共 0 行' }),
    button('下一页', 'usage-page', '', { 'data-delta': 1, disabled: data.offset + data.rows.length >= data.total }));
  wrap.append(pager);
  const details = row => h('details', { className: 'usage-row-details' }, h('summary', { text: '计量详情' }), h('dl', { className: 'details' },
    ...[['路由 ID', row.routeId || '未记录'], ['请求模型', row.req || '未记录'], ['实际返回模型', row.served || '未记录'],
      ['计价模型', row.pricing_model || row.model], ['来源', row.source === 'reported' ? '客户端上报' : row.source === 'through' ? '网关' : '本地拒绝'],
      ['缓存写入', row.cache_write], ['推理 Token', row.reasoning], ['排队 ms', row.queued_ms], ['首 Token ms', row.ttft_ms],
      ['重试耗时 ms', row.retried_ms], ['服务等级', row.tier_served || '未记录']].flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: number(v) })])));
  wrap.append(table(h, '逐请求 / 尝试明细', ['时间（含时区）', '模型 / 供应商', '账号 / 调用密钥', '状态', '输入 / 输出 / 缓存读取', '费用 USD', '总耗时 ms', '计量'],
    data.rows.map(r => [r.t, h('span', {}, h('strong', { className: 'cell-title', text: r.model }), h('span', { className: 'cell-secondary', text: r.providerName || r.provider })),
      h('span', {}, h('span', { className: 'cell-title', text: r.providerAccount || '未记录账号' }), h('span', { className: 'cell-secondary', text: r.callerKeyLabel || r.callerKeyId || '未记录调用密钥' })),
      `${r.status} · ${usageRequestState(r)}`, `${r.in} / ${r.out} / ${r.cache_read}`, r.priced ? money(r.cost) : '未计价', r.ms, details(r)])));
  wrap.append(h('p', { className: 'small-note', text: '仅服务器统计元数据，不含本机会话或内容。' }));
  return wrap;
}

export function renderUsageHeatmap(doc, { h, state }) {
  const data = state.view.data, wrap = h('div', { className: 'usage-results' });
  wrap.append(h('p', { className: 'notice', text: `近 53 周 · ${data.from} 至 ${data.to} · ${data.timeZone}。使用已应用筛选，忽略周期/单日/分页；仅服务器日志，不合并本机会话或其他电脑记录。` }));
  const panel = section(h, '年度用量热力图', '日期按服务器时区；空白表示无原生日志行');
  const grid = h('div', { className: 'usage-heatmap', role: 'list', 'aria-label': '每日用量热力图' });
  const current = h('p', { className: 'usage-heat-detail', role: 'status', 'aria-live': 'polite', text: '聚焦或点击日期查看准确数值。' });
  const byDay = new Map(data.days.map(r => [r.date, r]));
  const draw = metric => {
    const values = data.days.map(r => r[metric]), max = Math.max(0, ...values), nodes = [];
    for (let t = Date.parse(data.from + 'T00:00:00Z'), end = Date.parse(data.to + 'T00:00:00Z'); t <= end; t += 86400000) {
      const day = new Date(t).toISOString().slice(0, 10), row = byDay.get(day), value = row?.[metric];
      const level = value === undefined ? 'empty' : value === 0 ? '0' : String(Math.max(1, Math.ceil(value / (max || 1) * 4)));
      const label = row ? `${day}：${row.calls} 请求，${row.tokens} Token，${money(row.cost)} USD，${row.unpriced} 未计价` : `${day}：无原生日志行`;
      const cell = h('button', { type: 'button', className: 'usage-heat-cell heat-' + level, title: label, 'aria-label': label, 'data-usage-day': day,
        text: String(new Date(t).getUTCDate()) });
      cell.addEventListener('focus', () => { current.textContent = label; });
      cell.addEventListener('click', () => { current.textContent = label; });
      nodes.push(h('div', { role: 'listitem' }, cell));
    }
    grid.replaceChildren(...nodes);
  };
  panel.append(metricControls(h, draw), h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '53 周热力图，可横向滚动' }, grid), current);
  draw('calls');
  wrap.append(panel, table(h, '有记录日期的准确值', ['服务器日期', '请求', 'Token（含缓存）', '费用 USD', '未计价'],
    data.days.map(r => [r.date, r.calls, r.tokens, money(r.cost), r.unpriced])));
  return wrap;
}
