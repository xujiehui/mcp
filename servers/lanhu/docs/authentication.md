# 蓝湖认证与 DDS 配置

[返回 README](../README.md)。配置在 `servers/lanhu/.env` 或服务进程环境变量中填写，修改后重启服务。

在浏览器登录蓝湖并打开有权限的设计稿，打开开发者工具 **Network → 发往 lanhuapp.com 的 /api/ 请求 → Request Headers → Cookie**。复制完整头值，例如 `name=value; other=value`，填入本机 `.env` 的 `LANHU_COOKIE`，不包含 `Cookie:` 前缀。HttpOnly Cookie 应从网络请求头获取，不能依赖 `document.cookie`。凭据过期后重新获取并重启服务。

从 `0.1.4` 起，主 API 与 DDS API 会从各自使用的 Cookie 中提取 `user_token`，按浏览器方式生成 `Authorization: Basic base64(user_token + ":")`；无需另填 Authorization。所选 Cookie 没有有效且唯一的 `user_token` 时省略此头，不再发送固定的 `undefined` 身份。显式 DDS 覆盖 Cookie 不会借用主 Cookie 的认证头；生成的认证头、编码值和解码后的凭据均参与响应脱敏，存储和图片 CDN 不携带这些认证信息。

从 `0.1.2` 起，DDS 默认复用 `LANHU_COOKIE`，请求固定的 `https://dds.lanhuapp.com/api/dds/image/store_schema_revise`，读取同版本的布局建议。`LANHU_DDS_COOKIE` 是本服务提供的可选覆盖变量，不代表蓝湖必须另发一套 Cookie；留空会复用主 Cookie。只有实际 DDS 请求使用不同凭据时才填写覆盖项。设置 `LANHU_DDS_ENABLED=false` 可完全关闭 DDS 请求。

「设计图转代码数据」使用以下配置（修改后重启服务）：

| 配置 | 行为 |
| --- | --- |
| `LANHU_DDS_ENABLED=true`（默认） | 读取同版本已有 DDS 布局建议，失败时继续读取原始设计 |
| `LANHU_DDS_ENABLED=false` | 不请求 DDS，读取原始设计、样式、预览与素材 |

托管台可在蓝湖服务的「编辑 → 运行配置 → 设计图转代码数据」中直接选择，单独修改开关无需重新填写 Cookie。此开关控制读取；生成数据需在蓝湖上传插件开启「设计图转代码」并上传。开启不保证设计具有 DDS 数据，使用 `lanhu_diagnose` 查看实际状态。

DDS 配置有凭据不等于设计具有可用 DDS 数据；鉴权、权限、版本数据或网络失败会返回实际不可用原因，原始设计读取仍继续，精确几何和样式不会被布局建议覆盖。Cookie 仅发往固定主 API 或 DDS API，原始 JSON、DDS schema 存储及图片 CDN 均不携带 Cookie。

从 `0.1.3` 起，DDS 的业务码 `10011`（“版本数据不存在”）明确报告为 `DDS_VERSION_UNAVAILABLE`，不会误记为通用 `UPSTREAM_ERROR`。`lanhu_diagnose` 的文件探测 `probe.dds` 及元数据/上下文的 `capabilities.dds` 返回 `upstreamCode`、`httpStatus`、失败 `stage` 和处理建议。此时 `ddsConfigured=true` 仍只表示配置了认证凭据；请在蓝湖确认该版本是否有可用 DDS/代码数据，数据可用后强制刷新。服务不会改读其他版本的数据，也不会自动创建或生成 DDS。

`0.1.4` 另记录当前版本的网页代码入口提示：当主接口明确返回 `dds_jump_status=4` 时，`dds.webEntry` 提示需打开插件中的「设计图转代码」开关并重新上传。该提示来自蓝湖网页公开说明，作用域为 `latest-design`；读取历史版本时不套用当前设计的入口状态，也不以入口状态替代实际 DDS 请求。

默认复用通过请求层选择凭据，不改写现有配置的账号隔离标识；升级或切换 `LANHU_DDS_ENABLED` 不会移动已有素材、组件映射和快照。显式更改主 Cookie 或 DDS 覆盖值仍按既有规则切换隔离目录。环境变量优先于 `.env`，可用 `DOTENV_CONFIG_PATH` 指定文件。凭据不要发到聊天或提交到 Git。

## 常见问题

DDS 返回 `DDS_VERSION_UNAVAILABLE` / `10011` 说明所选版本没有可读的 DDS 数据，不能仅据此判断 Cookie 过期。若同时出现 `dds.webEntry.status=4`，按提示在蓝湖上传插件开启「设计图转代码」并重新上传，再读取新版本。关闭 DDS 读取可设置 `LANHU_DDS_ENABLED=false`，原始设计读取仍可用。
