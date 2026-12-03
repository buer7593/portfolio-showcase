# Subnook iOS 独立客户端

这是基于社区版 Subnook Android 功能建立的 SwiftUI iOS 客户端 MVP。

## 已实现

- 订阅和分期记录
- 周期、下次付款日、自动续费和提醒提前天数
- 付款确认和付款历史
- 首页支出概览
- 未来 30 天账单日历
- 未来六个月支出图和分类统计
- 本地 JSON 导入和导出
- `UserNotifications` 本地提醒
- 与 Android 版备份结构兼容的核心字段

## 打开方式

1. 在 Mac 上打开 `SubnookIOS.xcodeproj`。
2. 在 Xcode 中选择 `SubnookIOS` scheme 和 iPhone 模拟器。
3. 运行后在“设置”里开启提醒权限。
4. 通过“设置 → 导入 JSON”导入 Android 版 Subnook 备份。

当前工程的 Bundle Identifier 是 `com.subnook.ios`。真机运行和分发需要在 Xcode 中配置自己的 Team 与签名。

## 当前限制

- Windows 环境无法执行 Xcode、iOS Simulator、真机签名和 IPA 导出。
- 预设列表已经接入，预设品牌图标、WebDAV 自动备份和 WidgetKit 扩展尚未接入 iOS target。
- 分期计算已经覆盖基础计息方式，复杂的提前还款回滚仍需继续对齐 Android 端规则。
- 许可证以上游 `LICENSE` 为准。当前文件声明为 PolyForm Noncommercial 1.0.0，商业发布前需要作者授权。

`project.yml` 可在安装 XcodeGen 的 Mac 上重新生成工程文件。
