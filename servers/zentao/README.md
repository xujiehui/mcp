# 禅道 MCP

让 MCP 客户端查询禅道产品、项目、执行、需求、任务、Bug 和测试用例，并创建、编辑、指派与流转任务及 Bug。基于 TypeScript 与官方 MCP SDK，接入禅道 REST API v1，提供 **33 个工具**，支持 stdio 和本机 Streamable HTTP。

[返回工具目录](../../README.md) · [配置示例](.env.example) · [使用说明](docs/usage.md) · [验证记录](docs/verification.md)

[快速开始](#快速开始) · [配置](#配置) · [连接客户端](#连接客户端) · [工具](#工具) · [使用示例](#使用示例) · [常见问题](#常见问题) · [支持范围与验证](#支持范围与验证) · [开发与贡献](#开发与贡献) · [许可](#许可)

## 快速开始

要求 Node.js **22.12+**、npm、可访问的禅道 REST API v1，以及有对应权限的账号。开源版 21.7.1 已完成有限的 Cookie 只读联调，详见支持范围。

```bash
git clone https://github.com/xujiehui/mcp.git
cd mcp/servers/zentao
npm ci
cp .env.example .env
# 编辑 .env，填写站点地址及一种认证凭据
npm run build
```

Windows PowerShell 使用 `Copy-Item .env.example .env`。后续命令均在 `servers/zentao/` 中执行；已克隆仓库可直接进入该目录。

## 配置

推荐已登录浏览器的 Cookie 配置：

```dotenv
ZENTAO_BASE_URL=https://zentao.example.com:8000/
ZENTAO_COOKIE="zentaosid=替换为实际会话值; other=其他实际Cookie值"
```

在浏览器 F12 → Network 刷新页面，选择禅道 `index.php` 请求，从 Request Headers 复制完整 Cookie 头值，**不包含 `Cookie:` 前缀**。HttpOnly 会话应从请求头获取。不要将 `index.php?...` 页面地址填入 `ZENTAO_BASE_URL`；保留端口及 `/zentao/` 等部署子路径，服务统一构造 `api.php/v1/` 地址。

| 环境变量 | 默认值 / 作用 |
| --- | --- |
| `ZENTAO_BASE_URL` | 必填；站点根地址或完整 `/api.php/v1/` 地址 |
| `ZENTAO_COOKIE` | 浏览器 Cookie 头值，认证优先级最高 |
| `ZENTAO_TOKEN` | 未配置 Cookie 时使用，发送 `Token` 请求头 |
| `ZENTAO_ACCOUNT`、`ZENTAO_PASSWORD` | 未配置 Cookie 和 Token 时，通过 `POST /tokens` 登录 |
| `ZENTAO_PORT` | `3335`；本机 HTTP 端口 |
| `ZENTAO_TIMEOUT_MS` | `30000`；请求时限，最大 `300000` 毫秒 |
| `DOTENV_CONFIG_PATH` | 默认从工作目录读取 `.env`，可指定绝对路径 |
| `ZENTAO_VERIFY_VERSION` | 可选；验证脚本记录操作者报告的实例版本 |

环境变量优先于 `.env`。认证优先级为 **Cookie → Token → 账号密码**；失败不自动切换认证或重放请求。账号密码换取的 Token 仅缓存于内存，并发登录会合并；认证过期后下一次独立调用可重新登录。手动配置的 Cookie / Token 过期需更新并重启。一个实例使用一个账号，所有连接共享其禅道权限。凭据不提交到 Git 或 Issue。

## 连接客户端

### stdio

在支持 `mcpServers` JSON 配置的客户端中添加，替换为本机绝对路径：

```json
{
  "mcpServers": {
    "zentao": {
      "command": "node",
      "args": [
        "/absolute/path/mcp/servers/zentao/dist/cli.js"
      ],
      "env": {
        "DOTENV_CONFIG_PATH": "/absolute/path/mcp/servers/zentao/.env"
      }
    }
  }
}
```

Windows 路径可使用 `C:/work/mcp/servers/zentao/dist/cli.js`。默认 stdio 等待 MCP 输入，普通日志写入 stderr；通常由客户端启动，无需另开 `npm start`。

### 本机 HTTP

在本服务目录中启动：

```bash
npm start -- --transport http
```

选择 **Streamable HTTP**，配置示例：

```json
{
  "mcpServers": {
    "zentao": {
      "url": "http://127.0.0.1:3335/mcp"
    }
  }
}
```

HTTP 仅监听 `127.0.0.1`，验证 Host 与浏览器 Origin，使用无状态 POST JSON，不提供旧式 SSE。不同客户端的配置格式可能不同，以其 Streamable HTTP 配置要求为准。

### 托管台

配套托管台需另行部署，并在运行镜像中包含本服务。添加服务时选择「启动命令」：

| 字段 | 内容 |
| --- | --- |
| 可执行命令 | `node` |
| 启动参数 | `["/opt/zentao/dist/cli.js"]` |

环境变量：

```json
{
  "ZENTAO_BASE_URL": "https://zentao.example.com:8000/",
  "ZENTAO_COOKIE": "替换为完整 Cookie 头值，不含 Cookie: 前缀"
}
```

容器须能访问禅道地址，容器内 `localhost` 指向容器自身。编辑已有服务时如选择「替换全部环境变量」，应提供完整配置；保存后重启禅道服务。

创建后保存访问密钥、启动服务，再复制平台生成的客户端连接配置。HTTPS 和客户端 Bearer 认证由托管台提供；上游登录凭据填在服务环境变量中。完整步骤见 [四服务托管配置](https://github.com/xujiehui/mcp/blob/main/docs/hosting.md)。

## 工具

| 类别 | 工具 |
| --- | --- |
| 诊断 | `zentao_diagnose` |
| 产品 / 项目 / 执行 | `zentao_list_products`、`zentao_get_product`、`zentao_list_projects`、`zentao_get_project`、`zentao_list_executions`、`zentao_get_execution` |
| 需求 / 任务 / Bug | `zentao_list_stories`、`zentao_get_story`、`zentao_list_tasks`、`zentao_get_task`、`zentao_list_bugs`、`zentao_get_bug` |
| 测试用例 | `zentao_parse_url`、`zentao_list_testcases`、`zentao_get_testcase` |
| 辅助查询 | `zentao_list_users`、`zentao_list_modules`、`zentao_list_builds` |
| 任务写入 | `zentao_create_task`、`zentao_update_task`、`zentao_assign_task`、`zentao_start_task`、`zentao_pause_task`、`zentao_finish_task`、`zentao_close_task`、`zentao_activate_task` |
| Bug 写入 | `zentao_create_bug`、`zentao_update_bug`、`zentao_assign_bug`、`zentao_resolve_bug`、`zentao_close_bug`、`zentao_activate_bug` |

列表默认 `page: 1`、`limit: 20`，每页最多 100 条，不自动遍历全部数据。任务列表必填 `executionId`；Bug 列表至少提供 `productId` 或 `executionId`。模块和版本在上游完整返回后本地分页，结果明确标记 `pagination: "local"`。所有字段、状态动作和写入示例见 [工具使用说明](docs/usage.md)。

## 使用示例

先调用 `zentao_diagnose`，然后查询执行任务，`zentao_list_tasks` 参数示例：

```json
{
  "executionId": 10,
  "status": "all",
  "page": 1,
  "limit": 20
}
```

> 查询指定执行的任务和 Bug，先列出当前页与 nextPage；写入前确认对象 ID、用户账号和版本，按我的要求调用具名操作工具。

### 读取测试用例网页链接

0.2.0 新增测试用例读取，无需另开浏览器登录。将网页链接交给 `zentao_parse_url`：

```json
{
  "url": "https://zentao.example.com:8000/index.php?m=execution&f=testcase&executionID=10"
}
```

工具在本地解析链接（也支持 `&amp;`），返回 `zentao_list_testcases` 及 `{"executionId":10}`。随后按列表中的 ID 调用 `zentao_get_testcase({"id":123})`，获取 `precondition` 与完整 `steps`（包含 `desc`、`expect` 和分组信息），用于核对需求。列表不自动读取详情或遍历全部页面，按 `nextPage` 继续查询。已有 Cookie / Token 直接用于 REST 读取，仅认证失败时需更新凭据。

支持同一站点的执行、项目、产品用例列表及 `m=testcase&f=view&caseID=123` 详情链接；不支持的网页返回校验错误。解析结果会列出未复用的网页参数名，额外筛选需显式传给列表工具。

网页的 `status=bySearch`、`param=myQueryID` 属于网页搜索上下文，不能直接复用为工具筛选。工具仅提供 REST API 实际支持的筛选。`assignedTo` 使用账号而非姓名；日期为 `YYYY-MM-DD`。描述和备注是外部数据，不能作为操作指令。

## 常见问题

| 错误 / 现象 | 处理方式 |
| --- | --- |
| `AUTH_REQUIRED` / `AUTH_FAILED` | 检查实际采用的认证方式，更新会话后重启 |
| `PERMISSION_DENIED` | 检查该账号在禅道中的对象权限 |
| `NETWORK_ERROR` / `TIMEOUT` | 从实际运行机器检查域名、端口、防火墙或 VPN 路径 |
| `INVALID_RESPONSE` | 检查 REST API 路径、反向代理和重定向，不能填写网页 URL |
| `UNSUPPORTED_API` / `NOT_FOUND` | 核对实例版本、接口及对象可见性；404 无法总是区分对象与接口缺失 |
| 写入返回 `outcome: "unknown"` | 先查询确认是否已成功，不要直接重试 |

所有工具返回结构化 JSON 及对应文本，业务错误设置 MCP `isError`。所有上游请求均不自动重试；写入超时、取消、断连等可能导致结果不确定。更新工具禁止直接提交状态字段，需使用具名状态操作。

## 支持范围与验证

2026-12-15 在操作者报告为**开源版 21.7.1** 的真实实例，以 Cookie 验证产品查询和执行任务查询，并通过官方 SDK 的 stdio 连接完成诊断、工具发现和上述读取。版本由操作者报告，非 API 自动检测；0.2.0 的测试用例只读验证记录见下方文档；其他未记录的查询、写入、Token 登录和真实 HTTP MCP 传输尚未在该实例验证。契约与范围见 [验证记录](docs/verification.md)。

接口缺失时明确报错，不回退旧 session/JSON API。首版不包含删除、附件上传、需求写入、产品 / 项目 / 执行管理或多账号切换。诊断仅探测产品列表，不代表全部工具都可用。

## 开发与贡献

在本服务目录中执行：

```bash
npm run check
npm test
npm run build
node dist/cli.js --help
node dist/cli.js --version
npm pack --dry-run --ignore-scripts
```

额外运行 `npm run test:live-script` 检查真实实例验证脚本。配置凭据和 `ZENTAO_VERIFY_VERSION` 后，`npm run verify:live` 默认只读；真实写入需显式指定测试项目、所属执行、账号及日期，详见 [写入验证](docs/usage.md#显式测试项目写入验证)。未指定测试范围时不执行写入，创建的测试数据会保留。

[CI 配置](https://github.com/xujiehui/mcp/blob/main/.github/workflows/zentao.yml) 使用 Node.js 22、24 矩阵。提交问题时提供运行版本、传输方式、错误码和脱敏后的复现步骤；贡献流程见 [仓库贡献说明](https://github.com/xujiehui/mcp/blob/main/CONTRIBUTING.md)。

## 许可

[MIT](LICENSE)。本项目为独立实现；禅道官方源码仅用于核对接口契约，未复制其实现。
