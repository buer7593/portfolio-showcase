# Subnook iOS 独立客户端

副标题：基于社区版 Subnook Android 功能建立的 SwiftUI iOS 客户端与云端构建配置。

本仓库包含：

- `ios/`：SwiftUI iOS MVP、Xcode 工程、264 条服务预设和 JSON 导入导出。
- `codemagic.yaml`：Codemagic macOS 云构建工作流，生成真机未签名 IPA。
- `ios/signing/`：Mac 自动签名脚本和 SideStore 手机侧安装说明。
- `ios/LICENSE-上游-Subnook.txt`：上游项目许可证副本。

## 无 Mac 构建

将仓库连接到 Codemagic，启动 `unsigned-ios-ipa` 工作流，下载 `SubnookIOS-unsigned.ipa`，再使用 SideStore 在 iPhone 上完成个人 Apple Account 重签。

## 有 Mac 签名

在 Mac 上运行 `ios/signing/Sign-SubnookIOS.sh`，传入 Apple Team ID 和唯一 Bundle ID。

上游 Android 源码保存在本机独立目录 `upstream/`，不纳入这个仓库。
