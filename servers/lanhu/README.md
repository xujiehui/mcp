# 蓝湖 MCP

让 MCP 客户端读取蓝湖公有云中的授权设计，获取结构化图层、源样式、CSS、Token、已有截图和素材。支持本机组件映射、快照与版本差异，提供 **19 个工具**，基于 TypeScript 与官方 MCP SDK，支持 stdio 和本机 Streamable HTTP。

[返回工具目录](../../README.md) · [配置示例](.env.example) · [使用说明](docs/usage.md) · [验证记录](docs/verification.md)

[快速开始](#快速开始) · [配置](#配置) · [连接客户端](#连接客户端) · [工具](#工具) · [使用示例](#使用示例) · [常见问题](#常见问题) · [支持范围与验证](#支持范围与验证) · [开发与贡献](#开发与贡献) · [许可](#许可)

## 快速开始

要求 Node.js **22.12+**、npm，以及有权访问设计的蓝湖账号。从源码安装：

```bash
git clone https://github.com/xujiehui/mcp.git
cd mcp/servers/lanhu
npm ci
cp .env.example .env
# 在 .env 中填写 LANHU_COOKIE，获取方式见下方
npm run build
```

Windows PowerShell 使用 `Copy-Item .env.example .env`。后续命令均在 `servers/lanhu/` 中执行；已克隆仓库可直接进入该目录。

## 配置

登录蓝湖并打开有权限的设计稿，在开发者工具 **Network → 发往 lanhuapp.com 的 /api/ 请求 → Request Headers → Cookie** 复制完整头值，填入 `.env` 的 `LANHU_COOKIE`，不包含 `Cookie:` 前缀。HttpOnly Cookie 应从请求头获取。过期后重新获取并重启服务。

| 环境变量 | 默认值 / 作用 |
| --- | --- |
| `LANHU_COOKIE` | 空；浏览器已登录请求的 Cookie 头值 |
| `LANHU_DDS_ENABLED` | `true`；读取同版本已有 DDS 布局建议 |
| `LANHU_DDS_COOKIE` | 空；可选覆盖项，留空复用主 Cookie |
| `LANHU_PORT` | `3336`；本机 HTTP 端口 |
| `LANHU_ASSET_DIR` | `.lanhu/assets`；素材目录 |
| `LANHU_COMPONENT_MAP` | `.lanhu/components.json`；本机组件映射 |
| `LANHU_SNAPSHOT_DIR` | `.lanhu/snapshots`；本机快照目录 |
| `DOTENV_CONFIG_PATH` | 默认从工作目录读取 `.env`，可指定绝对路径 |

环境变量优先于 `.env`。建议为数据目录使用绝对路径；实际路径按登录配置添加隔离命名空间。凭据不提交到 Git 或 Issue。完整配置、配额和重试见 [配置与存储](docs/configuration.md)。

DDS 失败不阻断原始设计读取。开关只控制读取已有建议，生成数据需在蓝湖上传插件开启「设计图转代码」并上传；开启不保证当前版本存在 DDS。认证头生成、覆盖优先级和版本错误说明见 [认证与 DDS](docs/authentication.md)。

## 连接客户端

### stdio

在支持 `mcpServers` JSON 配置的客户端中添加，替换为本机绝对路径：

```json
{
  "mcpServers": {
    "lanhu": {
      "command": "node",
      "args": [
        "/absolute/path/mcp/servers/lanhu/dist/cli.js"
      ],
      "env": {
        "DOTENV_CONFIG_PATH": "/absolute/path/mcp/servers/lanhu/.env"
      }
    }
  }
}
```

Windows 路径可使用 `C:/work/mcp/servers/lanhu/dist/cli.js`。默认 stdio 等待 MCP 输入，普通日志写入 stderr；通常由客户端启动，无需另开 `npm start`。

### 本机 HTTP

在本服务目录中启动：

```bash
npm start -- --transport http
```

选择 **Streamable HTTP**，配置示例：

```json
{
  "mcpServers": {
    "lanhu": {
      "url": "http://127.0.0.1:3336/mcp"
    }
  }
}
```

HTTP 仅监听 `127.0.0.1`，验证 Host 与浏览器 Origin，使用无状态 POST JSON，不提供旧式 SSE。不同客户端的配置格式可能不同，以其 Streamable HTTP 配置要求为准。

蓝湖与企业微信文档默认均使用 `3336`；同时运行本机 HTTP 时，为其中一个服务修改 `LANHU_PORT`（如 `3337`），并同步修改客户端 URL。stdio 和独立托管容器不受此端口冲突影响。

### 托管台

配套托管台需另行部署，并在运行镜像中包含本服务。添加服务时选择「启动命令」：

| 字段 | 内容 |
| --- | --- |
| 可执行命令 | `node` |
| 启动参数 | `["/opt/lanhu/dist/cli.js"]` |

环境变量：

```json
{
  "LANHU_COOKIE": "替换为完整 Cookie 头值，不含 Cookie: 前缀",
  "LANHU_DDS_ENABLED": "true",
  "LANHU_ASSET_DIR": "/workspace/lanhu/assets",
  "LANHU_COMPONENT_MAP": "/workspace/lanhu/components.json",
  "LANHU_SNAPSHOT_DIR": "/workspace/lanhu/snapshots"
}
```

托管台的「运行配置 → 设计图转代码数据」可切换 DDS 读取，单独修改该开关会保留现有 Cookie。

创建后保存访问密钥、启动服务，再复制平台生成的客户端连接配置。HTTPS 和客户端 Bearer 认证由托管台提供；上游登录凭据填在服务环境变量中。完整步骤见 [四服务托管配置](https://github.com/xujiehui/mcp/blob/main/docs/hosting.md)。

## 工具

| 工具 | 用途 |
| --- | --- |
| `lanhu_parse_url` | 无认证解析项目、设计、团队和版本 ID |
| `lanhu_diagnose` | 配置状态、版本、调用编号、耗时和可选只读权限探测 |
| `lanhu_list_pages` | 项目设计列表与分组，支持本地分页及 API 请求预算 |
| `lanhu_get_metadata` | 根画板或轻量图层子树 |
| `lanhu_search_nodes` | 按名称、文字、类型搜索，支持子树、直接父级及分页 |
| `lanhu_get_design_context` | 样式树、提取 Token、素材引用和组件映射 |
| `lanhu_get_node_style` | 单节点源样式与 CSS |
| `lanhu_get_node_styles` | 最多 100 个节点逐项读取样式 |
| `lanhu_get_variable_defs` | 提取 Token、原生变量源数据、JSON/有限 CSS 导出 |
| `lanhu_get_screenshot` | 已有节点快照或对应版本的文件预览 |
| `lanhu_download_assets` | 最多 20 个已有素材，逐项报告成功或失败 |
| `lanhu_read_asset` | 根据下载 ID 读取图片、SVG 或分段原始字节 |
| `lanhu_cleanup_assets` | 清理过期记录、孤立内容及超配额的旧素材 |
| `lanhu_get_component_map` | 读取当前设计的本机组件映射 |
| `lanhu_set_component_map` | 保存或替换本机组件映射 |
| `lanhu_save_snapshot` | 保存当前设计的本机快照 |
| `lanhu_list_snapshots` | 列出本机保留快照 |
| `lanhu_diff` | 与快照比较并分页返回增量上下文 |
| `lanhu_clear_cache` | 清理设计和派生缓存 |

## 使用示例

推荐顺序：**项目链接 → 设计稿列表 → 元数据 → 上下文与样式 → 截图和素材**。调用 `lanhu_get_design_context` 的参数示例：

```json
{
  "url": "https://lanhuapp.com/web/#/item/project/detailDetach?tid=TEAM&pid=PROJECT&image_id=DESIGN",
  "format": "compact",
  "cssUnit": "px",
  "maxDepth": 4,
  "maxNodes": 500,
  "maxBytes": 262144
}
```

> 读取这个蓝湖链接，找到目标画板，获取设计上下文和截图；按 nextCursor 分页，需要时读取已有素材，结合当前项目组件实现页面。

支持 `versionId=VERSION` 选择历史版本。分页、单位换算、源样式、组件映射和素材字节读取见 [使用说明](docs/usage.md)。`.env` 中的蓝湖链接含 `#` 时必须用引号包裹完整 URL，例如 `LANHU_VERIFY_URL="https://lanhuapp.com/web/#/item/project/product?pid=PROJECT&tid=TEAM"`。

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| Cookie 过期或权限不足 | 重新登录、检查项目权限，更新 Cookie 并重启；调用 `lanhu_diagnose` 探测 |
| DDS 返回 `10011` | 当前版本数据不可用；结合 `dds.webEntry` 检查上传插件开关，详见认证说明 |
| 设计数据陈旧或游标失效 | 使用 `forceRefresh: true` 重新读取，勿复用旧版本游标 |
| 下载成功但本机看不到文件 | 调用 `lanhu_read_asset`，托管路径位于服务器 |
| 客户端显示被改写的工具名或字段 | 比较实际连接的原始工具定义后再重建客户端连接，详见故障排查 |

完整操作见 [故障排查](docs/troubleshooting.md)。

## 支持范围与验证

支持蓝湖 Figma、Sketch、Photoshop 原始数据适配，CSS 默认 px，可显式选择 rpx。复杂变换、遮罩和未知变量保留源参数；DDS 只提供同版本、精确 ID 匹配的建议，不覆盖源几何与样式。不支持私有部署、分享短链、账号项目发现、Axure 文档、在线编辑或服务端框架代码生成。

真实 Figma 样本已通过 stdio/HTTP 全部 19 个工具、素材字节重组和持久性验证；其他格式、原生变量/自动布局、DDS 成功读取和逐项样式面板精度仍有未覆盖范围。后续 DDS 专项实测仍返回版本数据不可用。官方 SDK 通过也不等于所有 AI 客户端已验证。分日期、版本及覆盖范围见 [验证记录](docs/verification.md)。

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

本机配置 Cookie 和带引号的 `LANHU_VERIFY_URL` 后，运行 `npm run verify:live -- --download`；完整双传输验证使用 `npm run verify:all -- --output reports/full-live.json`。真实项目在线只读；完整脚本在隔离临时目录中测试组件映射、快照和素材清理，报告保留样本缺失及未覆盖说明。详见 [验证说明](docs/verification.md)。

[CI 配置](https://github.com/xujiehui/mcp/blob/main/.github/workflows/lanhu.yml) 使用 Node.js 22、24 矩阵。提交问题时提供运行版本、传输方式、错误码和脱敏后的复现步骤；贡献流程见 [仓库贡献说明](https://github.com/xujiehui/mcp/blob/main/CONTRIBUTING.md)。

## 许可

[MIT](LICENSE)。本项目为独立实现；参考 Moonvy MCP 的协议、缓存和存储组织，蓝湖使用独立适配器，不使用 Genome 解析器。外部接口参考和许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
