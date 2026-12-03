import { renderFinalSettings } from './final-settings.mjs';
import { createProviderSettingsDialog } from './provider-settings-dialog.mjs';
import { quotaResponse } from './quota-contract.mjs';
import { GATEWAY_APIS, GATEWAY_LANGS, gatewayExample } from './gateway-examples.mjs';
import { callerTableRows } from './caller-contract.mjs';
// Presentation only. Writes remain in the existing versioned store/contracts.
export const DESKTOP_NAV = Object.freeze([
  ['overview', '总览'],
  ['agents', 'Agent'], ['sessions', '会话'], ['library', '资源库'],
  ['providers', '供应商'], ['accounts', '账号与授权'], ['models', '模型'], ['routing', '路由'], ['callers', 'API 密钥'],
  ['servers', '服务器'], ['usage', '用量'], ['quotas', '额度'], ['plugins', '插件'],
]);
export const SETTINGS_TABS = Object.freeze([
  ['general', '常规'], ['allowances', '额度'], ['network', '网络与共享'],
  ['models', '模型'], ['privacy', '隐私'], ['observability', '可观测性'],
  ['sync', '同步与备份'], ['about', '关于'],
]);
export const navPage = page => page;
const providerName = id => ({
  codex: 'ChatGPT', claude: 'Claude', copilot: 'GitHub Copilot', deepseek: 'DeepSeek',
  openai: 'OpenAI', gemini: 'Google Gemini', 'plugin:workbuddy': 'WorkBuddy',
  'plugin:workbuddy-ai': 'WorkBuddy AI',
})[id] || id;
const initials = name => [...String(name || '?')].slice(0, 2).join('');
const number = value => value === null || value === undefined ? '未提供' : Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
const quotaLabel = value => ({
  Credits: '积分', 'Extra credits': '额外积分', 'Total credits': '积分合计',
  'Free model tokens': '免费模型令牌', Week: '7 天',
})[value] || (/^\d+ hours?$/.test(value) ? value.replace('hours', '小时').replace('hour', '小时')
  : /^\d+ days?$/.test(value) ? value.replace('days', '天').replace('day', '天') : value);
const quotaUnit = value => value === 'credits' ? '积分' : value;

export function desktopPresentation({ doc, win, root, h, button, store, client, legacy, accountPolicyForms, routeRows, pluginRows, themeControl }) {
  let selected = null, query = '', settingsTab = 'general';
  let callerQuery = '', callerScope = 'all', callerStatus = 'all';
  const quotaRefreshing = new Map();
  const providerDialog = createProviderSettingsDialog({ doc, win, root, h, store, client, onClose: () => { selected = null; } });
  let theme = 'dark';
  let size = 'standard', quotaLeft = true;
  let gatewayFlavor = 'openai', gatewayLang = 'curl', gatewayOS = 'windows', gatewayModel = '';
  // Only non-sensitive display preferences. Never persist configuration/drafts.
  try {
    const storedTheme = win.localStorage.getItem('magpie.web.theme');
    if (storedTheme === 'light' || storedTheme === 'dark') theme = storedTheme;
    size = win.localStorage.getItem('magpie.web.textSize') || 'standard';
    const storedQuotaLeft = win.localStorage.getItem('magpie.web.quotaLeft');
    if (storedQuotaLeft === '0' || storedQuotaLeft === '1') quotaLeft = storedQuotaLeft === '1';
    gatewayFlavor = win.localStorage.getItem('magpie.web.gatewayFlavor') || gatewayFlavor;
    gatewayLang = win.localStorage.getItem('magpie.web.gatewayLang') || gatewayLang;
    gatewayOS = win.localStorage.getItem('magpie.web.gatewayOS') || gatewayOS;
    gatewayModel = win.localStorage.getItem('magpie.web.gatewayModel') || gatewayModel;
  } catch { /* Display preferences remain usable in a private browser. */ }
  const applyDisplay = () => {
    doc.documentElement.dataset.theme = theme;
    doc.documentElement.dataset.textSize = size;
    if (typeof doc.querySelector === 'function') {
      doc.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
      doc.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f3f5f8' : '#0b1220');
    }
    if (themeControl) {
      const nextTheme = theme === 'dark' ? 'light' : 'dark';
      themeControl.dataset.value = nextTheme;
      themeControl.textContent = nextTheme === 'light' ? '浅色' : '深色';
      themeControl.setAttribute('aria-label', `切换到${nextTheme === 'light' ? '明色' : '暗色'}主题`);
      themeControl.title = `切换到${nextTheme === 'light' ? '明色' : '暗色'}主题`;
    }
  };
  applyDisplay();
  const info = text => h('p', { className: 'desktop-note', text });
  const icon = name => {
    const bare = String(name || '').replace(/^plugin:/, '');
    return h('img', { className: 'provider-icon', 'aria-hidden': 'true', alt: '', src: './icons/' + ({
      codex: 'codex', openai: 'openai', claude: 'claude', deepseek: 'deepseek',
      workbuddy: 'workbuddy', 'workbuddy-ai': 'workbuddy', gemini: 'gemini', copilot: 'copilot',
    }[bare] || 'magihub') + '.svg' });
  };
  const panel = (...children) => h('section', { className: 'panel native-list' }, ...children);
  const label = (title, sub = '') => h('div', { className: 'native-label' }, h('strong', { text: title }), sub ? h('span', { className: 'cell-secondary', text: sub }) : null);
  const row = (title, sub, ...controls) => h('div', { className: 'native-row' }, label(title, sub), h('div', { className: 'native-controls' }, ...controls));
  const go = (title, page) => button(title, 'navigate', 'quiet', { 'data-page': page });
  const open = (title, kind, id, extra = {}) => button(title, 'open', 'quiet', {
    'data-kind': kind, 'data-id': id, disabled: store.getState().draftLoad.status === 'loading', ...extra,
  });
  const resetFloatingMenu = details => {
    const items = details.querySelector(':scope > .native-menu-items');
    if (!items) return;
    for (const name of ['position', 'left', 'top', 'right', 'max-width', 'max-height', 'overflow', 'visibility']) {
      items.style.removeProperty(name);
    }
    delete items.dataset.floatingMenuReady;
  };
  const positionFloatingMenu = details => {
    if (!details.open) return;
    const summary = details.querySelector(':scope > summary');
    const items = details.querySelector(':scope > .native-menu-items');
    if (!summary || !items) return;
    const margin = 12, gap = 6;
    const viewportWidth = win.innerWidth || doc.documentElement.clientWidth || 0;
    const viewportHeight = win.innerHeight || doc.documentElement.clientHeight || 0;
    items.style.position = 'fixed';
    items.style.right = 'auto';
    items.style.maxWidth = `${Math.max(160, viewportWidth - margin * 2)}px`;
    items.style.maxHeight = `${Math.max(120, viewportHeight - margin * 2)}px`;
    items.style.overflow = 'auto';
    items.style.visibility = 'hidden';
    items.style.left = '0px';
    items.style.top = '0px';
    const trigger = summary.getBoundingClientRect();
    const box = items.getBoundingClientRect();
    const left = Math.max(margin, Math.min(trigger.right - box.width, viewportWidth - box.width - margin));
    const below = trigger.bottom + gap;
    const above = trigger.top - box.height - gap;
    const top = below + box.height <= viewportHeight - margin ? below : Math.max(margin, above);
    items.style.left = `${Math.round(left)}px`;
    items.style.top = `${Math.round(top)}px`;
    items.style.visibility = '';
    items.dataset.floatingMenuReady = 'true';
  };
  const closeNativeMenus = (except = null, restoreFocus = false) => {
    const opened = [...root.querySelectorAll('details.native-menu[open]')];
    const active = opened.find(item => item.contains(doc.activeElement)) || opened[opened.length - 1];
    for (const item of opened) {
      if (item !== except) item.open = false;
    }
    if (restoreFocus) active?.querySelector(':scope > summary')?.focus();
  };
  const bindNativeMenu = details => {
    details.addEventListener('toggle', () => {
      if (!details.open) {
        resetFloatingMenu(details);
        return;
      }
      closeNativeMenus(details);
      positionFloatingMenu(details);
      if (typeof win.requestAnimationFrame === 'function') {
        win.requestAnimationFrame(() => positionFloatingMenu(details));
      }
    });
  };
  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('pointerdown', event => {
      if (!event.target?.closest?.('details.native-menu')) closeNativeMenus();
    }, { capture: true });
    doc.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !root.querySelector('details.native-menu[open]')) return;
      event.preventDefault();
      event.stopPropagation();
      closeNativeMenus(null, true);
    }, { capture: true });
  }
  const repositionMenus = () => {
    for (const details of root.querySelectorAll('details.native-menu[open]')) positionFloatingMenu(details);
  };
  if (typeof win.addEventListener === 'function') {
    win.addEventListener('resize', repositionMenus);
    win.addEventListener('scroll', repositionMenus, true);
  }
  const menu = (title, ...children) => {
    const details = h('details', { className: 'native-menu' },
      h('summary', { text: title }), h('div', { className: 'native-menu-items' }, ...children));
    bindNativeMenu(details);
    return details;
  };
  const accountText = value => value;
  const stableQuota = (quota, account) => quota.provider === account.provider && quota.account === account.id;
  const quotaReadingText = quota => quota?.error ? '额度读取失败；保留上次有效读数' : '暂无读数';
  const tabs = (items, active, action = 'navigate', field = 'page') => h('nav', { className: 'desktop-tabs', 'aria-label': '页面分类' },
    items.map(([id, title]) => button(title, action, id === active ? 'selected' : 'quiet', {
      [`data-${field}`]: id, 'aria-pressed': String(id === active),
    })));
  const quotaPercent = value => typeof value === 'number'
    ? (Number.isInteger(value) ? String(value) : value.toFixed(1)) + '%' : '未知';
  const quotaCount = w => {
    if (w.limit > 0) {
      const value = quotaLeft ? Math.max(0, w.limit - (w.amount || 0)) : Math.max(0, w.amount || 0);
      return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)
        + ' / ' + new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(w.limit)
        + (w.unit ? ' ' + quotaUnit(w.unit) : '');
    }
    if (typeof w.balance === 'number') {
      return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(w.balance)
        + (w.unit ? ' ' + quotaUnit(w.unit) : '') + ' 可用';
    }
    return w.display || '';
  };
  const quotaWindowText = w => {
    if (w.unlimited) return '不限量';
    if (w.text || w.used === null || typeof w.balance === 'number') return quotaCount(w) || '暂无读数';
    const share = quotaLeft ? w.remaining : w.used;
    const percent = (quotaLeft ? '剩余 ' : '已用 ') + quotaPercent(share);
    const count = quotaCount(w);
    return count ? count + ' · ' + percent : percent;
  };
  const when = value => {
    const d = new Date(value);
    return Number.isFinite(d.getTime())
      ? d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '';
  };
  const quotaPace = w => {
    if (!w.startsAt || !w.resetsAt || typeof w.used !== 'number') return null;
    const start = Date.parse(w.startsAt), reset = Date.parse(w.resetsAt), now = Date.now();
    if (!(reset > start) || now < start || now >= reset) return null;
    const delta = Math.round(w.used - 100 * (now - start) / (reset - start));
    return { value: quotaLeft ? -delta : delta, over: delta > 0 };
  };
  function quotaWindows(quota, compact = false) {
    if (!quota) return info('暂无读数');
    if (quota.error && !quota.windows?.length) return info(quotaReadingText(quota));
    const rows = (quota.windows || []).map(w => {
      const share = w.unlimited ? 0 : quotaLeft ? w.remaining : w.used;
      const fill = typeof share === 'number' ? Math.max(0, Math.min(100, share)) : 0;
      const pace = quotaPace(w);
      const reset = w.resetsAt ? '重置于 ' + when(w.resetsAt) : '';
      const runout = w.runsOutAt
        ? ' · ' + (w.runsOut ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(w.runsOut) + (w.unit ? ' ' + quotaUnit(w.unit) : '') + ' ' : '')
          + '将于 ' + when(w.runsOutAt) + ' 过期'
        : '';
      return h('div', { className: `quota-meter${compact ? ' compact' : ''}` },
        h('div', { className: 'quota-meter-copy' },
          h('span', { className: 'quota-meter-name', text: quotaLabel(w.pool ? w.pool + ' · ' + w.name : w.name) }),
          h('strong', { className: 'quota-meter-value', text: quotaWindowText(w) })),
        h('div', { className: 'quota-meter-track' },
          h('progress', { className: 'quota-meter-progress', max: '100', value: String(fill),
            'aria-label': `${quotaLabel(w.name)}${quotaLeft ? '剩余' : '已用'}` })),
        h('div', { className: 'quota-meter-reset' },
          reset ? h('span', { text: reset }) : null,
          pace ? h('span', { className: 'quota-pace' + (pace.over ? ' over' : ''),
            text: '配速 ' + (pace.value > 0 ? '+' : pace.value < 0 ? '−' : '±') + Math.abs(pace.value) + '%' }) : null,
          runout ? h('span', { className: 'quota-runs-out', text: runout }) : null,
          !pace && (w.startsAt || w.resetsAt) ? h('span', { className: 'quota-whole', text: '整窗：数据不足' }) : null));
    });
    return h('div', {}, h('div', { className: 'quota-windows' },
      rows.length ? rows : info(quotaReadingText(quota))));
  }
  function quotaCurve(quota) {
    const current = new Map((quota.windows || [])
      .filter(window => typeof window.remaining === 'number')
      .map(window => [window.name, window.remaining]));
    const seen = new Set();
    const lines = (quota.history || []).map(line => {
      seen.add(line.name);
      const points = Array.isArray(line.points) ? [...line.points] : [];
      if (quota.readAt && typeof current.get(line.name) === 'number') {
        const at = quota.readAt;
        return { ...line, points: points.filter(point => point.at !== at)
          .concat([{ at, left: current.get(line.name) }]) };
      }
      return { ...line, points };
    }).filter(line => line.points.length);
    if (quota.readAt) {
      for (const [name, left] of current) {
        if (!seen.has(name)) lines.push({ name, points: [{ at: quota.readAt, left }] });
      }
    }
    const head = h('div', { className: 'quota-curve-head' },
      h('span', { text: '剩余额度走势' }),
      h('span', { className: 'quota-curve-range', text: '本周期' }));
    if (!lines.length) return h('div', { className: 'quota-curve' }, head,
      h('div', { className: 'quota-trend-empty', text: '暂无足够历史记录；刷新后会保留新的读数。' }));
    const colors = ['#9a92ff', '#43c7e8', '#5dd6a2', '#efbd61', '#f08aa8'];
    const first = Math.min(...lines.flatMap(line => line.points.map(point => Date.parse(point.at))));
    const last = Math.max(Date.now(), ...lines.flatMap(line => line.points.map(point => Date.parse(point.at))));
    const span = Math.max(1, last - first);
    const paths = lines.map((line, index) => {
      const points = line.points.slice(-600).map(point =>
        (8 + (Date.parse(point.at) - first) / span * 584).toFixed(2) + ',' +
        (58 - Math.max(0, Math.min(100, point.left)) * .50).toFixed(2));
      const color = colors[index % colors.length];
      return points.length > 1
        ? `<polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="1.5"/>`
        : `<circle cx="${points[0]?.split(',')[0] || 8}" cy="${points[0]?.split(',')[1] || 58}" r="2" fill="${color}"/>`;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 64">`
      + `<path d="M8 8H592M8 33H592M8 58H592" stroke="#2b3b50" fill="none"/>`
      + paths + `<path d="M592 8V58" stroke="#42546d" stroke-dasharray="2 3" fill="none"/></svg>`;
    const axis = h('div', { className: 'quota-curve-axis' },
      h('span', { text: when(first) || '起始' }), h('span', { text: when(last) || '现在' }));
    const legend = h('div', { className: 'quota-legend' }, lines.map((line, index) => {
      const latest = line.points.at(-1)?.left;
      return h('span', { className: 'quota-legend-key' },
        h('i', { className: 'quota-legend-swatch quota-color-' + (index % colors.length) }),
        h('span', { text: quotaLabel(line.name) }), h('b', { text: quotaPercent(latest) }));
    }));
    return h('div', { className: 'quota-curve' }, head,
      h('img', { className: 'quota-curve-plot', src: 'data:image/svg+xml,' + encodeURIComponent(svg),
        alt: '剩余额度历史走势' }), axis, legend);
  }
  function quotaRefreshButton(state, quota) {
    if (!quota?.account || !quota.refreshable
      || !state.capabilities.data?.shared.includes('quota-refresh-' + quota.provider)) return null;
    const operation = quotaRefreshing.get(quota.provider + '/' + quota.account), loading = operation?.status === 'loading';
    return button(loading ? '刷新中…' : '刷新额度', 'quota-card-refresh', 'quiet quota-refresh', {
      'data-id': quota.account, 'data-provider': quota.provider,
      'aria-label': '刷新额度 ' + (quota.alias || quota.user || quota.account),
      disabled: loading,
    });
  }
  async function refreshQuotaCard(state, account, provider) {
    const key = provider + '/' + account, before = (state.view.data?.quotaDirectory?.quotas || [])
      .find(q => q.provider === provider && q.account === account);
    if (!before?.refreshable || quotaRefreshing.get(key)?.status === 'loading'
      || !state.capabilities.data?.shared.includes('quota-refresh-' + provider)) return false;
    const operation = { beforeReadAt: before.readAt || '', status: 'loading' };
    quotaRefreshing.set(key, operation);
    try {
      const response = await client.mutate('/api/shared/quotas/refresh', { account },
        { revision: state.view.revision });
      const fresh = quotaResponse(response.data, { account, beforeReadAt: operation.beforeReadAt });
      store.commitQuotaCard(fresh);
      quotaRefreshing.set(key, { ...operation, fresh, status: 'done' });
    } catch (error) {
      quotaRefreshing.set(key, { ...operation, status: 'error',
        error: error?.status === 412 ? '编辑版本已变化，请重新读取后再刷新。'
          : error?.status === 409 ? '该账号正在刷新或已发生变化。' : '额度读取失败；上次有效读数未被覆盖。' });
    }
    // A passive reread makes the persisted snapshot authoritative after either
    // outcome. It does not ask the vendor again.
    await store.refresh({ preserveQuota: true });
    return quotaRefreshing.get(key)?.status === 'done';
  }
  function quotaCards(state, quotas, options = {}) {
    const groups = new Map();
    for (const q of quotas) {
      const provider = q.provider;
      if (!groups.has(provider)) groups.set(provider, []);
      groups.get(provider).push(q);
    }
    const grid = h('div', { className: 'desktop-quota-grid' });
    for (const [provider, accounts] of groups) {
      const card = h('section', { className: 'quota-provider-card', 'data-provider': provider },
        h('header', { className: 'quota-provider-head' },
          icon(provider),
          h('div', { className: 'quota-provider-title' },
            h('strong', { text: accounts[0].name || providerName(provider) }),
            accounts.length > 1 ? h('span', { text: `${accounts.length} 个账号` }) : null)));
      for (const q of accounts) {
        const controls = quotaRefreshButton(state, q);
        const operation = quotaRefreshing.get(q.provider + '/' + q.account);
        const account = h('div', { className: 'quota-account-block', 'data-account': q.account || '' },
          h('div', { className: 'quota-account-head' },
            h('div', { className: 'quota-account-meta' },
              h('span', { className: 'quota-account-user', text: accountText(q.alias || q.user || q.account || q.name || q.provider) }),
              q.alias && q.user ? h('span', { className: 'quota-account-of', text: q.user }) : null),
            h('span', { className: 'quota-plan', text: q.plan || '套餐未提供' }),
            controls),
          quotaWindows(q));
        if (q.error) account.append(h('p', { className: 'quota-status error', text: quotaReadingText(q) }));
        if (operation?.status === 'error') account.append(h('p', { className: 'quota-status error', text: operation.error }));
        else if (operation?.status === 'done') account.append(h('p', { className: 'quota-status ok',
          text: '额度已刷新，读取时间 ' + when(q.readAt || operation.fresh?.readAt) + '。' }));
        else if (operation?.status === 'loading') account.append(h('p', { className: 'quota-status loading', text: '正在向供应商刷新此账号额度…' }));
        if (q.balance) account.append(h('div', { className: 'quota-balance' },
          h('span', { text: '余额' }), h('strong', { text: q.balance })));
        if (q.until) account.append(h('div', { className: 'quota-plan-period',
          text: '套餐有效期至 ' + when(q.until) + (q.renew === 'auto' ? ' · 自动续费' : '') }));
        if (q.resets?.count) account.append(h('div', { className: 'quota-reset-cards',
          text: `${q.resets.count} 张重置卡${q.resets.until ? ' · ' + when(q.resets.until) + ' 到期' : ''}` }));
        account.append(quotaCurve(q),
          h('div', { className: 'quota-read-at', text: q.readAt ? '更新于 ' + when(q.readAt) : '尚无读取时间' }));
        card.append(account);
      }
      grid.append(card);
    }
    if (!groups.size) grid.append(h('section', { className: 'quota-provider-card quota-empty-card' },
      h('strong', { text: '暂无读数' }), h('span', { text: '未知不等于 0；可查询账号会在取得有效额度后显示在这里。' })));
    const toggle = h('div', { className: 'quota-view-toggle', role: 'group', 'aria-label': '额度显示方式' },
      button('已用', 'quota-mode-used', quotaLeft ? 'quiet' : 'selected', { 'aria-pressed': String(!quotaLeft) }),
      button('剩余', 'quota-mode-left', quotaLeft ? 'selected' : 'quiet', { 'aria-pressed': String(quotaLeft) }));
    return h('section', { className: 'quota-overview', 'aria-label': '账号额度概览' },
      h('div', { className: 'quota-overview-head' },
        h('div', { className: 'quota-overview-title' }, h('span', { text: '额度' }),
          h('span', { className: 'quota-overview-note', text: '按账号独立读取' })),
        h('div', { className: 'quota-overview-actions' },
          h('span', { className: 'quota-range-label', text: '走势：本周期' }), toggle,
          options.all ? null : go('查看全部 ›', 'quotas'))),
      grid);
  }

  function providerDetail(state, provider) {
    const accounts = state.view.data.accountDirectory?.accounts?.filter(a => a.provider === provider.id) || [];
    const quotas = state.view.data.quotaDirectory?.quotas || [];
    return h('div', {},
      button('‹ 返回供应商', 'provider-back', 'quiet'),
      panel(row(provider.name, `${provider.models.length} 个模型 · ${provider.off ? '已停用' : '已启用'}`,
        open(provider.off ? '启用' : '停用', 'provider-toggle', provider.id),
        provider.configuration ? open('编辑配置', 'provider-configure', provider.id) : null)),
      accounts.length ? panel(h('div', { className: 'panel-bar' }, h('h2', { text: '账号' }), go('管理账号与授权', 'accounts')),
        accounts.map(a => h('div', { className: 'native-row account-row' }, icon(a.provider),
          label(accountText(a.alias || a.user || a.id), `${a.plan || '套餐未提供'} · ${a.on && !a.paused ? '已启用' : a.manageable ? '已停用' : '只读'}`),
          quotaWindows(quotas.find(q => stableQuota(q, a))),
          go('账号设置 ›', 'accounts')))) : panel(row('账号与授权', '按服务器当前开放的授权方式管理', go('查看账号', 'accounts'))),
      panel(
        row('名称', provider.name, open('编辑', 'provider-edit', provider.id)),
        row('调度与并发', '沿用服务器配置；仅保存明确修改的字段', provider.configuration ? open('设置', 'provider-configure', provider.id) : info('服务器未提供此编辑能力')),
        row('API 密钥与接口', '旧密钥正文不回显', store.getState().capabilities.data?.shared.includes('provider-sensitive-edit')
          ? open('更换配置', 'provider-sensitive', provider.id) : info('服务器未开放此编辑能力')),
        row('模型', `${provider.models.length} 个模型`, go('管理模型 ›', 'models')),
        row('额度', '展示最近一次读取结果', go('查看额度 ›', 'quotas'))),
      menu('更多操作', open('查看配置详情', 'provider-details', provider.id),
        open('移除此供应商', 'provider-delete', provider.id, { className: 'button danger' })));
  }
  function providers(state) {
    const data = state.view.data;
    const search = h('input', { type: 'search', className: 'provider-search', placeholder: '查找供应商…', 'aria-label': '查找供应商' });
    search.value = query;
    const list = panel();
    const draw = () => {
      list.replaceChildren(...data.providers.filter(p => `${p.name} ${p.id}`.toLowerCase().includes(query.toLowerCase())).map(p =>
        h('button', { type: 'button', className: 'provider-list-row', 'data-action': 'provider-detail', 'data-id': p.id },
          icon(p.id), label(p.name, `${p.models.length} 个模型${data.accountDirectory?.accounts?.some(a => a.provider === p.id) ? ' · 订阅账号' : ''}`),
          h('span', { className: `native-status ${p.off ? 'off' : 'on'}`, text: p.off ? '已停用' : '已启用' }),
          h('span', { className: 'chevron', 'aria-hidden': 'true', text: '›' }))));
      if (!list.children.length) list.append(info(query ? '没有匹配的供应商' : '尚未添加供应商'));
    };
    search.addEventListener('input', () => { query = search.value; draw(); });
    draw();
    return h('div', {}, h('div', { className: 'directory-toolbar' }, search), list);
  }
  function accounts(state) {
    const { accounts, signins } = state.view.data;
    const canManage = a => a.manageable && state.capabilities.data.shared.includes(a.provider === 'codex' ? 'account-manage-codex' : 'account-manage-saved-other');
    return h('div', {}, panel(accounts.length ? accounts.map(a => row(accountText(a.alias || a.user || a.id),
      `${a.providerName || providerName(a.provider)} · ${a.plan || '套餐未提供'} · ${a.on && !a.paused ? '已启用' : a.manageable ? '已停用' : '只读'}`,
      canManage(a) ? open(a.on && !a.paused ? '停用' : '启用', a.on && !a.paused ? 'account-off' : 'account-on', a.id) : null,
      a.provider === 'codex' && state.capabilities.data.shared.includes('account-policy-codex')
        ? menu('账号策略', Object.entries(accountPolicyForms).map(([field, form]) => open(form.title, 'account-policy-' + field, a.id))) : null,
      menu('更多', canManage(a) ? open('调整顺序', 'account-arrange', a.provider) : null,
        signins?.renewableAccounts?.includes(a.id) ? open('续授权', 'signin-renew', a.id) : null,
        canManage(a) ? open('移除账号', 'account-forget', a.id) : info('该账号只读')))) : info('服务器尚未列出账号')),
      // Retain the native authorization state machine and its callback workflow.
      h('details', { className: 'authorization-details', open: Boolean(signins?.signins?.length) },
        h('summary', { text: '授权进度与操作记录' }), legacy.accounts(state)));
  }
  function quotas(state) {
    return quotaCards(state, state.view.data.quotas || [], { all: true });
  }
  function callers(state) {
    const data = state.view.data || {};
    const groups = Array.isArray(data.accountGroups) ? data.accountGroups : [];
    const keys = Array.isArray(data.keys) ? data.keys : [];
    const providers = Array.isArray(data.providers) ? data.providers : [];
    const runtime = data.gateway || { running: false, mine: false, version: '', models: 0, calls: [], groups: [] };
    const publicOrigin = win.location.origin;
    const publicBase = publicOrigin + '/v1';
    const tiers = { default: '标准', priority: 'Fast', ultrafast: 'Ultrafast' };
    const periods = { day: '每日', week: '每周', month: '每月', days: '每 N 天', hours: '每 N 小时', total: '累计' };
    const compact = value => typeof value === 'number' && Number.isFinite(value)
      ? Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(value) : '未知';
    const usd = value => typeof value === 'number' && Number.isFinite(value) ? '$' + value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') : '未知';
    const when = value => {
      const date = new Date(value);
      return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', {
        month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
      }) : '';
    };
    const limitPeriod = limit => `${periods[limit.period] || limit.period || '周期'}`
      + (limit.period === 'days' ? ` ${limit.days} 天` : limit.period === 'hours' ? ` ${limit.hours} 小时` : '');
    const modelSummary = key => {
      const models = key.models || [], accounts = key.accounts || [];
      if (!models.length && !accounts.length) return '全部模型';
      if (models.length === 1 && !accounts.length) return models[0];
      if (models.length) return `${models.length} 个模型`;
      return accounts.length === 1 ? accounts[0] : `${accounts.length} 个账号`;
    };
    const limitLine = (key, index) => {
      const limit = (key.limits || [])[index];
      const used = (key.usedAll || [])[index];
      if (!limit) return null;
      const parts = [limitPeriod(limit)];
      if (limit.models?.length) parts.push(`${limit.models.length} 个模型`);
      if (limit.tokens) parts.push(`${compact(used?.tokens || 0)} / ${compact(limit.tokens)} Token`);
      if (limit.cost) parts.push(`${usd(used?.cost || 0)} / ${usd(limit.cost)}`);
      if (used?.spent) parts.push('已达限额，拒绝请求');
      else if (limit.period === 'total') parts.push('累计窗口，重置后重新计数');
      else if (used?.reset) parts.push(`${when(used.reset)} 重置`);
      else parts.push('本周期暂无用量');
      return h('div', {
        className: 'gateway-key-limit' + (used?.spent ? ' spent' : ''),
        title: limit.models?.length ? '计入模型：' + limit.models.join('、') : '统计此密钥的全部调用',
        text: parts.join(' · '),
      });
    };
    const expiry = value => {
      if (!value) return '永久有效';
      const date = new Date(value);
      return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', {
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      }) : '未提供';
    };
    const usageSummary = key => {
      const first = (key.limits || [])[0], used = (key.usedAll || [])[0];
      if (!first) return { text: '未设限额', sub: '按实际调用计费' };
      const pieces = [];
      if (first.tokens) pieces.push(`${compact(used?.tokens || 0)} / ${compact(first.tokens)} Token`);
      if (first.cost) pieces.push(`${usd(used?.cost || 0)} / ${usd(first.cost)}`);
      return {
        text: pieces.join(' · ') || '未设读数',
        sub: `${(key.limits || []).length} 个限额窗口${used?.spent ? ' · 已耗尽' : ''}`,
      };
    };
    const keyRows = keys.map((k, position) => {
      const limits = k.limits || [];
      const settings = [
        k.readOnly ? '只读' : null,
        k.maxConcurrency ? `${k.maxConcurrency} 并发` : null,
        k.serviceTier ? tiers[k.serviceTier] || k.serviceTier : null,
        Object.keys(k.aliases || {}).length ? `${Object.keys(k.aliases).length} 个模型名称` : null,
        Array.isArray(k.mcp) && k.mcp.length ? (k.mcp.length === 1 && k.mcp[0] === '-' ? '禁用 MCP' : `${k.mcp.length} 项 MCP`) : null,
      ].filter(Boolean);
      const limitControls = limits.map((limit, index) => open(
        `窗口 ${index + 1} · ${limitPeriod(limit)}${limit.models?.length ? ` · ${limit.models.length} 个模型` : ''}`,
        'caller-limit', k.id, { 'data-index': String(index) },
      ));
      if (limits.length < 5) limitControls.push(open('新增限额窗口', 'caller-limit', k.id, { 'data-index': String(limits.length) }));
      if (limits.length) limitControls.push(open('重置首个窗口用量', 'caller-limit-reset', k.id, { 'data-index': '0' }));
      const under = limits.map((_, index) => limitLine(k, index)).filter(Boolean);
      const limitNote = under.length
        ? h('div', { className: 'api-key-limit-detail' }, ...under)
        : h('span', { className: 'api-key-sub', text: '未设置限额窗口' });
      const usage = usageSummary(k);
      return h('tr', { className: 'api-key-row' + (k.off ? ' off' : '') },
        h('td', {}, h('span', { className: 'api-key-name', text: k.name || '未命名密钥' }),
          h('span', { className: 'api-key-id', text: k.id })),
        h('td', {}, h('code', { className: 'api-key-secret', text: k.masked || '•••••••• 未提供掩码',
          title: '密钥正文不会出现在列表中' })),
        h('td', {}, h('span', { className: 'api-key-scope', text: modelSummary(k) }),
          !k.models?.length && !k.accounts?.length ? h('span', { className: 'api-key-chip', text: '全部范围' }) : null,
          k.readOnly ? h('span', { className: 'api-key-chip', text: '只读' }) : null,
          k.accounts?.length ? h('span', { className: 'api-key-chip', text: `${k.accounts.length} 个账号` }) : null),
        h('td', { className: 'api-key-number', text: k.maxConcurrency ? String(k.maxConcurrency) : '不限' }),
        h('td', {}, h('span', { className: 'api-key-usage', text: usage.text }),
          h('span', { className: 'api-key-sub', text: usage.sub }),
          limitNote),
        h('td', { className: 'api-key-expiry', text: expiry(k.expires) }),
        h('td', {}, h('span', { className: 'api-key-status ' + (k.off ? 'off' : 'on') },
          h('span', { className: 'api-key-status-dot', 'aria-hidden': 'true' }),
          h('span', { text: k.off ? '已停用' : '启用' }))),
        h('td', { className: 'api-key-actions-cell' }, h('div', { className: 'api-key-actions' },
          open('取出', 'caller-copy', k.id),
          open('编辑', 'caller-scopes', k.id),
          open(k.off ? '恢复' : '停用', 'caller-toggle', k.id),
          menu('更多',
            k.readOnly ? open('恢复完整权限', 'caller-access', k.id) : open('设为只读', 'caller-access', k.id),
            open('模型与账号', 'caller-scopes', k.id),
            open('模型名称', 'caller-aliases', k.id),
            open('同时请求上限', 'caller-concurrency', k.id),
            open('服务层级', 'caller-tier', k.id),
            open('MCP 范围', 'caller-mcp', k.id),
            open('额度可见性', 'caller-quotas', k.id),
            open('重命名', 'caller-rename', k.id),
            open(k.off ? '启用' : '停用', 'caller-toggle', k.id),
            position > 0 ? open('上移', 'caller-move-up', k.id) : null,
            position < keys.length - 1 ? open('下移', 'caller-move-down', k.id) : null,
            open('轮换密钥', 'caller-rotate', k.id),
            open('删除', 'caller-delete', k.id)),
          menu('限额',
            h('div', { className: 'gateway-menu-note', text: limits.length ? `${limits.length}/5 个窗口，全部有剩余时请求才放行。` : '未设置限额窗口。' }),
            ...limitControls),
        )),
      );
    });
    const groupControls = groups.length ? groups.map(group => row(group.name,
      `${group.accounts.length} 个账号 · @${group.id}`,
      open('编辑', 'caller-group-edit', group.id),
      open('删除', 'caller-group-delete', group.id))) : [info('尚无账号分组')];
    const availableModels = [];
    const seenModels = new Set();
    for (const groupItem of runtime.groups || []) {
      const id = groupItem.id.startsWith('group/') ? groupItem.id : 'group/' + groupItem.id;
      if (!seenModels.has(id)) {
        seenModels.add(id);
        availableModels.push({ id, name: groupItem.name, provider: '路由组',
          detail: groupItem.providers?.length ? groupItem.providers.join('、') : `${groupItem.members?.length || 0} 个成员` });
      }
    }
    for (const provider of providers) {
      if (provider.off) continue;
      for (const model of provider.models || []) {
        if (model.on === false) continue;
        const id = provider.id + '/' + model.id;
        if (seenModels.has(id)) continue;
        seenModels.add(id);
        availableModels.push({ id, name: model.name || model.id, provider: provider.name || provider.id, detail: id });
      }
    }
    if (!availableModels.some(model => model.id === gatewayModel)) gatewayModel = availableModels[0]?.id || '';
    const selectedModel = gatewayModel || 'provider/model';
    const allowedFlavors = GATEWAY_APIS;
    if (!allowedFlavors.some(([id]) => id === gatewayFlavor)) gatewayFlavor = 'openai';
    let allowedLangs = GATEWAY_LANGS;
    if (gatewayFlavor === 'systemone') allowedLangs = GATEWAY_LANGS.filter(([id]) => id !== 'shell');
    if (!allowedLangs.some(([id]) => id === gatewayLang)) gatewayLang = 'curl';
    const snippet = gatewayExample({
      flavor: gatewayFlavor, lang: gatewayLang, os: gatewayOS,
      origin: publicOrigin, model: selectedModel,
    });
    const apiHint = {
      openai: 'Chat Completions，多数支持 OpenAI Base URL 的工具可使用。',
      responses: 'OpenAI Responses，Codex 使用此 API。',
      anthropic: 'Anthropic Messages，供兼容该 API 的工具使用。',
      gemini: 'Gemini GenerateContent API。',
      systemone: 'System One 判断接口；需要由原生目录提供的判断模型。',
    }[gatewayFlavor];
    const segments = (key, items, selected) => h('div', { className: 'gateway-segs', role: 'group', 'aria-label': key },
      items.map(([id, name]) => button(name, 'gateway-option', id === selected ? 'selected' : 'quiet', {
        'data-key': key, 'data-value': id, 'aria-pressed': String(id === selected),
      })));
    const copyButton = (label, copy, selector = '') => button('⧉', 'gateway-copy', 'quiet gateway-copy', {
      'aria-label': label, title: label, 'data-copy': copy || undefined,
      'data-copy-selector': selector || undefined,
    });
    const agents = new Set((runtime.calls || []).map(call => call.agent).filter(Boolean)).size;
    const statusCard = h('section', { className: 'gateway-status-card' + (runtime.running ? ' on' : ' off') },
      h('span', { className: 'gateway-status-dot', 'aria-hidden': 'true' }),
      h('div', { className: 'gateway-status-who' },
        h('div', { className: 'gateway-status-title' }, h('strong', { text: '网关' }),
          h('span', { text: runtime.running ? (runtime.mine ? '运行中' : '运行中 · 由另一进程提供') : '未运行' })),
        h('div', { className: 'gateway-status-sub', text: runtime.running
          ? `${runtime.running ? runtime.models : availableModels.length} 个模型 · ${(runtime.groups || []).length} 个路由组 · ${agents ? `${agents} 个调用客户端` : '尚无调用客户端'} · 五种 API，一个地址`
          : '当前网关未运行；页面仍可读取已保存配置，不会自动启动或重启服务。' })),
      h('div', { className: 'gateway-status-address' },
        h('code', { text: publicBase }), copyButton('复制网关地址', publicBase)));
    const connect = h('section', { className: 'gateway-section gateway-connect' },
      h('div', { className: 'gateway-heading' }, h('h2', { text: '接入' }),
        h('span', { className: 'gateway-note', text: '服务器公网入口 · 密钥使用上方各行“取出”取得' })),
      h('div', { className: 'gateway-fields' },
        h('div', { className: 'gateway-field' }, h('span', { className: 'gateway-label', text: 'API' }),
          h('div', {}, segments('flavor', allowedFlavors, gatewayFlavor), h('div', { className: 'gateway-hint', text: apiHint }))),
        h('div', { className: 'gateway-field' }, h('span', { className: 'gateway-label', text: 'Base URL' }),
          h('div', { className: 'gateway-value' }, h('code', { text: gatewayFlavor === 'anthropic' || gatewayFlavor === 'gemini' ? publicOrigin : publicBase }),
            copyButton('复制 Base URL', gatewayFlavor === 'anthropic' || gatewayFlavor === 'gemini' ? publicOrigin : publicBase))),
        h('div', { className: 'gateway-field' }, h('span', { className: 'gateway-label', text: '调用密钥' }),
          h('div', { className: 'gateway-value' }, h('code', { text: 'YOUR_CALLER_KEY' }),
            h('span', { className: 'gateway-hint', text: '示例只使用占位值；真实密钥必须从对应密钥行明确取出。' }))),
        h('div', { className: 'gateway-field' }, h('span', { className: 'gateway-label', text: '模型' }),
          h('div', { className: 'gateway-value' }, h('code', { text: selectedModel }), copyButton('复制模型 ID', selectedModel))),
        h('div', { className: 'gateway-field full' }, h('span', { className: 'gateway-label', text: '示例' }),
          h('div', { className: 'gateway-snippet-tabs' }, segments('lang', allowedLangs, gatewayLang),
            ['curl', 'shell'].includes(gatewayLang) ? segments('os', [['windows', 'Windows'], ['unix', 'macOS / Linux']], gatewayOS) : null),
          h('div', { className: 'gateway-snippet-wrap' },
            h('pre', { id: 'gateway-code', className: 'gateway-snippet', tabindex: '0', text: snippet }),
            copyButton('复制代码', '', '#gateway-code')))),
      h('p', { id: 'gateway-copy-feedback', className: 'gateway-copy-feedback', 'aria-live': 'polite' }));
    const modelList = h('div', { className: 'gateway-model-list' },
      availableModels.length ? availableModels.map(model => h('button', {
        type: 'button', className: 'gateway-model-row' + (model.id === gatewayModel ? ' selected' : ''),
        'data-action': 'gateway-model', 'data-model': model.id, 'aria-pressed': String(model.id === gatewayModel),
      },
      h('span', { className: 'gateway-model-icon', text: model.provider.startsWith('路由组') ? '↳' : model.provider.slice(0, 1).toUpperCase() }),
      h('span', { className: 'gateway-model-name' }, h('strong', { text: model.name }), h('span', { text: model.detail })),
      h('span', { className: 'gateway-model-provider', text: model.provider }))) : h('div', { className: 'client-empty',
        text: '当前原生目录没有可暴露的模型。' }));
    const calls = runtime.calls || [];
    const activity = h('div', { className: 'gateway-call-list' }, calls.length ? calls.slice(0, 20).map(call =>
      h('div', { className: 'gateway-call-row' + (call.status >= 400 ? ' bad' : ''), title: call.error || undefined },
        h('span', { className: 'gateway-call-time', text: call.time ? new Date(call.time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '未知时间' }),
        h('span', { className: 'gateway-call-agent', text: call.agent || '—' }),
        h('span', { className: 'gateway-call-model', text: call.model || '—' }),
        h('span', { className: 'gateway-call-route', text: call.from && call.to && call.from !== call.to ? `${call.from} → ${call.to}` : call.provider || '' }),
        h('span', { className: 'gateway-call-status', text: call.error ? `${call.status} ${call.error}` : `${call.status} · ${call.ms ? (call.ms / 1000).toFixed(1) + 's' : '—'}` })))
      : h('div', { className: 'client-empty', text: '尚无最近调用。通过上面的公网地址完成一次真实请求后，记录会在这里出现。' }));
    const searchInput = h('input', {
      type: 'search', id: 'api-key-search', placeholder: '搜索名称、掩码、模型或账号…',
      'aria-label': '搜索 API 密钥', autocomplete: 'off', spellcheck: 'false',
    });
    searchInput.value = callerQuery;
    const filterMenu = ({ id, label, value, options, apply }) => {
      const current = h('span', { className: 'api-key-filter-value' });
      const menu = h('details', { className: 'native-menu api-key-filter-menu', 'data-filter': id },
        h('summary', { 'aria-label': label },
          h('span', { className: 'api-key-filter-label', text: label }), current,
          h('span', { className: 'api-key-filter-chevron', 'aria-hidden': 'true', text: '⌄' })),
        h('div', { className: 'native-menu-items api-key-filter-items' }));
      const buttons = options.map(([optionValue, optionLabel]) => button(optionLabel, '', 'quiet', {
        'data-filter-value': optionValue, 'aria-pressed': String(optionValue === value),
      }));
      menu.children[menu.children.length - 1].append(...buttons);
      const sync = () => {
        const selected = options.find(([optionValue]) => optionValue === value) || options[0];
        current.textContent = selected[1];
        for (const item of buttons) item.setAttribute('aria-pressed', String(item.dataset.filterValue === value));
      };
      menu.addEventListener('click', event => {
        const choice = event.target?.closest?.('[data-filter-value]');
        if (!choice) return;
        event.preventDefault();
        value = choice.dataset.filterValue;
        sync();
        menu.open = false;
        apply(value);
      });
      sync();
      bindNativeMenu(menu);
      return menu;
    };
    const scopeMenu = filterMenu({
      id: 'scope', label: '范围', value: callerScope,
      options: [['all', '全部范围'], ['all-models', '全部模型'], ['restricted', '已限制范围'], ['read-only', '只读密钥'], ['expiring', '有到期时间']],
      apply: value => { callerScope = value; },
    });
    const statusMenu = filterMenu({
      id: 'status', label: '状态', value: callerStatus,
      options: [['all', '全部状态'], ['enabled', '已启用'], ['disabled', '已停用']],
      apply: value => { callerStatus = value; },
    });
    const filterResult = h('span', { className: 'api-key-filter-result', role: 'status', 'aria-live': 'polite' });
    const toolbar = h('section', { className: 'api-key-toolbar' },
      h('div', { className: 'api-key-toolbar-main' },
        h('label', { className: 'api-key-search' },
          h('span', { 'aria-hidden': 'true', text: '⌕' }),
          searchInput),
        scopeMenu,
        statusMenu,
        button('刷新', 'refresh', 'quiet api-key-refresh')),
      h('div', { className: 'api-key-endpoint' },
        h('span', { className: 'api-key-endpoint-label', text: 'API 端点' }),
        h('span', { className: 'api-key-endpoint-group', text: '默认' }),
        h('code', { text: publicBase }),
        copyButton('复制 API 端点', publicBase)));
    const rowsHost = h('tbody');
    const emptyTitle = h('strong', { text: keys.length ? '没有匹配的密钥' : '暂无 API 密钥' });
    const empty = h('div', { className: 'api-key-empty', hidden: false },
      emptyTitle,
      h('p', { className: 'desktop-note', text: '创建后会显示在这里；密钥正文只会在创建或明确取出的本次结果中提供。' }));
    const count = h('span', { className: 'api-key-count' });
    const rowsById = new Map(keys.map((key, index) => [key.id, keyRows[index]]));
    const apiKeysPanel = h('section', { className: 'api-key-panel' },
      h('div', { className: 'api-key-table-scroll', tabindex: '0', role: 'region', 'aria-label': 'API 密钥列表，可横向滚动' },
        h('table', { className: 'api-key-table' },
          h('caption', { className: 'api-key-caption', text: '密钥正文只显示掩码；复制或查看需要逐次确认。' }),
          h('thead', {}, h('tr', {},
            ['名称', 'API 密钥', '模型范围', '当前并发', '用量', '过期时间', '状态', '操作']
              .map(label => h('th', { scope: 'col', text: label })))),
          rowsHost)),
      empty,
      h('footer', { className: 'api-key-footer' },
        h('span', { className: 'api-key-selection' }, h('span', { text: '结果' }), filterResult),
        count));
    const modelKeys = keys.map(key => ({
      ...key,
      aliases: key.aliases || {},
      mcp: key.mcp || [],
      models: key.models || [],
      accounts: key.accounts || [],
      modelSummary: modelSummary(key),
    }));
    const renderRows = () => {
      const selected = callerTableRows(modelKeys, { query: callerQuery, scope: callerScope, status: callerStatus });
      rowsHost.replaceChildren(...selected.map(key => rowsById.get(key.id)));
      empty.hidden = selected.length > 0;
      emptyTitle.textContent = keys.length ? '没有匹配的密钥' : '暂无 API 密钥';
      count.textContent = `共 ${selected.length} 条密钥`;
      filterResult.textContent = selected.length === keys.length ? '已显示全部结果' : `筛选中：${selected.length} / ${keys.length} 条`;
    };
    renderRows();
    searchInput.addEventListener('input', () => {
      callerQuery = searchInput.value;
      renderRows();
    });
    scopeMenu.addEventListener('click', event => {
      if (event.target?.closest?.('[data-filter-value]')) renderRows();
    });
    statusMenu.addEventListener('click', event => {
      if (event.target?.closest?.('[data-filter-value]')) renderRows();
    });
    const keysSection = h('div', { className: 'gateway-keys-section' }, toolbar, apiKeysPanel);
    return h('div', { className: 'gateway-page' }, statusCard, keysSection,
      connect,
      h('section', { className: 'gateway-section' },
        h('div', { className: 'gateway-heading' }, h('h2', { text: '模型' }),
          h('span', { className: 'gateway-note', text: `${availableModels.length} 个可用模型 · 点击模型会更新上面的示例` })),
        modelList),
      h('section', { className: 'gateway-section' },
        h('div', { className: 'gateway-heading' }, h('h2', { text: '最近调用' }),
          h('span', { className: 'gateway-note', text: '只显示脱敏运行摘要；请求和响应正文不在共享网页读取。' })),
        activity),
      h('details', { className: 'gateway-groups' }, h('summary', { text: `账号分组（${groups.length}）` }),
        h('div', { className: 'gateway-group-actions' }, open('新建账号分组', 'caller-group-create', '')),
        h('p', { className: 'gateway-note', text: '稳定账号集合；调用密钥可使用 @分组，也可用 !@分组 排除。' }),
        groups.length ? h('div', { className: 'panel' }, groupControls) : info('尚无账号分组')),
      h('details', { className: 'gateway-legacy' }, h('summary', { text: '全部原生限额读数与诊断' }), legacy.callers(state)));
  }
  function routing(state) {
    const rows = routeRows(state.view.data);
    const names = { edit: '编辑', copy: '复制', share: '分享', delete: '删除', hide: '隐藏', show: '恢复', enable: '启用', disable: '停用' };
    return h('div', {}, info('请求按照路由组的策略选择模型；下列连线表示配置关系。'),
      panel(rows.length ? rows.map(r => h('div', { className: 'route-card' },
        h('div', { className: 'native-row' }, icon(r.name), label(r.name, r.id),
          h('span', { className: 'route-strategy', text: r.routing }),
          r.actions.includes('edit') ? open('编辑', 'routing-edit', r.id) : null,
          menu('更多', r.actions.filter(a => a !== 'edit').map(a => open(names[a], 'routing-' + a, r.id)))),
        h('div', { className: 'route-path' }, h('span', { className: 'route-node', text: r.name }),
          h('span', { 'aria-hidden': 'true', text: '→' }), h('span', { className: 'route-node', text: 'magpie' }),
          h('span', { 'aria-hidden': 'true', text: '→' }), h('span', { className: 'route-node', text: `${r.memberCount} 个模型 · ${r.ruleCount} 条规则` })),
        info(`${r.source} · ${r.status}${r.editWarning ? ' · ' + r.editWarning : ''}`))) : info('尚未创建路由组')));
  }
  function usage(state) {
    if (state.usageMode === 'sessions') {
      const data=state.view.data, sessions=data.sessions || [];
      return h('div',{},h('div',{className:'usage-summary panel'},
        label('会话',data.sessionCount === undefined?'未提供会话统计':`${data.sessionCount} 个有调用记录的会话`),
        label('服务端日志','仅统计已记录会话标识的请求')),
        panel(h('div',{className:'panel-bar'},h('h2',{text:'会话用量'})),sessions.length ?
          h('div',{className:'table-scroll'},h('table',{},h('thead',{},h('tr',{},['会话','Agent','请求','输入','输出','缓存读取','费用 USD'].map(text=>h('th',{text})))),
            h('tbody',{},sessions.map(r=>h('tr',{},[r.id.slice(0,12),r.agent||'未记录',number(r.calls),number(r.input),number(r.output),number(r.cache_read),number(r.cost)].map(text=>h('td',{text})))))))
          : h('div',{className:'client-empty',text:'当前周期暂无带会话标识的调用记录'})),
        info('按 Token 排序，最多显示前 100 个会话；会话标题、设备路径和对话正文不在共享网页读取。'));
    }
    if (state.usageMode === 'context') return h('div',{},
      panel(h('div',{className:'panel-bar'},h('h2',{text:'上下文'})),
        h('div',{className:'client-empty'},h('strong',{text:'当前服务器未提供上下文记录'}),
          info('上下文组成、窗口占用与压缩记录由对应客户端采集。请求 Token 总量不能作为上下文占用。'))),
      info('在客户端打开「用量 → 上下文」查看已采集的窗口；网页不会读取本机归档或开启正文采集。'));
    if (state.usageMode !== 'summary') return legacy.usage(state);
    const d = state.view.data, t = d.totals;
    const metrics = [['Token', number(t.input + t.output)], ['缓存读取', number(t.cache_read)], ['次调用', number(t.calls)], ['已计价费用', '$' + number(t.cost)]];
    const summary = h('section', { className: 'usage-summary panel' }, metrics.map(([name, value]) =>
      h('div', {}, h('strong', { text: value }), h('span', { text: name }))));
    const series = d.series || [], maximum = Math.max(1, ...series.map(p => (p.input || 0) + (p.output || 0)));
    const chart = panel(h('div', { className: 'panel-bar' }, h('h2', { text: '每日用量' }), info('输入与输出 Token · 服务端时区')));
    const bars = h('div', { className: 'usage-bars' });
    for (const p of series) {
      const value = (p.input || 0) + (p.output || 0), meter = h('progress', { max: String(maximum), value: String(value), 'aria-label': `${p.label || p.time}: ${value} Token` });
      meter.value = value;
      bars.append(h('div', { className: 'usage-bar' }, meter, h('span', { text: p.label || p.time.slice(5, 10) })));
    }
    chart.append(series.length ? bars : info('该周期暂无时间序列记录'));
    return h('div', {}, quotaCards(state, d.quotaDirectory?.quotas || []), summary, chart, info(`${t.unpriced} 次请求未计价；未计价不等于免费。`),
      h('details', {}, h('summary', { text: '模型、账号与调用密钥明细' }), legacy.usage(state)));
  }
  function plugins(state) {
    return h('div', {}, panel(pluginRows(state.view.data).length ? pluginRows(state.view.data).map(p => row(p.spec,
      `${p.off ? '已停用' : '配置已启用'} · ${p.optionsConfigured ? '已配置选项' : '未配置选项'}`,
      p.public ? open(p.off ? '启用' : '停用', 'plugin-toggle', p.spec) : info('私有来源只读'),
      p.public ? open('选项', 'plugin-options', p.spec) : null)) : info('服务器没有列出插件')),
      h('details', {}, h('summary', { text: '包版本、更新与授权详情' }), legacy.plugins(state)));
  }
  function overview(state) {
    const current = state || store.getState();
    const data = current.view.data || {};
    const providers = data.providers || [];
    const groups = data.groups || [];
    const keys = data.keys || [];
    const usage = data.usage;
    const gateway = data.gateway;
    const quotas = data.quotaDirectory?.quotas || [];
    const overviewErrors = data.overviewErrors || [];
    const models = providers.flatMap(provider => provider.models || []);
    const activeProviders = providers.filter(provider => !provider.off).length;
    const activeGroups = groups.filter(group => !group.disabled && !group.hidden).length;
    const enabledKeys = keys.filter(key => !key.off).length;
    const connected = current.connection === 'connected';
    const running = Boolean(gateway?.running);
    const apiBase = gateway?.url || win.location.origin + '/v1';
    const totals = usage?.totals;
    const calls = gateway?.calls || [];
    const series = (usage?.series || []).slice(-14);
    const maxSeries = Math.max(1, ...series.map(point => (point.input || 0) + (point.output || 0)));
    const providerCount = providers.length;
    const modelCount = models.length;
    const routeCount = groups.length;
    const keyCount = keys.length;
    const kpi = (glyph, title, value, detail, page, tone = '') => h('button', {
      type: 'button', className: `dashboard-kpi ${tone}`.trim(), 'data-action': 'navigate', 'data-page': page,
    }, h('span', { className: 'dashboard-kpi-icon', 'aria-hidden': 'true', text: glyph }),
    h('span', { className: 'dashboard-kpi-copy' }, h('span', { text: title }), h('strong', { text: number(value) }), h('small', { text: detail })),
    h('span', { className: 'dashboard-kpi-arrow', 'aria-hidden': 'true', text: '›' }));
    const quickAction = (glyph, title, detail, page) => h('button', {
      type: 'button', className: 'dashboard-action', 'data-action': 'navigate', 'data-page': page,
    }, h('span', { className: 'dashboard-action-icon', 'aria-hidden': 'true', text: glyph }),
    h('span', {}, h('strong', { text: title }), h('small', { text: detail })),
    h('span', { className: 'dashboard-action-arrow', 'aria-hidden': 'true', text: '›' }));
    const topProviders = providers.slice(0, 5);
    const providerRows = topProviders.length ? topProviders.map(provider => h('div', { className: 'dashboard-provider-row' },
      icon(provider.id),
      h('span', { className: 'dashboard-provider-name' }, h('strong', { text: provider.name || provider.id }), h('small', { text: `${provider.models?.length || 0} 个模型` })),
      h('span', { className: `status-pill ${provider.off ? 'neutral' : 'success'}`, text: provider.off ? '已停用' : '已启用' }))) :
      h('div', { className: 'dashboard-empty', text: '尚未添加供应商' });
    const callRows = calls.length ? calls.slice(0, 6).map(call => h('div', { className: 'dashboard-call-row' },
      h('span', { className: `dashboard-call-status ${call.status >= 400 || call.error ? 'error' : 'success'}`, 'aria-hidden': 'true' }),
      h('span', { className: 'dashboard-call-main' }, h('strong', { text: call.model || '未记录模型' }),
        h('small', { text: `${call.agent || '未知调用端'} · ${call.time ? new Date(call.time).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '时间未知'}` })),
      h('span', { className: `status-pill ${call.status >= 400 || call.error ? 'danger' : 'success'}`, text: call.error ? String(call.status || '失败') : String(call.status || 200) }))) :
      h('div', { className: 'dashboard-empty', text: '尚无最近调用记录' });
    const chartBars = series.length ? series.map(point => {
      const value = (point.input || 0) + (point.output || 0);
      const level = Math.max(1, Math.min(10, Math.ceil(value / maxSeries * 10)));
      return h('span', { className: `dashboard-chart-bar level-${level}`, title: `${point.label || point.time}: ${number(value)} Token` });
    }) : [h('div', { className: 'dashboard-empty chart-empty', text: '该周期暂无用量趋势' })];
    const usageAvailable = Boolean(totals);
    const tokenTotal = usageAvailable ? (totals.input || 0) + (totals.output || 0) : null;
    const partialWarning = overviewErrors.length
      ? h('div', { className: 'dashboard-inline-warning', role: 'status', text: `部分只读摘要暂未加载：${overviewErrors.map(item => ({ routing: '路由', callers: '密钥', usage: '用量', quotas: '额度' }[item.key] || item.key)).join('、')}。核心供应商数据仍可用。` })
      : null;
    return h('div', { className: 'overview-page dashboard-page' },
      h('section', { className: 'dashboard-intro' },
        h('div', { className: 'dashboard-intro-copy' },
          h('span', { className: 'dashboard-overline', text: 'MAGIHUB ADMIN' }),
          h('h2', { text: '服务器运行概览' }),
          h('p', { text: '用真实目录数据查看供应商、模型、路由与密钥状态，并核对近期调用。' })),
        h('div', { className: 'dashboard-intro-actions' },
          h('span', { className: `status-pill ${running && connected ? 'success' : connected ? 'warning' : 'neutral'}` },
            h('span', { className: 'status-pill-dot', 'aria-hidden': 'true' }),
            h('span', { text: running && connected ? '网关运行中' : connected ? '连接正常 · 网关待确认' : '实时连接中' })),
          button('打开 API 密钥', 'navigate', 'primary', { 'data-page': 'callers' }),
          button('管理供应商', 'navigate', '', { 'data-page': 'providers' }))),
      partialWarning,
      h('section', { className: 'dashboard-kpi-grid', 'aria-label': '核心配置摘要' },
        kpi('P', '供应商', providerCount, `${activeProviders} 个已启用`, 'providers'),
        kpi('M', '模型', modelCount, `${providers.filter(provider => !provider.off).length} 个供应商已接入`, 'models'),
        kpi('R', '路由组', routeCount, `${activeGroups} 个当前可用`, 'routing'),
        kpi('K', 'API 密钥', keyCount, `${enabledKeys} 个已启用`, 'callers')),
      h('section', { className: 'dashboard-main-grid' },
        h('div', { className: 'dashboard-panel dashboard-runtime-panel' },
          h('header', { className: 'dashboard-panel-head' },
            h('div', {}, h('h3', { text: '网关运行状态' }), h('p', { text: '最近调用、模型与入口地址' })),
            h('span', { className: `status-pill ${running ? 'success' : 'neutral'}` }, h('span', { className: 'status-pill-dot', 'aria-hidden': 'true' }), h('span', { text: running ? '运行中' : '未运行' }))),
          h('div', { className: 'dashboard-endpoint' }, h('span', { text: 'API 端点' }),
            h('code', { text: apiBase }),
            button('复制', 'gateway-copy', 'quiet', { 'data-copy': apiBase, 'aria-label': '复制网关地址' })),
          h('div', { className: 'dashboard-runtime-facts' },
            h('div', {}, h('strong', { text: number(gateway?.models || modelCount) }), h('span', { text: '可用模型' })),
            h('div', {}, h('strong', { text: number((gateway?.groups || []).length || groups.length) }), h('span', { text: '路由组' })),
            h('div', {}, h('strong', { text: usageAvailable ? number(totals.calls) : '暂无' }), h('span', { text: '近 30 天调用' }))),
          h('div', { className: 'dashboard-subhead' }, h('strong', { text: '最近调用' }), button('查看用量', 'navigate', 'quiet', { 'data-page': 'usage' })),
          h('div', { className: 'dashboard-call-list' }, callRows)),
        h('aside', { className: 'dashboard-panel dashboard-actions-panel' },
          h('div', { className: 'dashboard-panel-head' }, h('div', {}, h('h3', { text: '快捷操作' }), h('p', { text: '常用配置入口' }))),
          h('div', { className: 'dashboard-action-list' },
            quickAction('＋', '添加供应商', '接入上游与模型目录', 'providers'),
            quickAction('↗', '整理路由', '选择模型与账号分配策略', 'routing'),
            quickAction('⌁', '创建 API 密钥', '设置模型范围与限额', 'callers'),
            quickAction('▤', '查看用量', '核对调用、Token 与费用', 'usage')))),
      h('section', { className: 'dashboard-lower-grid' },
        h('div', { className: 'dashboard-panel' },
          h('div', { className: 'dashboard-panel-head' },
            h('div', {}, h('h3', { text: '近 30 天用量' }), h('p', { text: usageAvailable ? '按服务器原始用量的聚合结果' : '当前会话暂无用量读数' })),
            button('打开统计', 'navigate', 'quiet', { 'data-page': 'usage' })),
          h('div', { className: 'dashboard-usage-metrics' },
            h('div', {}, h('strong', { text: usageAvailable ? number(tokenTotal) : '暂无' }), h('span', { text: 'Token' })),
            h('div', {}, h('strong', { text: usageAvailable ? '$' + number(totals.cost) : '暂无' }), h('span', { text: '已计价费用' })),
            h('div', {}, h('strong', { text: usageAvailable ? number(totals.errors) : '暂无' }), h('span', { text: '错误请求' }))),
          h('div', { className: 'dashboard-chart', 'aria-label': '近 14 个用量时间点趋势' }, chartBars)),
        h('div', { className: 'dashboard-panel' },
          h('div', { className: 'dashboard-panel-head' },
            h('div', {}, h('h3', { text: '供应商状态' }), h('p', { text: `${providerCount} 个供应商 · ${quotas.length} 个额度账户` })),
            button('管理目录', 'navigate', 'quiet', { 'data-page': 'providers' })),
          h('div', { className: 'dashboard-provider-list' }, providerRows))));
  }
  function localPage(page, state) {
    if (page === 'overview') return overview(state);
    if (page === 'settings') return settings();
    if (page === 'servers') return h('div', {}, info('连接与管理当前服务器'), panel(
      row('当前服务器', win.location.origin, h('span', { className:'native-status on', text:store.getState().connection === 'connected' ? '实时通知已连接' : '连接未就绪' })),
      row('服务器版本', store.getState().capabilities.data?.nativeVersion || '尚未读取', go('供应商 ›', 'providers')),
      row('连接其他服务器', '在客户端添加远端连接', button('在客户端管理', 'client-help', 'quiet'))));
    const description = { agents:'打开「接入」后，配置的模型会出现在对应 Agent 的模型列表中。', sessions:'会话保留在对应设备；服务器不读取本机对话正文。', library:'指令、MCP 服务器和技能由对应客户端管理。' }[page];
    const names = page === 'agents' ? ['Codex','DeepSeek Harness','WorkBuddy','WorkBuddy AI'] : page === 'library' ? ['技能','MCP 服务器','指令'] : [];
    return h('div', {}, info(description),
      page === 'agents' ? panel(names.map(name => h('div', {className:'native-row agent-row'},
        icon(name === 'Codex' ? 'codex' : name.startsWith('WorkBuddy') ? 'workbuddy' : 'deepseek'),
        label(name,'在对应设备查看接入状态'),button('在客户端打开 ›','client-help','quiet'))))
        : h('div', {}, tabs(page === 'library' ? [['skills','技能'],['mcp','MCP 服务器'],['instructions','指令']] : [['all','全部'],['recent','最近']], page === 'library' ? 'skills':'all', 'client-help'),
          panel(h('div',{className:'client-empty'},h('strong',{text:page === 'sessions' ? '在客户端查看会话':'在客户端管理资源库'}),info('选择对应设备后在 MagiHub 客户端打开同名页面。'),button('查看打开方式','client-help','quiet')))));
  }
  function preference(title, key, options, active = key === 'theme' ? theme : size) {
    return row(title, '仅影响当前浏览器显示', h('div', { className: 'segmented' }, options.map(([value, name]) =>
      button(name, 'display-preference', active === value ? 'selected' : '', { 'data-key': key, 'data-value': value, 'aria-pressed': String(active === value) }))));
  }
  function settings() {
    return h('div', {}, tabs(SETTINGS_TABS, settingsTab, 'settings-tab', 'tab'),
    renderFinalSettings({h,button,state:store.getState(),tab:settingsTab,preference,origin:win.location.origin,theme}));
  }
  const render = state => {
    providerDialog.refresh(state);
    if (state.page === 'overview') return overview(state);
    if (state.page === 'providers') return providers(state);
    if (state.page === 'accounts') return accounts(state);
    if (state.page === 'quotas') return quotas(state);
    if (state.page === 'callers') return callers(state);
    if (state.page === 'routing') return routing(state);
    if (state.page === 'usage') return usage(state);
    if (state.page === 'plugins') return plugins(state);
    return null;
  };
  function handle(target) {
    const action = target.dataset.action;
    if (action === 'provider-detail') { selected = target.dataset.id; providerDialog.open(selected, target); return false; }
    else if (action === 'provider-back') { selected = null; if (providerDialog.close()) return false; }
    else if (action === 'quota-card-refresh') { void refreshQuotaCard(store.getState(), target.dataset.id, target.dataset.provider); }
    else if (action === 'gateway-option') {
      const { key, value } = target.dataset;
      if (key === 'flavor' && GATEWAY_APIS.some(([id]) => id === value)) gatewayFlavor = value;
      else if (key === 'lang' && GATEWAY_LANGS.some(([id]) => id === value)) gatewayLang = value;
      else if (key === 'os' && ['windows', 'unix'].includes(value)) gatewayOS = value;
      else return false;
      try {
        win.localStorage.setItem('magpie.web.gatewayFlavor', gatewayFlavor);
        win.localStorage.setItem('magpie.web.gatewayLang', gatewayLang);
        win.localStorage.setItem('magpie.web.gatewayOS', gatewayOS);
      } catch { /* The controls remain usable in a private browser. */ }
    }
    else if (action === 'gateway-model') {
      if (typeof target.dataset.model !== 'string' || !target.dataset.model) return false;
      gatewayModel = target.dataset.model;
      try { win.localStorage.setItem('magpie.web.gatewayModel', gatewayModel); }
      catch { /* The selection remains usable in a private browser. */ }
    }
    else if (action === 'gateway-copy') {
      const source = target.dataset.copy || (target.dataset.copySelector
        ? doc.querySelector(target.dataset.copySelector)?.textContent : '');
      if (!source) return false;
      const done = ok => {
        const note = doc.getElementById('gateway-copy-feedback');
        if (note) note.textContent = ok ? '示例已复制到剪贴板；未读取或复制任何调用密钥。' : '当前浏览器不允许写入剪贴板，请手动选择示例文本。';
      };
      if (!win?.navigator?.clipboard?.writeText) { done(false); return true; }
      void win.navigator.clipboard.writeText(source).then(() => done(true), () => done(false));
    }
    else if (action === 'quota-mode-used' || action === 'quota-mode-left') {
      quotaLeft = action === 'quota-mode-left';
      try { win.localStorage.setItem('magpie.web.quotaLeft', quotaLeft ? '1' : '0'); }
      catch { /* The view remains usable without persistence. */ }
    }
    else if (action === 'settings-tab') settingsTab = target.dataset.tab;
    else if (action === 'display-preference') {
      const { key, value } = target.dataset;
      if (key === 'theme') {
        if (!['light', 'dark'].includes(value)) return false;
        theme = value;
        try { win.localStorage.setItem('magpie.web.theme', theme); }
        catch { /* The display remains usable without persistence. */ }
        applyDisplay();
        return true;
      }
      if (key === 'size' && ['small', 'standard', 'large'].includes(value)) size = value;
      else return false;
      try {
        win.localStorage.setItem('magpie.web.textSize', size);
      } catch { /* A blocked storage write does not block display preferences. */ }
      applyDisplay();
    } else if (action === 'client-help') {
      const d = h('dialog', { className: 'editor-dialog client-help' },
        h('h2', { text: '在 Magpie 客户端打开' }),
        info('打开本机 Magpie，在顶部选择同名页面。需要共享账号与路由时，使用客户端底部的“连接远端管理”。'),
        info('网页不会读取本机文件或启动本机 Agent。'),
        h('form', { method: 'dialog' }, h('button', { className: 'button primary', text: '知道了' })));
      doc.body.append(d); d.addEventListener('close', () => d.remove(), { once: true }); d.showModal();
    } else return false;
    return true;
  }
  return { render, localPage, handle, tabs, openCreate: (preset = '', trigger) => providerDialog.create(trigger, preset), dispose: () => providerDialog.dispose(), get selected() { return selected; } };
}
