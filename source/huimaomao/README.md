# 绘猫猫主站（量子系统 Beta）

绘猫猫主站量子系统 Beta 是一个可本地运行、也可部署到服务器的创作工具台，提供 AI 生图、参考图管理、模型路由、灵感存档和漫剧创作入口。

## 多人协作接入

`xiaoyue-art-studio` 是协作工具的唯一维护和分发仓库。新成员使用自己的 Git 账号克隆本仓库，
已有成员先执行 `git pull --ff-only origin main`，然后都只运行根目录入口：

```powershell
# 默认只检查并输出 JSON 计划，不写入。
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\开始多人协作.ps1

# 核对 ok=true、目标路径和 findings 后才执行本机配置。
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\开始多人协作.ps1 -Execute
```

不需要登录任务发起人的 Codex 账号，也不需要另行克隆工具仓库。完整规则和验证说明见
[`local-tools/collaboration/README.md`](local-tools/collaboration/README.md)。

## 使用

1. 复制 `.env.example` 为 `.env`
2. 把 `GRSAI_API_KEY` 改成你的真实 key
3. 运行：

```bash
npm run dev
```

如果当前机器没有 `npm`，也可以直接运行：

```powershell
node server.js
```

或双击 / 执行：

```powershell
.\start.ps1
```

4. 打开 `http://localhost:3000`

如果 `.env` 里设置了 `PORT=3001`，打开 `http://localhost:3001`。

## 说明

- 前端不会直接接触 API Key
- 默认接口地址是 `https://grsai.dakka.com.cn`
- 生成记录保存在服务端 `data/history.json`
- 多台电脑访问同一个部署地址，可以看到同一份记录
- 4K 横图使用 `3840x2160`
- 4K 竖图使用 `2160x3840`
- 高分方图使用 `2880x2880`

服务器部署见 [DEPLOY.md](DEPLOY.md)。

## Docker

```bash
docker compose up -d
```

默认映射端口：

```text
http://localhost:3001
```
