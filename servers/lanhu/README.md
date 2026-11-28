# 蓝湖 MCP

让 AI 编程客户端读取蓝湖公有云中的授权设计，获取结构化图层、源样式与 CSS、Token、已有截图和素材。包含本机组件映射、快照与版本差异，提供 19 个 MCP 工具；基于 TypeScript、官方 MCP SDK，支持 stdio 和本机 Streamable HTTP。

## 安装与认证

要求 Node.js **22.12+**。先克隆仓库并进入蓝湖目录：

```bash
git clone https://github.com/xujiehui/mcp.git
cd mcp/servers/lanhu
```

安装、配置并启动：

```bash
npm ci
cp .env.example .env
# 编辑 .env，填写 LANHU_COOKIE
npm run build
npm start
```

Windows 使用 `Copy-Item .env.example .env`。默认 stdio 等待 MCP 客户端输入，普通日志仅写入 stderr。

在浏览器登录蓝湖并打开有权限的设计稿，打开开发者工具 **Network → 发往 lanhuapp.com 的 /api/ 请求 → Request Headers → Cookie**。复制完整头值，例如 `name=value; other=value`，填入本机 `.env` 的 `LANHU_COOKIE`，不包含 `Cookie:` 前缀。HttpOnly Cookie 应从网络请求头获取，不能依赖 `document.cookie`。凭据过期后重新获取并重启服务。

从 `0.1.4` 起，主 API 与 DDS API 会从各自使用的 Cookie 中提取 `user_token`，按浏览器方式生成 `Authorization: Basic base64(user_token + ":")`；无需另填 Authorization。所选 Cookie 没有有效且唯一的 `user_token` 时省略此头，不再发送固定的 `undefined` 身份。显式 DDS 覆盖 Cookie 不会借用主 Cookie 的认证头；生成的认证头、编码值和解码后的凭据均参与响应脱敏，存储和图片 CDN 不携带这些认证信息。

从 `0.1.2` 起，DDS 默认复用 `LANHU_COOKIE`，请求固定的 `https://dds.lanhuapp.com/api/dds/image/store_schema_revise`，读取同版本的布局建议。`LANHU_DDS_COOKIE` 是本服务提供的可选覆盖变量，不代表蓝湖必须另发一套 Cookie；留空会复用主 Cookie。只有实际 DDS 请求使用不同凭据时才填写覆盖项。设置 `LANHU_DDS_ENABLED=false` 可完全关闭 DDS 请求。

「设计图转代码数据」使用以下配置（修改后重启服务）：

| 配置 | 行为 |
| --- | --- |
| `LANHU_DDS_ENABLED=true`（默认） | 读取同版本已有 DDS 布局建议，失败时继续读取原始设计 |
| `LANHU_DDS_ENABLED=false` | 不请求 DDS，读取原始设计、样式、预览与素材 |

修改 `.env` 中的 `LANHU_DDS_ENABLED` 并重启即可切换。此开关控制读取；生成数据需在蓝湖上传插件开启「设计图转代码」并上传。开启不保证设计具有 DDS 数据，使用 `lanhu_diagnose` 查看实际状态。

DDS 配置有凭据不等于设计具有可用 DDS 数据；鉴权、权限、版本数据或网络失败会返回实际不可用原因，原始设计读取仍继续，精确几何和样式不会被布局建议覆盖。Cookie 仅发往固定主 API 或 DDS API，原始 JSON、DDS schema 存储及图片 CDN 均不携带 Cookie。

从 `0.1.3` 起，DDS 的业务码 `10011`（“版本数据不存在”）明确报告为 `DDS_VERSION_UNAVAILABLE`，不会误记为通用 `UPSTREAM_ERROR`。`lanhu_diagnose` 的文件探测 `probe.dds` 及元数据/上下文的 `capabilities.dds` 返回 `upstreamCode`、`httpStatus`、失败 `stage` 和处理建议。此时 `ddsConfigured=true` 仍只表示配置了认证凭据；请在蓝湖确认该版本是否有可用 DDS/代码数据，数据可用后强制刷新。服务不会改读其他版本的数据，也不会自动创建或生成 DDS。

`0.1.4` 另记录当前版本的网页代码入口提示：当主接口明确返回 `dds_jump_status=4` 时，`dds.webEntry` 提示需打开插件中的「设计图转代码」开关并重新上传。该提示来自蓝湖网页公开说明，作用域为 `latest-design`；读取历史版本时不套用当前设计的入口状态，也不以入口状态替代实际 DDS 请求。

默认复用通过请求层选择凭据，不改写现有配置的账号隔离标识；升级或切换 `LANHU_DDS_ENABLED` 不会移动已有素材、组件映射和快照。显式更改主 Cookie 或 DDS 覆盖值仍按既有规则切换隔离目录。环境变量优先于 `.env`，可用 `DOTENV_CONFIG_PATH` 指定文件。凭据不要发到聊天或提交到 Git。

## 连接客户端

stdio 示例，将路径替换为本机绝对路径：

```json
{
  "mcpServers": {
    "lanhu": {
      "command": "node",
      "args": ["/absolute/path/mcp/servers/lanhu/dist/cli.js"],
      "env": { "DOTENV_CONFIG_PATH": "/absolute/path/mcp/servers/lanhu/.env" }
    }
  }
}
```

在 `.env` 中使用绝对的素材、组件映射和快照路径，避免客户端工作目录不同导致数据位置变化。Windows 可使用 `C:/work/mcp/servers/lanhu/dist/cli.js`。

本机 HTTP：

```bash
npm start -- --transport http
```

```json
{ "mcpServers": { "lanhu": { "url": "http://127.0.0.1:3336/mcp" } } }
```

HTTP 固定监听 `127.0.0.1`，验证实际端口的 Host 和 Origin，使用无状态 POST JSON。GET/DELETE 返回 405，不提供旧式 SSE。连接关闭会取消该请求处理；不同 POST 之间的取消通知不关联请求。

## 工具与流程

推荐顺序：**项目链接 → 设计稿列表 → 元数据 → 上下文与样式 → 截图和素材**。

支持完整项目或详情链接，例如：

```text
https://lanhuapp.com/web/#/item/project/product?tid=TEAM&pid=PROJECT
https://lanhuapp.com/web/#/item/project/detailDetach?tid=TEAM&pid=PROJECT&image_id=DESIGN
```

兼容 `project_id`、`team_id`、`docId` 参数别名。`tid` 可省略，最终权限由蓝湖检查。`image_id` 与 `docId` 同时存在但不同会报错，不猜测目标。添加 `versionId=VERSION` 严格读取该历史版本；未指定则读取最新可访问版本。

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

设计上下文示例：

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

同一查询传 `nextCursor` 继续；`continuationNodeIds` 用于展开更深图层。默认深度 4、500 节点，上限 50、10000；排除隐藏图层及后代。搜索可通过 `parentId` 分页列出直接子节点。查询工具的 `maxBytes` 限制整个成功 MCP 工具结果，包含文本和结构化数据，默认 256 KiB、范围 4 KiB–1 MiB；自动缩小页面，单项仍超限则报错。

`fields` 按需选择样式，`format: "compact"` 仅保留 CSS、单位和说明；文本默认截断到 2048 字符并标记。目录列表、截图和素材使用各自的数量/下载限额。项目列表每次获取蓝湖返回的完整列表后本地分页，并明确 `pagination: "local"`；不将未知上游分页行为标为已完整遍历。

## 精度与能力边界

适配蓝湖 Figma `artboard`、Sketch `info[]` 和 Photoshop `board` 原始 JSON。原始字段保留在完整样式的 `rawStyle`；DDS 只作为同版本、精确 ID 匹配的布局建议，不覆盖几何和样式。

- 坐标和尺寸保留源单位，CSS 默认 px；rpx 按根画板宽度换算到 750rpx，不按切图倍率或设备名称猜测逻辑尺寸。嵌套坐标未可靠说明时保留源坐标并给出提示，不猜测坐标组合。
- 解析源字体、颜色、边框、圆角、阴影和可明确表达的线性渐变；未知渐变、复杂效果、旋转和变换保留源参数并说明限制，不重复应用到已有边界。
- 原生自动布局只应用支持的显式方向及参数，使用 `cssLayout: "auto"` 启用；`geometryCss` 保留几何 CSS。DDS 建议不自动应用。
- 提取的颜色、字号等 Token 只覆盖实际返回节点，与原生变量区分。原生变量、主题、集合、别名和组件属性只报告源数据；未知变量格式保留原文，不宣称已解析模式或别名。CSS 变量导出仅包含明确的字面量色值与数字。
- 源 ID 唯一时原样使用；缺失或重复时生成确定性 ID，标记 `identityStability: "revision-only"`。不同版本不假定这些节点仍是同一对象，差异按新增、删除报告。
- 只返回已有截图；目标节点缺少快照时报告不可用及可用父级，不替换图片。历史版本没有预览时不使用最新图。
- 素材 `format` 可用已有变体键（如 `base`、`png_xxxhd`），也可用文件格式（如 `png`、`jpeg`、`svg`）。后者选择已有的对应格式素材，并校验实际文件字节；文件预览同样支持显式 `png`。源变体名 `base` 与 PNG 文件编码并不冲突。没有对应的已有格式会返回 `ASSET_UNAVAILABLE`，不转换格式、不在线生成任意节点切图。

素材下载返回本机路径、`id` 和 `lanhu://assets/<id>`。默认资源返回 SVG 文本或 JSON 信息，用 `lanhu_read_asset` 看图片。精确字节可传 `format: "base64"`、`offset`、`length`（默认且最多 65536 原始字节）；逐段解码后拼接，直到 `nextOffset: null`。支持二进制资源的客户端可显式选择 `LANHU_RESOURCE_MODE=blob`。

组件映射传 `mappings: [{"nodeId":"NODE","componentName":"Button","importPath":"@/Button"}]`；`replace: true` 替换当前设计，空数组清空。快照先调用 `lanhu_save_snapshot`，再将返回的 `id` 作为 `lanhu_diff.snapshotId`。设计更新后传 `forceRefresh: true`；旧游标返回 `STALE_CURSOR`。签名刷新不产生虚假变化，图片处理参数仍参与比较。

## 配置与存储

完整变量及默认值见 [.env.example](.env.example)。默认 HTTP 端口 3336，工具/上游请求时限 30 秒，设计缓存 5 分钟、20 项、128 MiB；429/5xx/网络异常最多额外重试 2 次，尊重 Retry-After。认证失败不自动重试或续期。

原始 JSON 上限 50 MiB，单素材 20 MiB、内联图片 5 MiB。素材默认保留 7 天、512 MiB、最多 2048 条记录；快照保留 30 天、20 份、128 MiB。组件映射最多 1000 条、1 MiB。清缓存不删除持久数据。

默认目录 `.lanhu/assets`、`.lanhu/snapshots`、`.lanhu/components.json`。实际路径会添加登录配置摘要作为命名空间；更换 Cookie 后使用新命名空间，旧数据不会被新配置读取。旧命名空间不自动清理，可由操作者删除对应本机目录。

一个进程使用一个账号，所有连接共享权限。Cookie 仅发送至相应 API 域名，下载端点不附认证头且拒绝重定向。下载使用固定 `Referer: https://lanhuapp.com/web/`，满足图片 CDN 的防盗链校验，不发送具体设计链接。资源只接受 HTTPS 蓝湖域名和已知蓝湖 OSS 桶。错误包含调用编号、失败阶段和建议，不输出 Cookie 或签名 URL。

## 托管与验证

本仓库提供独立 stdio/本机 HTTP 服务，可接入支持 stdio 的 MCP 托管平台。构建后使用 `node` 启动 `dist/cli.js`，配置 `LANHU_COOKIE`；素材、组件映射和快照路径应指向平台的持久卷。HTTPS、远程访问鉴权与凭据存储由所用平台配置，本机 HTTP 监听限制见上文。浏览器 Cookie 与客户端访问密钥用途不同。

```bash
npm run check
npm test
npm run build
node dist/cli.js --help
node dist/cli.js --version
npm pack --dry-run --ignore-scripts
# 本机 .env 配置 Cookie 与 LANHU_VERIFY_URL 后运行：
npm run verify:live -- --download
# 全部 19 个工具、stdio/HTTP、持久性和清理，使用隔离临时目录：
npm run verify:all -- --output reports/full-live.json
```

真实验收脚本读取列表、元数据、上下文、样式、变量和截图，保存本机快照并对比；`--download` 额外下载及读取一个已有素材。输出只记录状态和数量，缺少截图或素材会明确标记不可验证。

`.env` 中的完整蓝湖链接必须加引号，例如 `LANHU_VERIFY_URL="https://lanhuapp.com/web/#/item/project/product?pid=PROJECT&tid=TEAM"`，否则 `#` 后的路由会被当作注释。`verify:all` 使用新增配置访问真实项目，启动实际 CLI，并在 stdio/HTTP 两种传输下调用全部 19 个工具；组件映射、快照、下载与过期清理只操作临时目录，结束后删除。脚本还检查已有 SVG/切图、完整字节哈希、可选 blob 资源模式、历史版本差异、重启持久性及 HTTP Host/Origin 校验。仅当样本提供相应数据时才能验证该分支，报告会保留能力缺失和未覆盖说明；JSON/Markdown 报告不包含 Cookie、设计文字或签名 URL。

若 Cursor 仍显示 `lanhu_get_design_conREDACTED` 或 `[REDACTED]Runs`，公布的正常名称是 `lanhu_get_design_context`，正常字段是 `textRuns`。`lanhu_diagnose` 的 `server.version` 可用于核对实际加载版本：显式 PNG 选择从 `0.1.1` 起支持。SDK 使用 Cursor 客户端标识的全新连接验证不能替代 Cursor 本身的缓存刷新与实际复测。先比较同一连接的原始 HTTP 发现结果与客户端定义；可使用 MCP Inspector 或官方 SDK 检查同一连接的 `tools/list` 结果。原始定义正常时，可禁用旧连接，以新配置名称添加同一 URL 和 headers，再新建 Agent 会话复验；不能仅凭临时实例通过就认定原连接或 Cursor 已恢复。

`maxTextLength` 用于裁剪规范化文本和部分已识别的文本字段，`textTruncated=true` 表示出现裁剪；它不是所有 `source`、`rawStyle` 原始字符串的统一长度上限，也不是文本脱敏功能。减少输出时可同时选择 `fields`、`format=compact` 并设置整个响应的 `maxBytes`。

2026-11-26 已使用获授权的真实项目，经云端网关和官方 MCP 客户端验证列表、权限诊断、链接解析、指定版本截图、已有文件素材下载及图片/分段字节读取。自动化仍使用合成数据和 Mock API；上述实测不代表所有导出格式、私有字段或 AI 客户端均已验证，样式精度也尚未逐项对照标注面板。接口证据、覆盖范围和复验方式见 [兼容与验证说明](docs/verification.md)。不支持企业私有部署、分享短链、账号项目发现、Axure 产品文档、在线设计编辑或服务端框架代码生成。

## 许可

[MIT](LICENSE)。参考现有 Moonvy MCP 的协议、缓存和存储组织，蓝湖原始数据使用独立适配器，不使用 Genome 解析器。外部接口参考和许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
