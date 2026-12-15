# 企业微信文档 MCP

使用独立 Playwright 浏览器的登录态，让 MCP 客户端读取企业微信普通文档。支持 DOM / Melo 画布正文、标题、列表、表格、图片引用、Markdown / 纯文本及快照分页，提供 **3 个工具**，支持 stdio 和本机 Streamable HTTP。

[返回工具目录](../../README.md) · [配置示例](.env.example) · [使用说明](docs/usage.md) · [验证记录](docs/verification.md)

[快速开始](#快速开始) · [配置](#配置) · [连接客户端](#连接客户端) · [工具](#工具) · [使用示例](#使用示例) · [常见问题](#常见问题) · [支持范围与验证](#支持范围与验证) · [开发与贡献](#开发与贡献) · [许可](#许可)

## 快速开始

要求 Node.js **22.12+**、npm、Playwright Chromium，以及有文档权限的企业微信账号。本机首次登录需要桌面显示环境；无桌面的服务器使用下方托管扫码方案。

```bash
git clone https://github.com/xujiehui/mcp.git
cd mcp/servers/wecom-doc
npm ci
npx playwright install chromium
npm run build
npm run login
```

后续命令均在 `servers/wecom-doc/` 中执行。Linux 缺少浏览器依赖时使用 `npx playwright install --with-deps chromium`。

浏览器打开后手动扫码，确认可访问文档，再回终端按 Enter 保存并关闭。也可运行 `npm run login -- --url "https://doc.weixin.qq.com/doc/替换为文档ID"`。服务读取默认使用无头浏览器，无需企业应用 Secret 或手动导出 Cookie。

## 配置

默认无需 `.env`；需要修改配置时运行 `cp .env.example .env`，Windows PowerShell 使用 `Copy-Item .env.example .env`。进程环境变量优先于 `.env`；可通过 `DOTENV_CONFIG_PATH` 指定文件的绝对路径。

| 环境变量 |默认值 / 作用 |
| --- | --- |
| `WECOM_DOC_PROFILE_DIR` | `~/.wecom-doc-mcp/profile`，绝对路径，专用于本服务 |
| `WECOM_DOC_PORT` | `3337`，HTTP 端口 |
| `WECOM_DOC_HEADLESS` | `true`，服务读取时隐藏浏览器；login 始终可见 |
| `WECOM_DOC_TIMEOUT_MS` | `60000`，每次读取超时，范围 1000–300000 毫秒 |
| `WECOM_DOC_BROWSER_EXECUTABLE` | 可选，已安装 Chrome/Chromium 的绝对路径 |
| `WECOM_DOC_NO_SANDBOX` | `false`；仅在受限隔离容器或必须以 root 运行时使用，托管镜像设为 true |
| `WECOM_DOC_CONTROL_SOCKET` | 可选，托管台使用的 Unix socket 绝对路径；本机默认关闭 |

登录目录与日常 Chrome 独立，默认位于用户主目录。同一配置目录只允许一个浏览器进程使用：本机重新 `login` 前需停止该 MCP 进程；独立实例使用不同的绝对路径。自定义 `WECOM_DOC_PROFILE_DIR` 时，登录命令与客户端必须使用同一路径。目录包含登录凭据，不提交到 Git 或 Issue。

## 连接客户端

### stdio

在支持 `mcpServers` JSON 配置的客户端中添加，替换为本机绝对路径：

```json
{
  "mcpServers": {
    "wecom-doc": {
      "command": "node",
      "args": [
        "/absolute/path/mcp/servers/wecom-doc/dist/cli.js"
      ],
      "env": {
        "DOTENV_CONFIG_PATH": "/absolute/path/mcp/servers/wecom-doc/.env"
      }
    }
  }
}
```

Windows 路径可使用 `C:/work/mcp/servers/wecom-doc/dist/cli.js`。默认 stdio 等待 MCP 输入，普通日志写入 stderr；通常由客户端启动，无需另开 `npm start`。

### 本机 HTTP

在本服务目录中启动：

```bash
npm start -- --transport http
```

选择 **Streamable HTTP**，配置示例：

```json
{
  "mcpServers": {
    "wecom-doc": {
      "url": "http://127.0.0.1:3337/mcp"
    }
  }
}
```

HTTP 仅监听 `127.0.0.1`，验证 Host 与浏览器 Origin，使用无状态 POST JSON，不提供旧式 SSE。不同客户端的配置格式可能不同，以其 Streamable HTTP 配置要求为准。

企业微信文档默认使用 `3337`，蓝湖默认使用 `3336`，可同时运行本机 HTTP。已有配置若显式设置了 `WECOM_DOC_PORT=3336`，请改为 `3337`，并同步修改客户端 URL；自定义环境变量仍优先于默认值。

### 托管台

配套托管台需另行部署，并在运行镜像中包含本服务。添加服务时选择「启动命令」：

| 字段 | 内容 |
| --- | --- |
| 可执行命令 | `node` |
| 启动参数 | `["/opt/wecom-doc/dist/cli.js"]` |

环境变量：

```json
{}
```

需使用带 Chromium 和远程登录控制支持的专用运行镜像。启动后点击管理台「企业微信登录 / 重新扫码」，在远程画面完成扫码和权限确认，再点击「保存并结束」。托管时无需执行本机 `login`。

登录目录固定在持久卷 `/workspace/.wecom-doc-mcp/profile`；重启保留登录态，删除服务会清理。登录过期后保持服务运行，在管理台重新扫码。窗口仅对管理员开放，最多 10 分钟，打开期间暂停读取。关闭窗口不代表登录成功，实际文档读取才验证权限。

创建后保存访问密钥、启动服务，再复制平台生成的客户端连接配置。HTTPS 和客户端 Bearer 认证由托管台提供；上游登录凭据填在服务环境变量中。完整步骤见 [四服务托管配置](https://github.com/xujiehui/mcp/blob/main/docs/hosting.md)。

## 工具

| 工具 | 输入 | 返回 |
| --- | --- | --- |
| `wecom_status` | 无 | 浏览器是否启动、配置目录是否存在、最近一次登录检测结果、支持能力 |
| `wecom_read_document` | `url`、`format: markdown/text`（默认 markdown）、`limit` | 标题、正文首段、快照 ID、下一段偏移、完整性和警告 |
| `wecom_read_document_chunk` | `snapshotId`、`offset`（默认 0）、`limit` | 同一固定快照的下一段正文及分页信息 |

## 使用示例

调用 `wecom_read_document`：

```json
{
  "url": "https://doc.weixin.qq.com/doc/替换为文档ID",
  "format": "markdown",
  "limit": 20000
}
```

> 读取这个企业微信文档，按 nextOffset 分段读完后总结需求。检查 completeness 和 warnings，说明缺失或无法确认的部分。

继续调用 `wecom_read_document_chunk`，传返回的 `snapshotId`、`nextOffset` 作为 `offset`，直到 `nextOffset: null`。偏移是 UTF-16 索引，直接使用返回值。快照在内存中最多保留 10 分钟、10 份，服务重启后失效；每段默认 20,000 字符、最多 100,000 字符。

`completeness: "unknown"` 表示无法确认完整性，`partial` 表示已知存在限制；不承诺获取全文。表格不保留合并布局，图片仅返回说明及引用。完整限制见 [使用说明](docs/usage.md)。

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| `LOGIN_REQUIRED` | 本机停止进程后运行 `npm run login`；托管模式在管理台重新扫码 |
| `LOGIN_IN_PROGRESS` | 管理台保存并结束登录窗口后重试 |
| `BROWSER_UNAVAILABLE` | 检查 Chromium、系统依赖、显示环境和登录目录占用 |
| `SNAPSHOT_EXPIRED` | 重新读取文档，使用新的快照 ID 分页 |
| `ACCESS_DENIED` 或正文为空 | 确认账号的访问及复制权限，检查文档类型是否支持 |
| 状态正常但读取失败 | `wecom_status` 只报告历史观察，不发起当前登录或权限探测 |

更多错误码和提取限制见 [使用说明](docs/usage.md#错误与限制)。

## 支持范围与验证

支持普通文档的语义化 DOM 和 Melo 画布导出，不支持在线表格、演示、目录搜索或写入；不使用 OCR，不操作剪贴板或选区，不绕过复制限制。画布读取依赖非公开编辑器接口，升级后可能需要重新适配。

已验证一份真实 Melo 文档的标题、列表、2 个表格和 5 个图片引用，合并单元格明确标记为 `partial`；不能推广为所有文档或编辑器版本已兼容。自动化使用拦截生成页面及真实无头 Chromium，不使用私人文档和登录态。提取流程、超时、完整性边界及复验范围见 [使用说明](docs/usage.md) 和 [验证记录](docs/verification.md)。

## 开发与贡献

在本服务目录中执行（首次测试先运行 `npx playwright install --with-deps chromium`）：

```bash
npm run check
npm test
npm run build
node dist/cli.js --help
node dist/cli.js --version
npm pack --dry-run --ignore-scripts
```

测试使用临时专用浏览器目录；不要指向个人登录目录。

[CI 配置](https://github.com/xujiehui/mcp/blob/main/.github/workflows/wecom-doc.yml) 使用 Node.js 22、24 矩阵。提交问题时提供运行版本、传输方式、错误码和脱敏后的复现步骤；贡献流程见 [仓库贡献说明](https://github.com/xujiehui/mcp/blob/main/CONTRIBUTING.md)。

## 许可

[MIT](LICENSE)。本项目为独立实现，未附带企业微信登录凭据或私人文档。
