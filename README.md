# MCP 工具仓库

集中维护 MCP（Model Context Protocol）工具。每个工具放在 `servers/<工具名>/` 下，包含独立的源码、依赖、配置示例、文档和测试，可分别安装、运行与发布。

[快速开始](#快速开始) · [托管配置](docs/hosting.md) · [贡献说明](CONTRIBUTING.md) · [README 约定](docs/readme-template.md) · [许可](#许可)

## 工具目录

| 工具 | 功能 | 连接方式 | 文档 |
| --- | --- | --- | --- |
| [Moonvy MCP](servers/moonvy/) | 读取月维设计稿、样式、变量、截图和素材，支持组件映射与版本差异 | stdio、本机 Streamable HTTP | [安装与使用](servers/moonvy/README.md) |
| [蓝湖 MCP](servers/lanhu/) | 读取蓝湖设计稿、源样式、Token、截图和素材，支持本机组件映射与快照差异 | stdio、本机 Streamable HTTP | [安装与使用](servers/lanhu/README.md) |
| [禅道 MCP](servers/zentao/) | 查询产品、项目、执行、需求、任务、Bug 和测试用例，支持任务及 Bug 日常写入 | stdio、本机 Streamable HTTP | [安装与使用](servers/zentao/README.md) |
| [企业微信文档 MCP](servers/wecom-doc/) | 使用独立浏览器登录态读取 DOM / Melo 画布普通文档，支持 Markdown、纯文本、快照分页和托管台远程扫码 | stdio、本机 Streamable HTTP | [安装与使用](servers/wecom-doc/README.md) |

四个服务均可按配套托管台约定通过网关提供远程 HTTPS MCP，见 [托管配置](docs/hosting.md)。托管台及运行镜像需另行部署，不包含在本仓库。

## 目录结构

```text
.
├── README.md                 # 工具目录与仓库说明
├── CONTRIBUTING.md           # 添加工具和贡献约定
├── LICENSE
├── docs/                     # README 约定与四服务托管配置
├── .github/workflows/        # 各工具的 CI
└── servers/
    └── moonvy/
        ├── README.md         # 安装、连接和使用
        ├── package.json
        ├── package-lock.json
        ├── .env.example
        ├── src/
        ├── tests/
        ├── scripts/
        ├── baselines/
        └── docs/
```

各工具独立管理依赖。请先进入目标工具目录，再按照其 README 安装；仓库根目录不需要执行 `npm install`。

## 快速开始

四个服务均要求 Node.js **22.12+** 和 npm。克隆仓库后选择一个服务目录安装，例如 Moonvy：

```bash
git clone https://github.com/xujiehui/mcp.git
cd mcp/servers/moonvy
npm ci
cp .env.example .env
# 在 .env 中配置 Moonvy Token
npm run build
```

蓝湖、禅道分别进入 `servers/lanhu/`、`servers/zentao/`；企业微信进入 `servers/wecom-doc/`，还需安装 Chromium 并扫码登录。不要在仓库根目录安装依赖，也不要把服务目录的 `dist/cli.js` 路径直接当作远程 MCP 地址。

客户端连接、凭据获取和工具调用以对应服务 README 为准。默认 stdio 由客户端启动，手动 `npm start` 会等待协议输入，日志写入 stderr。

## 运行方式与端口

| 服务 | 登录方式 | 本机 HTTP 默认端口 | 主要数据 |
| --- | --- | --- | --- |
| Moonvy | Token | `3333` | 本机素材、组件映射和快照 |
| 蓝湖 | Cookie | `3336` | 按登录配置隔离的素材、组件映射和快照 |
| 企业微信文档 | 专用浏览器扫码 | `3337` | 专用浏览器登录目录，内存文档快照 |
| 禅道 | Cookie / Token / 账号密码 | `3335` | 内存 Token 缓存，业务数据保存在禅道 |

四个服务的本机 HTTP 默认端口互不重复，可同时启动。自定义端口时需保持唯一，并同步修改客户端 URL；已有企业微信配置若显式使用 `WECOM_DOC_PORT=3336`，请改为 `3337`。各服务实例的调用者共享该实例的上游账号权限。

## 支持与验证

本仓库提供源码安装流程；安装、使用问题通过 [GitHub Issues](https://github.com/xujiehui/mcp/issues) 反馈。请附服务版本、操作系统、Node.js 版本、传输方式及脱敏后的错误码，不提交凭据、私人设计或文档内容。

各服务的「支持范围与验证」及验证记录区分合成测试、官方 SDK 测试和真实实例。禅道开源版 21.7.1 已完成有限的 Cookie 只读验证；企业微信目前记录一份真实 Melo 样例。它们均不能代表全部版本、功能或客户端的兼容性保证。

## 添加工具

在 `servers/` 下创建独立目录，提供运行说明、依赖配置和测试，并在上方工具目录中添加入口。具体约定见 [贡献说明](CONTRIBUTING.md)。

## 许可

[MIT](LICENSE)。第三方代码的来源与许可说明保留在对应工具目录中，例如 [Moonvy MCP 来源说明](servers/moonvy/THIRD_PARTY_NOTICES.md)。
