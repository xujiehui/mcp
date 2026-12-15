# Moonvy MCP

让支持 [Model Context Protocol](https://modelcontextprotocol.io/) 的 AI 编程客户端读取 Moonvy（月维）设计稿，获取结构化图层、CSS、设计变量、已有截图和素材。使用 TypeScript 与官方 MCP SDK，支持 **stdio** 和**本机 Streamable HTTP**。

服务提供设计数据和实现指引，由调用方 AI 结合业务项目生成页面。支持 px/rpx、原生自动布局、组件语义、版本快照与差异读取。

[返回工具目录](../../README.md) · [配置示例](.env.example) · [使用说明](docs/usage.md) · [验证记录](docs/verification.md)

[快速开始](#快速开始) · [配置](#配置) · [连接客户端](#连接客户端) · [工具](#工具) · [使用示例](#使用示例) · [常见问题](#常见问题) · [支持范围与验证](#支持范围与验证) · [开发与贡献](#开发与贡献) · [许可](#许可)

## 快速开始

要求 Node.js **22.12+**、npm，以及有权访问设计的 Moonvy 账号。从源码安装：

```bash
git clone https://github.com/xujiehui/mcp.git
cd mcp/servers/moonvy
npm ci
cp .env.example .env
# 在 .env 中填写 MOONVY_TOKEN，获取方式见下方
npm run build
```

Windows PowerShell 使用 `Copy-Item .env.example .env`。后续命令均在 `servers/moonvy/` 中执行；已克隆仓库可直接进入该目录。

## 配置

在浏览器登录 Moonvy，打开有权访问的项目，在开发者工具 Console 执行：

```js
copy(window.app?.api?.$options?.token)
```

将结果填入 `.env` 的 `MOONVY_TOKEN`。环境变量优先于 `.env`；令牌过期后更新配置并重启服务。

| 环境变量 | 默认值 / 作用 |
| --- | --- |
| `MOONVY_TOKEN` | 空；读取设计需要当前账号的令牌 |
| `MOONVY_PORT` | `3333`；本机 HTTP 端口 |
| `MOONVY_TIMEOUT_MS` | `30000`；请求时限（毫秒） |
| `MOONVY_ASSET_DIR` | `.moonvy/assets`；下载素材目录 |
| `MOONVY_COMPONENT_MAP` | `.moonvy/components.json`；本机组件映射 |
| `MOONVY_SNAPSHOT_DIR` | `.moonvy/snapshots`；本机快照目录 |
| `DOTENV_CONFIG_PATH` | 默认从工作目录读取 `.env`，可指定绝对路径 |

stdio 客户端可能使用不同工作目录，建议将三个数据路径设为绝对路径。缓存、配额、重试及资源模式见 [完整配置](docs/configuration.md)。凭据只在本机或托管台保存，不提交到 Git 或 Issue。

## 连接客户端

### stdio

在支持 `mcpServers` JSON 配置的客户端中添加，替换为本机绝对路径：

```json
{
  "mcpServers": {
    "moonvy": {
      "command": "node",
      "args": [
        "/absolute/path/mcp/servers/moonvy/dist/cli.js"
      ],
      "env": {
        "DOTENV_CONFIG_PATH": "/absolute/path/mcp/servers/moonvy/.env"
      }
    }
  }
}
```

Windows 路径可使用 `C:/work/mcp/servers/moonvy/dist/cli.js`。默认 stdio 等待 MCP 输入，普通日志写入 stderr；通常由客户端启动，无需另开 `npm start`。

### 本机 HTTP

在本服务目录中启动：

```bash
npm start -- --transport http
```

选择 **Streamable HTTP**，配置示例：

```json
{
  "mcpServers": {
    "moonvy": {
      "url": "http://127.0.0.1:3333/mcp"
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
| 启动参数 | `["/opt/moonvy/dist/cli.js"]` |

环境变量：

```json
{
  "MOONVY_TOKEN": "替换为实际令牌",
  "MOONVY_ASSET_DIR": "/workspace/moonvy/assets",
  "MOONVY_COMPONENT_MAP": "/workspace/moonvy/components.json",
  "MOONVY_SNAPSHOT_DIR": "/workspace/moonvy/snapshots"
}
```

创建后保存访问密钥、启动服务，再复制平台生成的客户端连接配置。HTTPS 和客户端 Bearer 认证由托管台提供；上游登录凭据填在服务环境变量中。完整步骤见 [四服务托管配置](https://github.com/xujiehui/mcp/blob/main/docs/hosting.md)。

## 工具

| 工具 | 用途 |
| --- | --- |
| `moonvy_parse_url` | 解析项目、目录、文件 ID，无需登录 |
| `moonvy_list_pages` | 有界遍历目录与设计文件 |
| `moonvy_get_metadata` | 列出画板或读取轻量图层树 |
| `moonvy_search_nodes` | 按名称、文字、类型及父级搜索 |
| `moonvy_get_design_context` | 获取样式树、Token、素材和组件语义 |
| `moonvy_get_node_style` | 获取单节点样式与 CSS |
| `moonvy_get_node_styles` | 批量读取节点样式，逐项返回结果 |
| `moonvy_get_variable_defs` | 共享样式、变量、主题、别名和 CSS/JSON 导出 |
| `moonvy_get_screenshot` | 将已有快照或文件预览作为 MCP 图片返回 |
| `moonvy_download_assets` | 批量下载已有切图、快照与图片填充 |
| `moonvy_read_asset` | 按素材 ID 返回图片、SVG 或分段原始字节 |
| `moonvy_cleanup_assets` | 清理过期、孤立及超配额素材 |
| `moonvy_get_component_map` | 读取节点到代码组件的本机映射 |
| `moonvy_set_component_map` | 保存或替换本机组件映射 |
| `moonvy_save_snapshot` | 持久保存设计版本以便比较 |
| `moonvy_list_snapshots` | 列出当前设计的本机快照 |
| `moonvy_diff` | 分页读取版本变化与增量上下文 |
| `moonvy_diagnose` | 检查运行版本、凭据状态及失败阶段 |
| `moonvy_clear_cache` | 清理设计数据和派生缓存 |

## 使用示例

推荐顺序：**目录 → 文件 → 画板 → 设计上下文 → 截图与素材**。典型链接为 `https://moonvy.com/project/PROJECT/DIRECTORY/FILE`。目录链接先用 `moonvy_list_pages` 选文件，再用 `moonvy_get_metadata` 选画板。

调用 `moonvy_get_design_context`：

```json
{
  "url": "https://moonvy.com/project/PROJECT/DIRECTORY/FILE",
  "nodeId": "4:1224",
  "format": "compact",
  "cssUnit": "px",
  "maxDepth": 4,
  "maxNodes": 500,
  "maxBytes": 262144
}
```

可直接向 AI 提示：

> 读取这个 Moonvy 目录，找到登录页，获取目标画板的设计上下文与截图。继续展开被截断的节点，按当前项目组件和布局习惯实现页面，需要时下载已有图标素材。

- `nextCursor` 继续同一查询；`continuationNodeIds` 用于展开更深图层。设计更新后传 `forceRefresh: true`，旧版本游标会明确报错。
- CSS 默认 px。显式选择 rpx 时按所属画板宽度换算到 750rpx，保留源值和比例；百分比行高与渐变色标不缩放。
- `cssLayout: "auto"` 使用源文件提供的自动布局，保留 `geometryCss` 和原始几何；推断的布局建议有明确标记。
- 截图和素材只使用 Moonvy 已提供的内容。目标无快照时会报告不可用及可用父级，不替换成父级图片。
- 资源默认返回 SVG 文本或 JSON 素材信息；用 `moonvy_read_asset` 查看图片或读取字节，兼容无法处理二进制资源的客户端。

完整参数、分页与样式边界见 [使用说明](docs/usage.md)，环境变量见 [配置说明](docs/configuration.md)。

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| 启动后终端没有输出 | stdio 正在等待 MCP 客户端输入；先连接客户端 |
| 认证失败或项目不可见 | 更新 Token 后重启，确认账号有权访问目标项目；调用 `moonvy_diagnose` |
| 输出被截断或游标失效 | 使用 `nextCursor` / `continuationNodeIds` 继续；设计更新后重新刷新查询 |
| 截图或素材不可用 | 只支持源文件已有内容；核对返回原因及目标节点 |
| 云端下载后本机看不到文件 | 使用 `moonvy_read_asset`，云端路径并非客户端本机路径 |

## 支持范围与验证

Moonvy 使用非公开 API 和 Genome 格式，兼容逻辑集中在适配层。仅访问当前账号授权的项目，不包含在线设计编辑、任意节点重新渲染、格式转换或服务端代码生成。未知样式、遮罩和无法准确转换的约束保留源参数并返回说明，复杂视觉效果应结合截图核对。

自动化使用合成数据、Mock API 和官方 MCP SDK 客户端，不能视为所有私有格式或应用客户端的真实验收。真实项目和独立样式面板的验证方法见 [验证说明](docs/verification.md)。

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

可运行 `npm run verify:baseline -- baselines/synthetic.json --genome baselines/synthetic-genome.json` 验证合成基线。真实项目使用 `npm run verify:live -- <Moonvy链接> --download`；客户端检查使用 `npm run verify:client -- --url <Moonvy链接> --cancel`。线上只读，本机会保存快照或下载素材；完整流程见 [验证说明](docs/verification.md)，代码结构见 [服务贡献说明](CONTRIBUTING.md)。

[CI 配置](https://github.com/xujiehui/mcp/blob/main/.github/workflows/moonvy.yml) 使用 Node.js 22、24 矩阵。提交问题时提供运行版本、传输方式、错误码和脱敏后的复现步骤；贡献流程见 [仓库贡献说明](https://github.com/xujiehui/mcp/blob/main/CONTRIBUTING.md)。

## 许可

[MIT](LICENSE)。本项目为独立实现；解析器参考 [Cc-Zzh1/moonvy-ui-mcp](https://github.com/Cc-Zzh1/moonvy-ui-mcp) 固定提交 `0021b2b1`，设计读取流程参考 [Figma MCP 文档](https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/)。来源及改动见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
