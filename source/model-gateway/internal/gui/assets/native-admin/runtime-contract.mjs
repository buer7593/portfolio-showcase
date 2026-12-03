const text = (value) => typeof value === 'string' ? value : '';
const number = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const invalid = () => { throw Object.assign(new Error('原生只读响应结构不可用'), { code: 'INVALID_RESPONSE' }); };
const list = (data, field) => {
  if (!data || !Array.isArray(data[field]) || data[field].some((x) => !x || typeof x !== 'object' || Array.isArray(x))) invalid();
  return data[field];
};
const count = (value) => value === null ? '未知' : String(value);

function pluginLabel(spec) {
  // Display only: no credential-bearing repository URL or plugin options.
  const prefix = spec.startsWith('git+') ? 'git+' : '';
  try {
    const url = new URL(prefix ? spec.slice(4) : spec);
    url.username = ''; url.password = ''; url.search = ''; url.hash = '';
    return prefix + url.href;
  } catch { return spec; }
}

export function parseRuntimeData(page, data) {
  if (data?.readOnly !== true) invalid();
  switch (page) {
    case 'accounts': return parseAccountDirectory(data);
    case 'plugins': return { plugins: list(data, 'plugins').map((p) => {
      if (!text(p.spec)) invalid();
      return { spec: pluginLabel(p.spec), off: Boolean(p.off), optionsConfigured: Boolean(p.optionsConfigured), sourceRedacted: Boolean(p.sourceRedacted) };
    }) };
    case 'quotas': return parseQuotaDirectory(data);
    case 'usage': {
      if (!data.totals || ['calls', 'errors', 'input', 'output', 'cost', 'unpriced'].some((k) => number(data.totals[k]) === null)) invalid();
      return { period: text(data.period), totals: Object.fromEntries(['calls', 'errors', 'input', 'output', 'cost', 'unpriced'].map((k) => [k, data.totals[k]])),
        models: list(data, 'models').map((m) => ({ name: text(m.name) || text(m.model), provider: text(m.sub) || text(m.provider), calls: number(m.calls), input: number(m.input), output: number(m.output), cost: number(m.cost) })) };
    }
    default: invalid();
  }
}

export function runtimeTable(page, data) {
  switch (page) {
    case 'accounts': return { headings: ['账号', '供应商', '套餐', '供应商状态'], rows: data.accounts.map((a) => [a.alias ? `${a.alias} (${a.user})` : a.user || a.id, a.providerName || a.provider, a.plan || '未提供', a.providerOff ? '已停用' : '已启用']), note: '原生账号目录；管理操作按服务器声明能力单独确认，不自动读取或迁移本机登录。', empty: '原生服务当前没有列出账号，不会自动读取或迁移本机登录。' };
    case 'plugins': return { headings: ['原生插件标识', '配置开关', '选项'], rows: data.plugins.map((p) => [p.spec, p.off ? '关闭' : '开启（不等于已加载）', p.optionsConfigured ? '已配置，正文不展示' : '未配置']), note: '列表来自原生安装配置；公共 npm/GitHub 条目可受限编辑启停和完整选项，私有来源只读，不启动、不查更新、不下载或安装。', empty: '原生插件安装配置为空。' };
    case 'quotas': return { headings: ['供应商 / 账号', '窗口', '已用', '剩余', '原生读取时间'], rows: data.quotas.flatMap((q) => q.windows.length ? q.windows.map((w) => [q.name || q.provider, `${q.user ? q.user+' / ' : ''}${w.name}`, q.error ? '读取异常' : w.unlimited ? '不限量' : `${count(w.used)}${w.used === null ? '' : '%'}`, w.unlimited ? '不限量' : `${count(w.remaining)}${w.remaining === null ? '' : '%'}`, q.readAt || '未提供']) : [[q.name || q.provider, q.user || q.plan || '余额', q.error ? '读取异常' : q.balance || '暂无原生读数', '未提供', q.readAt || '未提供']]), note: '原生最后一次读取的结果，不代表刚刚实时查询。打开本页不会请求外部额度，单账号主动查询须具备服务器声明资格并另行确认。', empty: '尚无原生额度读数；这不代表余额或剩余额度为 0。' };
    case 'usage': return { headings: ['模型', '供应商', '请求', '输入 / 输出 Token', '费用 USD'], rows: data.models.map((m) => [m.name, m.provider, count(m.calls), `${count(m.input)} / ${count(m.output)}`, count(m.cost)]), note: `原生日志 ${data.period}：${data.totals.calls} 次请求，${data.totals.errors} 次错误；${data.totals.unpriced} 次缺少价格，已计价费用 ${data.totals.cost} USD。未读取会话正文。`, empty: '所选原生统计周期内没有模型调用记录，不生成示例趋势。' };
    default: invalid();
  }
}
import { parseAccountDirectory } from './account-contract.mjs';
import { parseQuotaDirectory } from './quota-contract.mjs';

