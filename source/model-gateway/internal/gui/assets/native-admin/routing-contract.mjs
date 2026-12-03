const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = (value) => Array.isArray(value) ? value.map(clone)
  : object(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])) : value;
const freeze = (value) => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

const GROUP_FIELDS = {
  id: ['string', ''], name: ['string', ''], members: ['strings', []], match: ['strings', []],
  routing: ['string', ''], affinity: ['string', ''], sink: ['boolean', false], firstToken: ['integer', 0],
  patience: ['integer', 0], off: ['strings', []], pick: ['string', ''], rules: ['rules', []],
  classifier: ['string', ''], effort: ['string', ''], context: ['integer', 0], levels: ['strings', []],
  fast: ['strings', []], weights: ['weights', {}], family: ['string', ''], unlists: ['boolean', false],
};
const RULE_FIELDS = {
  use: ['string', ''], tokens: ['integer', 0], images: ['boolean', false], effort: ['string', ''],
  agents: ['strings', []], intent: ['string', ''], compact: ['boolean', false], time: ['time', null],
  folders: ['strings', []], exceptFolders: ['strings', []], pause: ['boolean', false],
};
const TIME_FIELDS = { from: ['string', ''], to: ['string', ''], days: ['strings', []] };
const GROUP_META = {
  matched: ['strings', []], auto: ['boolean', false], hidden: ['boolean', false], disabled: ['boolean', false],
  ready: ['boolean', false], holds: ['strings', []], offers: ['strings', []], shared: ['strings', []],
  picked: ['string', ''], decides: ['boolean', false], editBlocked: ['boolean', false],
};
const MODEL_FIELDS = {
  id: ['string', ''], name: ['string', ''], provider: ['string', ''], providerName: ['string', ''],
  icon: ['string', ''], context: ['integer', 0], efforts: ['strings', []], canFast: ['boolean', false],
  ownFast: ['boolean', false], images: ['boolean', false], imagesUnknown: ['boolean', false],
  sub: ['boolean', false], vendorPicks: ['boolean', false],
};
const MEMBER_FIELDS = {
  id: ['string', ''], ready: ['boolean', false], on: ['integer', 0], provider: ['string', ''],
  name: ['string', ''], icon: ['string', ''], model: ['string', ''], group: ['boolean', false],
  providerOff: ['boolean', false], of: ['string', ''], effort: ['string', ''], fast: ['boolean', false],
  canFast: ['boolean', false], ownFast: ['boolean', false], efforts: ['strings', []], context: ['integer', 0],
  images: ['boolean', false], imagesUnknown: ['boolean', false],
};
const ROUTINGS = Object.freeze({ '': '智能路由', order: '顺序', rotate: '轮换', usage: '最少使用', pace: '用量节奏', weight: '权重', manual: '手动选择' });
const AFFINITIES = ['', 'session', 'turn', 'off', 'strict'];
const MEMBER_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const RULE_EFFORTS = ['', 'on', 'low', 'medium', 'high', 'xhigh', 'max'];
const ACTIONS = ['create', 'edit', 'copy', 'share', 'import', 'template', 'arrange', 'delete', 'hide', 'show', 'enable', 'disable'];
const GLOBAL_ACTIONS = ['create', 'import', 'template', 'arrange'];
const TEMPLATE_NAMES = { smart: '智能分流', thrifty: '节省用量', steady: '稳定备用' };
const READBACK_NOTE = ' 这只是当前读回状态，不证明上次写请求成功；不得据此自动重放。';
const SCHEMA_MESSAGE = '原生路由响应的结构或字段类型不符合当前契约，不能按空列表或可保存配置处理。';

export class RoutingValidationError extends Error {
  constructor(code, message) { super(message); this.name = 'RoutingValidationError'; this.code = code; }
}
function fail(code, message) { throw new RoutingValidationError(code, message); }
function ensure(condition, code = 'INVALID_ROUTING_DATA', message = SCHEMA_MESSAGE) {
  if (!condition) fail(code, message);
}
function safely(work, code = 'INVALID_ROUTING_DATA', message = SCHEMA_MESSAGE) {
  try { return work(); } catch (error) {
    if (error instanceof RoutingValidationError) throw error;
    throw new RoutingValidationError(code, message);
  }
}
function typed(value, type, tracker) {
  if (type === 'string') { ensure(typeof value === 'string'); return value; }
  if (type === 'boolean') { ensure(typeof value === 'boolean'); return value; }
  if (type === 'integer') { ensure(Number.isSafeInteger(value)); return value; }
  if (type === 'strings') { ensure(Array.isArray(value) && value.every((item) => typeof item === 'string')); return [...value]; }
  if (type === 'weights') {
    ensure(object(value));
    return Object.fromEntries(Object.entries(value).map(([key, weight]) => {
      ensure(Number.isSafeInteger(weight));
      return [key, weight];
    }));
  }
  if (type === 'rules') {
    ensure(Array.isArray(value));
    return value.map((rule) => fields(rule, RULE_FIELDS, ['use'], tracker, true));
  }
  if (type === 'time') return value === null ? null : fields(value, TIME_FIELDS, ['from', 'to'], tracker, true);
  fail('INVALID_ROUTING_DATA', SCHEMA_MESSAGE);
}
function fields(source, schema, required = [], tracker = { unknown: false }, trackUnknown = false) {
  ensure(object(source));
  for (const key of required) ensure(own(source, key));
  if (trackUnknown && Object.keys(source).some((key) => !own(schema, key))) tracker.unknown = true;
  return Object.fromEntries(Object.entries(schema).map(([key, [type, fallback]]) =>
    [key, own(source, key) ? typed(source[key], type, tracker) : clone(fallback)]));
}
function ref(value) {
  return typeof value === 'string' && /^[^/\s:]+\/[^\s]+$/u.test(value)
    && !value.includes('*') && !/[\u0000-\u001f\u007f]/u.test(value);
}
function slug(value) {
  return value.toLowerCase().split(/[^a-z0-9.]+/u).filter(Boolean).join('-')
    .replace(/\.{2,}/gu, '.').replace(/^[-.]+|[-.]+$/gu, '');
}
function validID(value) { return typeof value === 'string' && value.length > 0 && value === slug(value); }
function unique(values) { return new Set(values).size === values.length; }
function normalizeGroup(raw) {
  const tracker = { unknown: false };
  const config = fields(raw, GROUP_FIELDS, ['id', 'name', 'members'], tracker);
  const meta = fields(raw, GROUP_META, ['ready', 'holds', 'offers', 'shared'], tracker);
  const known = new Set([...Object.keys(GROUP_FIELDS), ...Object.keys(GROUP_META), 'memberInfo', 'patterns', 'classifierFailed']);
  if (Object.keys(raw).some((key) => !known.has(key))) tracker.unknown = true;
  ensure(validID(config.id) && config.members.every(ref) && unique(config.members));
  ensure(meta.matched.every((id) => config.members.includes(id)) && unique(meta.matched));
  ensure(Array.isArray(raw.memberInfo) && Array.isArray(raw.patterns));
  const memberInfo = raw.memberInfo.map((item) => {
    const value = fields(item, MEMBER_FIELDS, ['id', 'ready', 'on']);
    ensure(ref(value.id) && value.on >= 0);
    return Object.fromEntries(['id', 'ready', 'on', 'group', 'providerOff', 'of', 'effort', 'fast', 'canFast'].map((key) => [key, value[key]]));
  });
  ensure(memberInfo.length === config.members.length && unique(memberInfo.map((item) => item.id))
    && memberInfo.every((item) => config.members.includes(item.id)));
  const patterns = raw.patterns.map((item) => {
    ensure(object(item) && typeof item.pattern === 'string' && Number.isSafeInteger(item.models) && item.models >= 0);
    return { pattern: item.pattern, models: item.models };
  });
  // pools.who, diagnostics, icons, sharing/import answers and unknown fields never enter the projection.
  return { ...config, ...meta, memberInfo, patterns, editBlocked: meta.editBlocked || tracker.unknown };
}
function normalizeModel(raw) {
  const value = fields(raw, MODEL_FIELDS, ['id', 'name', 'provider', 'providerName']);
  ensure(ref(value.id) && value.provider.length > 0 && value.id.startsWith(value.provider + '/') && value.provider !== 'group');
  delete value.icon;
  return value;
}

/** Accept raw GET /api/groups data, or this function's sanitized projection. Never a response envelope. */
export function parseRoutingData(data) {
  return safely(() => {
    ensure(object(data));
    const projected = data.kind === 'routing-data-v1';
    ensure(Array.isArray(data.groups) && Array.isArray(data.models) && Array.isArray(data.deciders) && typeof data.found === 'boolean');
    if (!projected) ensure(Array.isArray(data.pools) && Array.isArray(data.templates));
    const groups = data.groups.map(normalizeGroup);
    const models = data.models.map(normalizeModel);
    const deciders = data.deciders.map(normalizeModel);
    const templateChoices = projected ? data.templateChoices ?? [] : data.templates.map((item) => {
      ensure(object(item) && typeof item.kind === 'string' && object(item.group));
      ensure(item.group.members === undefined || item.group.members === null || Array.isArray(item.group.members) && item.group.members.every(ref));
      ensure(item.group.name === undefined || typeof item.group.name === 'string');
      ensure(item.need === undefined || typeof item.need === 'string');
      return { kind: item.kind, name: item.group.name || item.kind,
        available: own(TEMPLATE_NAMES, item.kind) && (item.group.members?.length || 0) > 0,
        memberCount: item.group.members?.length || 0, need: item.need || '' };
    });
    ensure(Array.isArray(templateChoices) && templateChoices.every((item) => object(item)
      && typeof item.kind === 'string' && typeof item.name === 'string' && typeof item.available === 'boolean'
      && Number.isSafeInteger(item.memberCount) && item.memberCount >= 0 && typeof item.need === 'string')
      && unique(templateChoices.map((item) => item.kind)));
    ensure(unique(groups.map((item) => item.id)) && unique(models.map((item) => item.id)) && unique(deciders.map((item) => item.id)));
    return { kind: 'routing-data-v1', groups, models, deciders, found: data.found,
      templateChoices: templateChoices.map(({ kind, name, available, memberCount, need }) => ({ kind, name, available, memberCount, need })) };
  });
}

function writable(group) {
  const value = Object.fromEntries(Object.keys(GROUP_FIELDS).map((key) => [key, clone(group[key])]));
  // SaveGroup/ownMembers must not pin the models a pattern happens to match today.
  value.members = value.members.filter((id) => !group.matched.includes(id));
  return value;
}
function actionIssue(action, group, groups) {
  if (!ACTIONS.includes(action)) return ['ACTION_UNSUPPORTED', '此路由动作尚未接入；远程获取和自动发现总开关不执行。'];
  if (GLOBAL_ACTIONS.includes(action)) return null;
  if (!group) return ['GROUP_MISSING', '本次读取中没有目标路由组，请重新读取后再操作。'];
  if (action === 'edit') {
    if (group.hidden) return ['GROUP_HIDDEN', '隐藏的自动发现组须先恢复显示，不能通过保存隐式恢复。'];
    if (group.editBlocked) return ['UNMAPPED_FIELDS', '该组或规则含未映射字段，完整保存可能丢失配置，暂时仅允许不覆盖配置的专用动作。'];
    if (!group.auto && group.id.startsWith('auto-')) return ['LOSSY_NATIVE_VIEW', '该自定义 auto- 组的原生读取可能省略已移除供应商的成员，不能保证无损覆盖编辑。'];
  }
  if (action === 'hide' && !group.auto) return ['NOT_AUTO_GROUP', '隐藏只适用于自动发现组；自定义组请使用停用，不冒充可见开关。'];
  if (action === 'show' && (!group.auto || !group.hidden)) return ['NOT_HIDDEN_AUTO_GROUP', '恢复显示只适用于当前读取中已隐藏的自动发现组。'];
  if (action === 'delete' && group.auto) return ['AUTO_HIDE_REQUIRED', '自动发现组的原生删除实际是隐藏，请明确选择隐藏动作。'];
  if (action !== 'show' && group.hidden) return ['GROUP_HIDDEN', '目标已隐藏，当前仅支持恢复显示。'];
  if (['enable', 'disable'].includes(action)) {
    if (group.auto) return ['AUTO_SWITCH_UNSUPPORTED', '自动发现组不支持启停，请使用隐藏或恢复显示。'];
    if ((action === 'enable') === !group.disabled) return ['NO_CHANGE', '目标已经处于所请求的启停状态，没有待提交变更。'];
    if (action === 'disable' && groups.some((other) => other.id !== group.id && !other.hidden && !other.disabled && other.classifier === 'group/' + group.id)) {
      return ['GROUP_IN_USE', '该组仍是其他启用组的分类器，须先在原生配置中解除依赖。'];
    }
  }
  if (['delete', 'hide'].includes(action) && groups.some((other) => !other.hidden
    && (other.members.includes('group/' + group.id) || other.classifier === 'group/' + group.id))) {
    return ['GROUP_IN_USE', '该组仍被其他组作为成员或分类器引用，不能删除或隐藏。'];
  }
  return null;
}
function requireAction(action, group, groups) {
  const problem = actionIssue(action, group, groups);
  if (problem) fail(...problem);
}

/** Drafts always bind the full native directory read, including global operations. */
export function newRoutingDraft(action, id, data) {
  return safely(() => {
    const snapshot = parseRoutingData(data);
    const group = snapshot.groups.find((item) => item.id === id) || null;
    if (action === 'toggle') {
      ensure(group, 'GROUP_MISSING', '本次读取中没有目标路由组，请重新读取后再操作。');
      action = group.disabled ? 'enable' : 'disable';
    }
    requireAction(action, group, snapshot.groups);
    ensure(action !== 'create' || id === null || id === undefined || typeof id === 'string', 'INVALID_DRAFT', '新建路由组标识必须是文本。');
    const baseline = GLOBAL_ACTIONS.includes(action) ? null : clone(group);
    const values = action === 'arrange' ? { order: snapshot.groups.map((item) => item.id) }
      : action === 'import' ? { text: '' } : action === 'template' ? { template: snapshot.templateChoices.find((item) => item.available)?.kind || '', name: '' }
        : action === 'share' ? {} : action === 'copy' ? { name: '' } : action === 'create' ? fields({}, GROUP_FIELDS) : writable(group);
    if (action === 'create') values.id = id || '';
    const warnings = [];
    if (action === 'share') warnings.push('原生分享不包含账号或密钥，并移除目录条件规则。确认后仅在本弹窗显示文本，不自动复制或外发。');
    if (action === 'import') warnings.push('仅粘贴 Magpie 分享文本；不获取远程地址。原生会映射可用成员、略过缺失成员及相应规则，生成默认启用的新组，并为重名自动编号。确认前请核对来源和目标服务器。');
    if (action === 'template') warnings.push('原生按服务器当前模型创建默认启用的新组；自动选成员和分类器，并处理重名，不使用浏览器预览重建配置。');
    if (action === 'arrange') warnings.push('保存当前目录全部组的完整顺序，包括隐藏组；不修改组配置。并发目录变化将由打开时版本拒绝，不自动合并或重放。');
    if (action === 'copy') warnings.push('由原生服务复制完整配置，生成默认启用的自定义新组，原组保持不变。名称留空使用原生默认值，名称和标识冲突由原生自动编号。保存与排序可能分步完成，失败先读回核对，不得自动重提。');
    if (action === 'edit' && group.auto) warnings.push('保存会把自动发现组固化为自定义组，需要用户明确确认；不是仅修改显示名称。');
    if (action === 'delete' && group.id.startsWith('auto-')) warnings.push('删除该自定义配置后，如原生仍能自动发现同标识组，将转为隐藏记录。');
    if (action === 'create') warnings.push('原生 save 没有仅创建模式；必须绑定打开草稿时的 GET revision，防止并发同名覆盖。');
    const context = {
      groups: snapshot.groups.map((item) => ({ id: item.id, members: [...item.members], classifier: item.classifier,
        holds: [...item.holds], auto: item.auto, hidden: item.hidden, disabled: item.disabled, decides: item.decides })),
      models: snapshot.models.map((item) => ({ id: item.id, canFast: item.canFast })),
      deciderIDs: snapshot.deciders.map((item) => item.id),
      templateChoices: clone(snapshot.templateChoices),
    };
    return { kind: 'routing-draft-v1', action, id: GLOBAL_ACTIONS.includes(action) ? null : group.id, values,
      baseline: freeze(baseline), context: freeze(context), confirmed: false, warnings };
  }, 'INVALID_DRAFT', '无法建立路由草稿，请重新读取原生配置。');
}

function equal(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((value, index) => equal(value, right[index]));
  if (!object(left) || !object(right)) return false;
  const keys = Object.keys(left).sort();
  return equal(keys, Object.keys(right).sort()) && keys.every((key) => equal(left[key], right[key]));
}
function memberKnown(id, draft) {
  if (!ref(id)) return false;
  if (id.startsWith('group/')) return draft.context.groups.some((group) => 'group/' + group.id === id && !group.hidden);
  const exact = draft.context.models.some((model) => model.id === id) || draft.context.deciderIDs.includes(id);
  if (exact || draft.baseline?.members.includes(id)) return true;
  const colon = id.lastIndexOf(':');
  return colon > id.indexOf('/') && MEMBER_EFFORTS.includes(id.slice(colon + 1))
    && draft.context.models.some((model) => model.id === id.slice(0, colon));
}
function cleanArray(values, message) {
  ensure(unique(values) && values.every((value) => value.length > 0 && value === value.trim()), 'INVALID_VALUES', message);
}
function validateTime(time) {
  if (!time) return;
  const clock = (value) => /^(?:[01]?\d|2[0-3]):[0-5]\d$/u.test(value);
  ensure(clock(time.from) && clock(time.to), 'INVALID_RULE', '规则时间须为有效的本地时钟时间。');
  ensure(unique(time.days) && time.days.every((day) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].includes(day)), 'INVALID_RULE', '规则星期须使用原生的三字母小写星期标识，且不能重复。');
  const minutes = (value) => { const [hours, mins] = value.split(':').map(Number); return hours * 60 + mins; };
  ensure(minutes(time.from) !== minutes(time.to) || (time.days.length > 0 && time.days.length < 7), 'INVALID_RULE', '规则时间不能覆盖每一天的全天。');
}
function validateGraph(value, draft) {
  const groups = new Map(draft.context.groups.map((group) => [group.id, group]));
  groups.set(value.id, { id: value.id, members: value.members, hidden: false });
  function visit(id, trail) {
    ensure(!trail.includes(id) && trail.length < 8, 'GROUP_CYCLE', '嵌套路由存在循环或超过当前支持的八层深度，不能保存。');
    const group = groups.get(id);
    ensure(group && !group.hidden, 'GROUP_REFERENCE', '嵌套组不存在或已隐藏，请重新选择原生组。');
    for (const member of group.members) if (member.startsWith('group/')) visit(member.slice(6), [...trail, id]);
  }
  visit(value.id, []);
}
function validateSave(value, draft) {
  ensure(validID(value.id), 'INVALID_ID', '路由标识须为规范的小写字母、数字、点和短横线组合，不能含连续点或连续短横线。');
  if (draft.action === 'create') {
    ensure(!value.id.startsWith('auto-'), 'RESERVED_ID', 'auto- 前缀保留给原生自动发现组，新建自定义组不能使用。');
    ensure(!draft.context.groups.some((group) => group.id === value.id), 'DUPLICATE_ID', '本次原生读取中已有同标识路由组，不能把新建变成覆盖编辑。');
  } else ensure(value.id === draft.id, 'ID_RENAME_UNSUPPORTED', '本阶段不修改已有路由组标识；原生改标识是先保存再重命名，不能冒充单步原子编辑。');
  ensure(own(ROUTINGS, value.routing) && AFFINITIES.includes(value.affinity), 'INVALID_POLICY', '路由或会话保持策略不属于当前原生枚举。');
  ensure(['', 'auto'].includes(value.effort), 'INVALID_EFFORT', '组级推理策略只能留空或使用原生 auto 模式。');
  ensure(value.firstToken >= 0 && value.patience >= -1 && value.patience <= 240 && value.context >= -1, 'INVALID_RANGE', '首令牌等待、重试耐心或上下文长度超出当前原生范围。');
  for (const name of ['members', 'match', 'off', 'fast', 'levels']) cleanArray(value[name], '路由列表项必须非空、无首尾空白且不能重复。');
  ensure(value.members.length > 0 || value.match.length > 0, 'EMPTY_GROUP', '路由组至少需要一个原生成员或一个模型匹配模式。');
  ensure(value.members.every((member) => memberKnown(member, draft)), 'INVALID_MEMBER', '成员必须使用本次原生读取中的 provider/model 复合标识、明确推理级别或可用的 group/id；不能仅用模型名称。');
  for (const pattern of value.match) ensure(pattern.startsWith('re:') ? pattern.slice(3).trim().length > 0 : pattern.includes('*'), 'INVALID_PATTERN', '匹配模式须包含星号，或使用非空的 re: 正则表达式；最终语法由原生 Go 校验。');
  const samePatterns = draft.baseline && equal(value.match, draft.baseline.match);
  const available = new Set([...value.members, ...(samePatterns ? draft.baseline.matched : [])]);
  for (const member of [...value.off, ...value.fast, ...Object.keys(value.weights)]) {
    ensure(available.has(member), 'DANGLING_MEMBER', '停用、快速模式或权重引用不在当前明确成员及未改动的模式匹配成员中，保存会丢弃该配置，请先核对。');
  }
  ensure(!value.pick || available.has(value.pick), 'INVALID_PICK', '手动选择的成员不在当前组中，不能依赖原生保存时静默清空。');
  ensure(value.routing === 'manual' || available.size === 0 || value.off.length < available.size, 'ALL_MEMBERS_OFF', '非手动路由不能停用当前全部成员。');
  for (const [member, weight] of Object.entries(value.weights)) {
    ensure(weight >= 0 && weight <= 1000, 'INVALID_WEIGHT', '成员权重必须为零至一千之间的整数；原生会省略零和默认权重一。');
    ensure(memberKnown(member, draft), 'INVALID_WEIGHT', '权重须使用原生复合成员标识。');
  }
  const allMembers = [...available];
  ensure(!allMembers.some((member) => member.startsWith('group/')
    && draft.context.groups.find((group) => 'group/' + group.id === member)?.decides),
    'DECISION_GROUP_MEMBER', '决策组只能作为分类器，不能作为对话路由的嵌套成员。');
  const decisionCount = allMembers.filter((member) => draft.context.deciderIDs.includes(member)).length;
  if (decisionCount) {
    ensure(decisionCount === allMembers.length, 'MIXED_DECISION_MODELS', '决策模型与对话模型不能混合在同一路由组中。');
    ensure(!value.match.length && !value.rules.length && !value.classifier && !value.effort
      && !value.levels.length && !value.fast.length, 'INVALID_DECISION_GROUP', '决策模型组不支持匹配模式、对话规则、分类器、推理级别或快速模式。');
  }
  for (const member of value.fast) {
    ensure(!member.startsWith('group/'), 'INVALID_FAST', '嵌套组不能直接设置成员快速模式。');
    const model = draft.context.models.find((item) => item.id === member);
    ensure(!model || model.canFast, 'INVALID_FAST', '当前原生模型未声明可用快速模式。');
  }
  for (const rule of value.rules) {
    ensure(available.has(rule.use), 'INVALID_RULE', '规则目标不在当前组的明确成员或未改动的匹配成员中。');
    ensure(rule.tokens >= 0 && RULE_EFFORTS.includes(rule.effort), 'INVALID_RULE', '规则令牌阈值或推理级别不合法。');
    ensure([...rule.intent.trim().replace(/\s+/gu, ' ')].length <= 200, 'INVALID_RULE', '规则意图最多二百个字符。');
    for (const list of [rule.agents, rule.folders, rule.exceptFolders]) cleanArray(list, '规则列表项须非空、无首尾空白且不能重复。');
    validateTime(rule.time);
    ensure(rule.tokens > 0 || rule.images || rule.effort || rule.agents.length || rule.intent.trim()
      || rule.compact || rule.time || rule.folders.length || rule.exceptFolders.length, 'INVALID_RULE', '每条路由规则至少需要一个原生支持的条件。');
    ensure(!rule.pause || !(rule.tokens > 0 || rule.images || rule.effort || rule.intent || rule.compact), 'INVALID_RULE', '暂停规则只能按时间、代理或目录生效，不能按请求内容生效。');
  }
  const needsClassifier = value.rules.some((rule) => rule.intent.trim()) || value.effort === 'auto';
  ensure(!needsClassifier || value.classifier, 'CLASSIFIER_REQUIRED', '意图规则或自动推理需要原生分类器。');
  ensure(needsClassifier || !value.classifier, 'UNUSED_CLASSIFIER', '当前没有使用分类器的规则或自动推理设置；原生保存会清空分类器，请明确处理后再保存。');
  if (value.classifier) {
    ensure(value.classifier !== 'group/' + value.id && memberKnown(value.classifier, draft), 'INVALID_CLASSIFIER', '分类器须为原生模型或其他可用组，不能引用自身。');
    if (value.classifier.startsWith('group/')) ensure(!draft.context.groups.find((group) => 'group/' + group.id === value.classifier)?.disabled, 'INVALID_CLASSIFIER', '已停用的组不能作为分类器。');
  }
  validateGraph(value, draft);
}

/** Returns {path, body, intent}, or {error: {code, message}}. No HTTP, revision, retries or logging. */
export function routingRequest(draft) {
  try {
    return safely(() => {
      ensure(object(draft) && draft.kind === 'routing-draft-v1' && object(draft.context)
        && Array.isArray(draft.context.groups) && Array.isArray(draft.context.models) && Array.isArray(draft.context.deciderIDs), 'INVALID_DRAFT', '路由草稿缺少打开时的原生上下文，请重新打开。');
      const action = draft.action;
      requireAction(action, draft.baseline, draft.context.groups);
      ensure(GLOBAL_ACTIONS.includes(action) || (draft.id === draft.baseline.id && draft.context.groups.some((group) => group.id === draft.id)), 'INVALID_DRAFT', '路由草稿目标与打开时的原生记录不一致。');
      if (['copy', 'share', 'import', 'template', 'arrange', 'delete', 'hide'].includes(action) || (action === 'edit' && draft.baseline.auto)) {
        ensure(draft.confirmed === true, 'CONFIRMATION_REQUIRED', '请用户明确确认复制、删除、隐藏或自动组转为自定义组，再生成写请求。');
      }
      if (['import', 'template', 'arrange', 'share'].includes(action)) {
        ensure(object(draft.values), 'INVALID_DRAFT', '路由操作草稿缺少字段。');
        const beforeIDs = draft.context.groups.map((group) => group.id);
        let body;
        if (action === 'share') {
          ensure(Object.keys(draft.values).length === 0, 'INVALID_DRAFT', '分享只接受源组标识。');
          body = { id: draft.id };
        } else if (action === 'arrange') {
          ensure(Object.keys(draft.values).length === 1 && Array.isArray(draft.values.order)
            && unique(draft.values.order) && draft.values.order.length === beforeIDs.length
            && draft.values.order.every((id) => beforeIDs.includes(id)), 'INVALID_ORDER', '顺序必须恰好包含打开时的全部原生组标识一次。');
          body = { order: [...draft.values.order] };
        } else if (action === 'import') {
          ensure(Object.keys(draft.values).length === 1 && typeof draft.values.text === 'string', 'INVALID_DRAFT', '导入只接受原生分享文本。');
          sharedEnvelope(draft.values.text);
          body = { text: draft.values.text };
        } else {
          ensure(Object.keys(draft.values).length === 2 && typeof draft.values.name === 'string'
            && typeof draft.values.template === 'string' && own(TEMPLATE_NAMES, draft.values.template)
            && draft.context.templateChoices?.some((item) => item.kind === draft.values.template && item.available),
          'TEMPLATE_UNAVAILABLE', '请选择打开时原生目录中可用的模板；缺少模型的模板不能创建。');
          body = { kind: draft.values.template, name: draft.values.name.trim() };
          ensure(!/[\u0000-\u001f\u007f]/u.test(body.name), 'INVALID_VALUES', '名称不能包含控制字符。');
        }
        return { path: '/api/groups/' + action, body, intent: freeze({ kind: 'routing-intent-v1', action,
          id: draft.id, beforeIDs, ...(action === 'arrange' ? { order: [...body.order] } : {}) }) };
      }
      if (action === 'copy') {
        ensure(object(draft.values) && Object.keys(draft.values).length === 1 && typeof draft.values.name === 'string',
          'INVALID_DRAFT', '复制只接受新组名称；完整配置由原生服务从源组复制。');
        const name = draft.values.name.trim();
        ensure(!/[\u0000-\u001f\u007f]/u.test(name), 'INVALID_VALUES', '新组名称不能包含控制字符。');
        return { path: '/api/groups/copy', body: { id: draft.id, name },
          intent: freeze({ kind: 'routing-intent-v1', action, id: draft.id, beforeIDs: draft.context.groups.map((group) => group.id) }) };
      }
      if (action === 'create' || action === 'edit') {
        ensure(object(draft.values) && Object.keys(GROUP_FIELDS).every((key) => own(draft.values, key)),
          'INCOMPLETE_DRAFT', '保存草稿缺少完整组字段，不能用精简表单覆盖原生高级配置。');
        if (action === 'edit') {
          ensure(Array.isArray(draft.values.rules) && draft.values.rules.every((rule) => object(rule)
            && Object.keys(RULE_FIELDS).every((key) => own(rule, key))
            && (rule.time === null || (object(rule.time) && Object.keys(TIME_FIELDS).every((key) => own(rule.time, key))))),
            'INCOMPLETE_RULE', '编辑草稿的规则或时间窗口缺少完整字段，不能把隐藏的高级条件静默清空。');
        }
        const tracker = { unknown: false };
        const body = fields(draft.values, GROUP_FIELDS, Object.keys(GROUP_FIELDS), tracker, true);
        ensure(!tracker.unknown, 'UNMAPPED_FIELDS', '草稿包含未映射的组或规则字段，不能静默丢弃后全量保存。');
        validateSave(body, draft);
        body.name = body.name.trim() || body.id;
        if (body.routing === 'manual' && !body.pick && body.members.length) body.pick = body.members[0];
        const expected = clone(body);
        // The server omits weight 0/1; compare its effective saved form, not object key insertion order.
        expected.weights = Object.fromEntries(Object.entries(expected.weights).filter(([, weight]) => weight > 1));
        return { path: '/api/groups/save', body, intent: freeze({ kind: 'routing-intent-v1', action, id: body.id,
          expected, disabled: draft.baseline?.disabled || false, auto: false, hidden: false }) };
      }
      const paths = { delete: '/api/groups/delete', hide: '/api/groups/delete', show: '/api/groups/show', enable: '/api/groups/switch', disable: '/api/groups/switch' };
      const body = { id: draft.id };
      if (action === 'enable' || action === 'disable') body.on = action === 'enable';
      return { path: paths[action], body, intent: freeze({ kind: 'routing-intent-v1', action, id: draft.id }) };
    }, 'INVALID_DRAFT', '路由草稿结构不完整或字段类型错误，不能生成写请求。');
  } catch (error) {
    return { error: { code: error instanceof RoutingValidationError ? error.code : 'INVALID_DRAFT',
      message: error instanceof RoutingValidationError ? error.message : '路由草稿不可用，请重新读取。' } };
  }
}

const FIELD_LABELS = ['标识', '名称', '明确成员', '匹配模式', '路由策略', '会话保持', '限流下沉', '首令牌等待',
  '重试耐心', '停用成员', '手动选择', '完整规则', '分类器', '组级推理', '上下文长度', '推理级别', '快速模式', '权重', '分组标签', '成员列表隐藏'];

/** A Chinese read-only comparison, never a mutation receipt or authorization to retry. */
export function routingReadback(intent, data) {
  try {
    ensure(object(intent) && intent.kind === 'routing-intent-v1' && ACTIONS.includes(intent.action)
      && (GLOBAL_ACTIONS.includes(intent.action) || validID(intent.id)));
    const groups = parseRoutingData(data).groups;
    if (intent.action === 'share') return '当前组列表不能恢复上次分享文本；不自动重新生成或复制。' + READBACK_NOTE;
    if (intent.action === 'arrange') {
      ensure(Array.isArray(intent.order) && unique(intent.order) && intent.order.every(validID));
      return (equal(groups.map((group) => group.id), intent.order) ? '当前完整顺序与目标一致。' : '当前完整顺序与目标存在差异。') + READBACK_NOTE;
    }
    if (['copy', 'import', 'template'].includes(intent.action)) {
      ensure(Array.isArray(intent.beforeIDs) && intent.beforeIDs.every(validID) && unique(intent.beforeIDs)
        && (intent.action !== 'copy' || intent.beforeIDs.includes(intent.id)));
      const added = groups.filter((group) => !intent.beforeIDs.includes(group.id));
      const label = intent.action === 'copy' ? '复制及排序' : intent.action === 'import' ? '导入与成员映射' : '模板创建';
      return (added.length ? `当前读回比打开草稿时新增 ${added.length} 个路由组；可能包含其他客户端的变更，不能据此认定本次${label}完成。`
        : `当前读回未发现新增路由组，不能确认本次${intent.action === 'copy' ? '复制' : label}结果。`) + READBACK_NOTE;
    }
    const current = groups.find((group) => group.id === intent.id);
    if (intent.action === 'delete') return (current && !current.hidden
      ? '当前读回仍有可见的同标识组，不能确认删除目标状态。'
      : current ? '当前同标识自动发现组已隐藏，自定义配置不再显示。' : '当前读回已无同标识路由组。') + READBACK_NOTE;
    if (intent.action === 'hide') return (current?.hidden
      ? '当前读回目标组已隐藏。' : current ? '当前读回目标组仍可见。' : '当前列表中没有目标组，无法区分隐藏记录与自动发现条件变化。') + READBACK_NOTE;
    if (!current) return '当前读回没有目标组，不能确认本次目标状态。' + READBACK_NOTE;
    if (intent.action === 'show') return (current.auto && !current.hidden
      ? '当前读回自动发现组已恢复显示。' : '当前读回尚不能确认自动发现组恢复显示。') + READBACK_NOTE;
    if (intent.action === 'enable' || intent.action === 'disable') return (!current.auto && !current.hidden && current.disabled === (intent.action === 'disable')
      ? '当前读回组的启停状态与目标一致。' : '当前读回组的启停状态与目标不一致。') + READBACK_NOTE;
    ensure(object(intent.expected) && Object.keys(GROUP_FIELDS).every((key) => own(intent.expected, key)));
    if (current.editBlocked) return '当前读回出现未映射字段，无法确认完整配置一致。' + READBACK_NOTE;
    const actual = writable(current);
    const differing = Object.keys(GROUP_FIELDS).flatMap((key, index) => equal(actual[key], intent.expected[key]) ? [] : [FIELD_LABELS[index]]);
    if (current.disabled !== intent.disabled || current.auto !== intent.auto || current.hidden !== intent.hidden) differing.push('原生启停或自动发现状态');
    return (differing.length ? '当前读回与目标存在差异：' + differing.join('、') + '。'
      : '当前读回的全部已映射可编辑字段与目标一致。') + READBACK_NOTE;
  } catch {
    return '读回响应或核对意图不符合当前契约，无法核对；不得当作空列表、成功结果或自动重提依据。';
  }
}

/** Safe table projection: no rules, folder paths, account names, credentials or diagnostic bodies. */
export function routeRows(data) {
  const snapshot = parseRoutingData(data);
  return snapshot.groups.map((group) => ({
    id: group.id, name: group.name || group.id, source: group.auto ? '自动发现' : '自定义',
    routing: own(ROUTINGS, group.routing) ? ROUTINGS[group.routing] : '未知策略（只读）',
    status: group.hidden ? '已隐藏' : group.disabled ? '已停用' : group.ready ? '有就绪成员' : '暂无就绪成员',
    visible: !group.hidden, disabled: group.disabled, ready: group.ready,
    memberCount: group.members.length, explicitMemberCount: group.members.length - group.matched.length,
    matchedMemberCount: group.matched.length, ruleCount: group.rules.length,
    actions: ACTIONS.filter((action) => !GLOBAL_ACTIONS.includes(action) && !actionIssue(action, group, snapshot.groups)),
    editWarning: actionIssue('edit', group, snapshot.groups)?.[1] || '',
  }));
}

function sharedEnvelope(text) {
  ensure(typeof text === 'string' && text.length > 0 && text.length <= 1024 * 1024,
    'INVALID_SHARE', '分享文本为空或超过一百万字符。');
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  let value;
  try { value = JSON.parse(text.slice(start, end + 1)); } catch { fail('INVALID_SHARE', '请输入 Magpie 原生分享的完整 JSON 文本，可保留外围说明或代码围栏。'); }
  ensure(object(value) && value.magpie === 'routing-group' && value.version === 1 && object(value.group),
    'INVALID_SHARE', '只接受格式版本 1 的 Magpie 路由分享文本；不会把地址、账号或供应商配置当成路由导入。');
  return value;
}

/** Explicit export stays transient in the current dialog; never reconstruct native text. */
export function routingShareResponse(data) {
  ensure(object(data) && typeof data.shared === 'string');
  const value = sharedEnvelope(data.shared);
  ensure(Object.keys(value).every((key) => ['magpie', 'version', 'group'].includes(key)),
    'UNSAFE_SHARE', '分享正文含额外字段，暂不显示或复制。');
  const tracker = { unknown: false };
  const group = fields({ ...value.group, members: value.group.members ?? [] }, { ...GROUP_FIELDS, auto: ['boolean', false], hidden: ['boolean', false], disabled: ['boolean', false], matched: ['strings', []] },
    ['id', 'name', 'members'], tracker, true);
  ensure(!tracker.unknown && validID(group.id) && group.members.every(ref)
    && group.rules.every((rule) => rule.folders.length === 0 && rule.exceptFolders.length === 0),
    'UNSAFE_SHARE', '原生分享响应含未映射字段或目录条件，暂不显示；不会自行重建或自动复制。');
  return data.shared;
}

export function routingImportResponse(data) {
  ensure(object(data) && object(data.imported));
  const item = data.imported;
  ensure(validID(item.id) && typeof item.name === 'string' && (item.missing === undefined || Array.isArray(item.missing) && item.missing.every((value) => typeof value === 'string'))
    && (item.instead === undefined || Array.isArray(item.instead) && item.instead.every((value) => typeof value === 'string'))
    && (item.rules === undefined || Number.isSafeInteger(item.rules) && item.rules >= 0));
  return { missingCount: item.missing?.length || 0, replacedCount: item.instead?.length || 0, removedRules: item.rules || 0 };
}
