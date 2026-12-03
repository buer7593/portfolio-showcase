const own = (o, key) => Object.prototype.hasOwnProperty.call(o, key);
const isObject = o => o !== null && typeof o === 'object' && !Array.isArray(o);
const keyOf = path => JSON.stringify(path);
const lines = value => value.split(/\r?\n/u).map(item => item.trim()).filter(Boolean);
const yesNo = [['false', '否'], ['true', '是']];
const efforts = ['', 'on', 'low', 'medium', 'high', 'xhigh', 'max'].map(x => [x, x || '不限']);
const GROUP = [
  ['match', '模型匹配模式', 'lines', '每行一个含 * 的模式或 re: 正则；保留动态匹配。'],
  ['affinity', '会话保持', 'text', '', [['', '默认'], ['session', '会话'], ['turn', '单轮'], ['off', '关闭'], ['strict', '严格保持']]],
  ['sink', '临时限流成员后置', 'boolean', '仍有额度但暂时限流的账号或密钥排到其他成员之后；轮换和手动策略不适用。'],
  ['firstToken', '首令牌等待（秒）', 'integer', '0 表示不设额外首令牌等待。'],
  ['patience', '重试等待（秒）', 'integer', '0 使用默认 60 秒，-1 不额外等待，最大 240 秒。'],
  ['off', '停用的成员', 'lines', '每行一个当前组内完整模型标识。'],
  ['pick', '手动选定成员', 'text', '填写组内完整标识；仅手动策略使用。'],
  ['classifier', '分类器', 'text', '意图规则或自动推理使用的完整模型/组标识。'],
  ['effort', '组级推理', 'text', '', [['', '不覆盖'], ['auto', '自动分类']]],
  ['context', '上下文长度', 'integer', '-1 采用最小成员窗口；0 默认采用最大成员窗口；正数指定长度。'],
  ['levels', '对外提供的推理级别', 'lines', '从低到高每行一个原生级别；留空使用成员共有的级别。'],
  ['fast', '快速模式成员', 'lines', '每行一个支持快速模式的组内模型标识。'],
  ['family', '模型族名称', 'text'],
  ['unlists', '隐藏成员的独立目录项', 'boolean', '成员仅通过本组列出，直接指定成员的调用仍可使用；本组停用时不生效。'],
];
const RULE = [
  ['use', '目标成员', 'text', '填写组内完整模型标识。'],
  ['tokens', '令牌阈值', 'integer'], ['images', '包含图片', 'boolean'],
  ['effort', '推理条件', 'text', '', efforts], ['agents', '客户端条件', 'lines', '每行一个客户端标识。'],
  ['intent', '请求意图', 'text', '最多 200 字；使用意图时须设置分类器。'],
  ['compact', '压缩请求', 'boolean'],
  ['folders', '包含目录', 'lines', '每行一个目录，按服务器原生规则匹配。'],
  ['exceptFolders', '排除目录', 'lines'],
  ['pause', '暂停目标成员', 'boolean', '仅支持时间、客户端、目录条件。'],
];

function fail() { throw new Error('路由表单不完整或数值无效，请核对后再保存。'); }
function parse(values) {
  try {
    const advanced = JSON.parse(values.advanced);
    const inputs = JSON.parse(values.routeForm || '{}');
    if (!isObject(advanced) || !isObject(inputs) || !Array.isArray(advanced.rules)
      || !isObject(advanced.weights) || advanced.rules.some(rule => !isObject(rule))) fail();
    return { advanced, inputs };
  } catch { fail(); }
}
function weightIDs(values, advanced, route) {
  return [...new Set([...Object.keys(advanced.weights), ...lines(values.members || ''), ...(route?.baseline?.matched || [])])];
}
function descriptors(values, advanced, route) {
  return [
    ...GROUP.map(([key, label, type, hint, options]) => ({ path: [key], label, type, hint, options })),
    ...weightIDs(values, advanced, route).map(id => ({ path: ['weights', id], label: id, type: 'weight', hint: '留空清除权重覆盖；默认权重为 1，范围 0–1000，原生省略 0 和 1。仅权重策略生效。' })),
    ...advanced.rules.flatMap((rule, index) => [
      ...RULE.map(([key, label, type, hint, options]) => ({ path: ['rules', index, key], label, type, hint, options })),
      { path: ['rules', index, 'time'], label: '启用时间条件', type: 'window', options: [['false', '不限制时间'], ['true', '指定时间窗口']] },
      { path: ['rules', index, 'time', 'from'], label: '开始时间', type: 'text', hint: 'HH:MM，服务器本地时钟；支持跨午夜。' },
      { path: ['rules', index, 'time', 'to'], label: '结束时间', type: 'text' },
      { path: ['rules', index, 'time', 'days'], label: '星期条件', type: 'lines', hint: '每行一个 mon/tue/wed/thu/fri/sat/sun，留空表示每天。' },
    ]),
  ];
}
function rawValue(advanced, descriptor) {
  const path = descriptor.path;
  let value = path.reduce((o, key) => o?.[key], advanced);
  if (descriptor.type === 'window') return value === null ? 'false' : 'true';
  if (value === undefined && path[0] === 'weights') value = 1;
  if (value === undefined && path.length === 4) value = path[3] === 'days' ? [] : path[3] === 'from' ? '09:00' : '18:00';
  return descriptor.type === 'lines' ? (Array.isArray(value) ? value.join('\n') : '') : String(value ?? '');
}
function convert(raw, type) {
  if (typeof raw !== 'string') fail();
  if (type === 'integer' || type === 'weight') {
    if (!/^-?\d+$/u.test(raw) || !Number.isSafeInteger(Number(raw))) fail();
    return Number(raw);
  }
  if (type === 'boolean' || type === 'window') {
    if (!['true', 'false'].includes(raw)) fail();
    return raw === 'true';
  }
  return type === 'lines' ? lines(raw) : raw;
}

// Raw input stays separate so typing a new line or a partial integer never erases an edit.
export function routingFormValues(values, route) {
  const { advanced, inputs } = parse(values);
  const definitions = new Map(descriptors(values, advanced, route).map(d => [keyOf(d.path), d]));
  for (const key of Object.keys(inputs)) if (!definitions.has(key)) fail();
  for (const descriptor of definitions.values()) {
    const key = keyOf(descriptor.path);
    if (!own(inputs, key)) continue;
    if (descriptor.type === 'weight' && inputs[key] === '') {
      delete advanced.weights[descriptor.path[1]];
      continue;
    }
    const value = convert(inputs[key], descriptor.type);
    const path = descriptor.path;
    if (path.length === 4 && advanced.rules[path[1]].time === null) continue;
    const parent = path.slice(0, -1).reduce((o, name) => o[name], advanced);
    if (descriptor.type === 'window') {
      parent.time = value ? (parent.time || { from: '09:00', to: '18:00', days: [] }) : null;
    } else Object.defineProperty(parent, path.at(-1), { value, enumerable: true, configurable: true, writable: true });
  }
  return advanced;
}

export function routingRuleChange(values, route, action, index) {
  const advanced = routingFormValues(values, route);
  const rules = advanced.rules;
  if (action === 'add') {
    rules.push({ use: lines(values.members || '')[0] || '', tokens: 0, images: false,
      effort: '', agents: [], intent: '', compact: false, time: null, folders: [], exceptFolders: [], pause: false });
  } else {
    if (!Number.isInteger(index) || index < 0 || index >= rules.length) fail();
    if (action === 'remove') rules.splice(index, 1);
    else if (['up', 'down'].includes(action)) {
      const to = index + (action === 'up' ? -1 : 1);
      if (to < 0 || to >= rules.length) fail();
      [rules[index], rules[to]] = [rules[to], rules[index]];
    } else fail();
  }
  return { advanced: JSON.stringify(advanced, null, 2), routeForm: '{}' };
}

export function mountRoutingForm(h, container, update) {
  let current, structure;
  const fields = new Map(), buttons = [];
  const notice = h('p', { className: 'notice error', role: 'alert', hidden: true });
  function ruleAction(action, index) {
    if (current.status !== 'editing') return;
    try { update(routingRuleChange(current.values, current.routingDraft, action, index)); }
    catch { notice.hidden = false; notice.textContent = '请先修正数值输入，再调整规则顺序或条数。'; }
  }
  function add(container, descriptor) {
    const key = keyOf(descriptor.path);
    const id = 'routing-input-' + fields.size;
    const options = descriptor.options || (descriptor.type === 'boolean' ? yesNo : null);
    const input = h(options ? 'select' : descriptor.type === 'lines' ? 'textarea' : 'input', {
      id, 'data-route-field': key, type: options || descriptor.type === 'lines' ? undefined : 'text',
      inputmode: ['integer', 'weight'].includes(descriptor.type) ? 'numeric' : undefined,
      autocomplete: 'off', spellcheck: 'false', 'aria-describedby': descriptor.hint ? id + '-hint' : undefined,
    });
    if (options) for (const [value, label] of options) input.append(h('option', { value, text: label }));
    input.addEventListener('input', () => {
      if (current.status !== 'editing') return;
      const inputs = JSON.parse(current.values.routeForm || '{}');
      Object.defineProperty(inputs, key, { value: input.value, enumerable: true, configurable: true, writable: true });
      notice.hidden = true;
      update({ routeForm: JSON.stringify(inputs) });
    });
    const field = h('div', { className: 'field' }, h('label', { for: id, text: descriptor.label }), input);
    if (descriptor.hint) field.append(h('span', { className: 'field-hint', id: id + '-hint', text: descriptor.hint }));
    container.append(field);
    fields.set(key, { input, descriptor });
  }
  function actionButton(label, action, index) {
    const button = h('button', { type: 'button', className: 'button quiet', text: label,
      'data-route-rule': action, 'data-index': index, 'aria-label': index === undefined ? label : `规则 ${index + 1}：${label}` });
    button.addEventListener('click', () => ruleAction(action, index));
    buttons.push({ button, action, index });
    return button;
  }
  function refresh(draft) {
    current = draft;
    const { advanced, inputs } = parse(draft.values);
    const definitions = descriptors(draft.values, advanced, draft.routingDraft);
    const nextStructure = JSON.stringify(definitions.map(d => d.path));
    if (nextStructure !== structure) {
      structure = nextStructure;
      fields.clear(); buttons.length = 0;
      const policies = h('div', { className: 'form-grid' });
      const weights = h('div', { className: 'form-grid' });
      const rules = h('div', { className: 'routing-rules' });
      container.replaceChildren(
        h('fieldset', { className: 'routing-section' }, h('legend', { text: '匹配与调度' }), policies),
        h('fieldset', { className: 'routing-section' }, h('legend', { text: '成员权重' }), weights),
        h('fieldset', { className: 'routing-section' }, h('legend', { text: '条件规则（按顺序）' }),
          h('p', { className: 'small-note', text: '每条规则至少选择一个条件。调整和移除只改变草稿，确认保存后才生效。' }), rules,
          actionButton('添加规则', 'add')), notice);
      for (const descriptor of definitions.filter(d => d.path[0] !== 'rules')) add(descriptor.path[0] === 'weights' ? weights : policies, descriptor);
      advanced.rules.forEach((rule, index) => {
        const grid = h('div', { className: 'form-grid' });
        rules.append(h('section', { className: 'routing-rule' }, h('h3', { text: `规则 ${index + 1}` }), grid,
          h('div', { className: 'row-actions' }, actionButton('上移', 'up', index), actionButton('下移', 'down', index), actionButton('移除草稿规则', 'remove', index))));
        for (const descriptor of definitions.filter(d => d.path[0] === 'rules' && d.path[1] === index)) add(grid, descriptor);
      });
    }
    for (const [key, { input, descriptor }] of fields) {
      const value = own(inputs, key) ? inputs[key] : rawValue(advanced, descriptor);
      if (input.value !== value) input.value = value;
      const path = descriptor.path;
      const windowOn = path.length === 4 ? (inputs[keyOf(['rules', path[1], 'time'])] ?? String(advanced.rules[path[1]].time !== null)) : 'true';
      input.disabled = draft.status !== 'editing' || windowOn !== 'true';
    }
    for (const { button, action, index } of buttons) button.disabled = draft.status !== 'editing'
      || (action === 'up' && index === 0) || (action === 'down' && index === advanced.rules.length - 1);
  }
  return { refresh };
}
