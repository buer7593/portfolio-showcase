// Approved desktop row order. Device settings remain owned by each client.
// Never infer a saved value or call a local-device API from the shared web UI.
export const FINAL_SETTINGS = Object.freeze({
  general: [['', [
    ['外观', '', 'theme'], ['色盲模式', '图表采用色盲友好配色和不同线型'], ['语言', '简体中文'],
    ['文字大小', '', 'size'], ['界面字体', '跟随当前浏览器字体'], ['代码字体', '跟随当前浏览器等宽字体'],
    ['点击托盘图标', '打开快捷面板或主窗口'], ['模型名带供应商', '在各客户端模型列表中设置'],
    ['Codex 子代理可用任意模型', 'GPT 主代理可使用其他模型；仅对新会话生效'],
    ['长对话', '压缩阈值和完整窗口由客户端管理'], ['Codex 会话标题'], ['Codex 会话描述'],
    ['Codex 输入框预测'], ['Codex 自动审批模型'], ['开机自启'],
    ['轻量模式', '客户端关闭窗口后释放界面内存'], ['防止休眠'], ['检测 WSL 中的 Agent'],
  ]]],
  allowances: [['', [
    ['菜单栏显示额度'], ['菜单栏金额'], ['额度显示', '查看服务器已有额度读数', 'quotas'],
    ['额度刷新', '不会在页面加载时向厂商主动查询', 'quotas'], ['货币'], ['数字单位'],
    ['额度提醒'], ['余额提醒'], ['重置前提醒'], ['Codex：自动使用重置卡', '按账号在客户端单独设置'],
    ['任务完成提醒'],
  ]], ['Codex · Claude Code · WorkBuddy · WorkBuddy AI', [
    ['窗口重置时预热', '由客户端决定是否发送预热请求'], ['每日定时预热'], ['每日自动签到', 'WorkBuddy 与 WorkBuddy AI 分别管理'],
  ]]],
  network: [['', [['代理', '代理属于服务器部署配置；网页不改变监听或网络权限']]],
    ['GitHub', [['GitHub 令牌', '在对应客户端配置；旧令牌正文不回显']]],
    ['网关', [['接入地址', '', 'gateway'], ['不带供应商的模型 ID', '由服务器当前目录决定', 'models'], ['调用密钥与限额', '', 'callers']]],
    ['局域网', [['局域网共享', '连接和监听由客户端或服务器部署管理'], ['允许的地址', '保留现有访问白名单']]],
    ['网页', [['允许调用 magpie 的网页', '保留服务器现有来源设置']]]],
  models: [['图像', [['识图模型', '在客户端选择模型'], ['生图模型', '通过资源库配置工具'], ['识图 MCP 服务器', '需在对应设备添加']]],
    ['联网搜索', [['代搜供应商'], ['搜索 API', '按客户端配置的顺序使用'], ['MCP 服务器']]],
    ['回复', [['回复里写明成员'], ['停止循环的回复'], ['被拒答后再问']]],
    ['已停用的模型', [['模型选用与参数', '直接管理服务器公开的模型配置', 'models']]]],
  privacy: [['', [['脱敏密钥'], ['脱敏个人信息'], ['账号打码'], ['脱敏词'], ['自定义脱敏规则', '前缀或正则规则在客户端管理'], ['计入用户数'], ['分享使用的智能体、供应商和模型']]],
    ['智能体登录', [['订阅账号', '管理服务器已有账号和授权', 'accounts']]]],
  observability: [['采集服务连接', [['OTLP 导出'], ['OTLP 端点'], ['OTLP 请求头', '请求头正文不在共享网页显示']]],
    ['导出范围', [['导出指标'], ['追踪代理对话', '本机会话不会由此网页读取']]],
    ['链路内容', [['请求和响应内容', '采集范围由客户端或服务器配置管理']]]],
  sync: [['', [['服务器共享配置', '供应商、账号、模型、路由和调用密钥使用同一服务器', 'connection'],
    ['WebDAV / S3 / GitHub 同步', '客户端备份同步与服务器共享状态分别管理'],
    ['自动同步', '客户端负责远端备份频率'], ['从服务器恢复', '此网页不会替换本地文件'],
    ['导出', '在客户端导出加密备份'], ['导入', '在客户端选择并核对备份文件']]]],
  about: [['', [['MagiHub', '客户端同款网页管理'], ['服务器版本', '', 'version'],
    ['更新内容', '发布版本由固定发布器维护'], ['自动更新', '服务器更新使用受管发布流程'], ['下载源'],
    ['配置目录', '服务器数据位置保持现状'], ['命令行', '在对应设备安装'], ['网关地址', '', 'gateway'],
    ['社区', '在客户端查看项目与社区入口']]]],
});

export function renderFinalSettings({ h, button, state, tab, preference, origin, theme }) {
  const route = { models: '管理模型 ›', accounts: '管理账号 ›', callers: '管理密钥 ›', quotas: '查看额度 ›' };
  return h('div', { className: 'final-settings', 'data-design': 'native-sidebar-final-20261029' },
    h('p', { className: 'desktop-note ownership-note', text: '服务器共享配置在对应页面管理；设备专属设置在客户端修改。未读取的配置不会显示为开启或关闭。' }),
    ...(FINAL_SETTINGS[tab] || FINAL_SETTINGS.about).map(([heading, rows]) => h('section', { className: 'settings-section' },
      heading ? h('h2', { className: 'section-label', text: heading }) : null,
      h('div', { className: 'panel native-list' }, rows.map(([title, sub = '', key]) => {
        if (key === 'theme') return preference(title, 'theme', [['dark', '深色'], ['light', '明色']], theme);
        if (key === 'size') return preference(title, 'size', [['small', '100%'], ['standard', '110%'], ['large', '125%']]);
        const control = route[key] ? button(route[key], 'navigate', 'quiet', { 'data-page': key })
          : ['gateway', 'version', 'connection'].includes(key) ? h('span', { className: 'native-setting-value', text:
            key === 'gateway' ? origin + '/v1' : key === 'version' ? state.capabilities.data?.nativeVersion || '尚未读取'
              : state.connection === 'connected' ? '实时通知已连接' : '连接未就绪' })
            : h('span', { className: 'native-setting-owner', text: title === 'MagiHub' ? '网页管理端' : '在客户端管理', title: '共享网页未读取此设备设置' });
        return h('div', { className: 'native-row' }, h('div', { className: 'native-label' },
          h('strong', { text: title }), sub ? h('span', { className: 'cell-secondary', text: sub }) : null),
        h('div', { className: 'native-controls' }, control));
      }))))) ;
}
