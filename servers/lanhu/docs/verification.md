# 蓝湖接口契约与验证

最后整理：2026-11-28。蓝湖网页 API 为非公开接口，可能变化。本说明区分合成测试、获授权真实样本的实测与尚未验证的能力，不包含私人设计数据或部署信息。

## 接口证据

公开参考实现的固定提交与 MIT 许可见 [来源说明](../THIRD_PARTY_NOTICES.md)。

| 调用 | 请求与返回字段 | 使用方式 |
| --- | --- | --- |
| 主站 `GET /api/project/images` | `project_id`、可选 `team_id`、`dds_status=1`、`position=1`、`show_cb_src=1`、`comment=1`；`data.images` | 获取项目设计列表后本地分页，不猜测未知的上游分页 |
| 主站 `GET /api/project/project_sectors` | `project_id`；`data.sectors` | 分组失败时仅标记分组不可用 |
| 主站 `GET /api/project/image` | `project_id`、`image_id`、可选 `team_id`、`dds_status=1`；`result.versions` | 严格选择版本，读取该版本的 `json_url` 与预览 `url` |
| DDS `GET /api/dds/image/store_schema_revise` | `version_id`；`data.data_resource_url` | 默认复用主 Cookie，可显式覆盖；读取同版本布局建议 |
| JSON、预览和已有导出 | API 返回的 HTTPS 资源地址 | 固定公开 Referer，不携带 Cookie/Authorization，不跟随跳转，流式限制响应大小 |

业务成功码为字符串 `00000`。HTTP 401/403 分别映射认证过期/权限拒绝；HTTP 200 中的业务失败仍报错。`10009` 映射未找到；未知业务码只返回安全代码，不根据上游自由文本猜测权限。只有 DDS 路由的 `10011` 映射为 `DDS_VERSION_UNAVAILABLE`，主 API 同码不套用其语义。仅 429、5xx 和网络异常有限重试。

主 API 与 DDS API 从各自选中的 Cookie 提取 `user_token`，生成浏览器式 `Basic base64(user_token + ":")`。缺少或冲突的令牌不生成 Authorization；DDS 覆盖凭据不借用主账号令牌。下载端点不携带任何认证信息。

最新版本优先使用明确的最新指针；只有缺少指针时使用版本列表首项。指定版本缺失、原始 JSON 缺失或预览缺失均明确报告，不改读其他版本。截图、素材和游标绑定选定版本。

## 格式与支持边界

Figma 使用 `artboard.layers`，Sketch 使用平面或嵌套 `info[]`，Photoshop 使用 `board.layers`。唯一源 ID 保留；缺失或重复 ID 使用确定性 ID 并标记 `revision-only`。父级不明确时不根据位置猜测；跨版本无法可靠匹配时按新增、删除报告。

原始 JSON 是精确值依据。坐标不根据设备倍率猜测缩放；复杂变换、遮罩、未知渐变或阴影保留源参数和限制说明。合成格式测试不能证明每一种真实插件导出均与蓝湖标注面板一致。

提取 Token 与原生变量明确区分。未知主题、别名、组件属性和布局字段不生成虚假值。DDS 仅按唯一精确 ID 关联建议，不覆盖源几何与样式。原生变量主题/别名尚缺真实项目基线，不宣称已完整解析。

## DDS 配置及已知限制

`LANHU_DDS_ENABLED=true`（默认）读取已有 DDS；`false` 完全关闭 DDS 请求。`LANHU_DDS_COOKIE` 可选，留空复用 `LANHU_COOKIE`。开关不改变账号隔离目录，也不会在蓝湖上传插件中生成数据。

真实样本中，原始设计、样式和预览正常，但 DDS 返回 HTTP 200 / `10011`。同一 Cookie 分别使用旧固定认证头、有效浏览器式认证头以及仅 Cookie，响应一致；不能仅由这个错误码唯一推断认证故障。

进一步检查样本主 API，`dds_jump_status=4`。2026-11-27 查阅的公开网页资源 `https://lhcdn.lanhuapp.com/web/js/design-detail.c6cca9ef.js` 对该状态说明为“打开插件中「设计图转代码」开关后上传，可生成整页代码”；网页仅在状态 1 时启用代码入口，并使用所选版本 ID 跳转。该资源 SHA-256 为 `67d9284e38de7949dcd427639b6da92696a200c2d5dd1c74eb87025593d42c28`。仅查阅行为，未执行、引入或再分发网页代码。

当前最新版本明确返回状态 4 时，诊断附加 `dds.webEntry` 与上传插件提示；不把当前设计状态套到历史版本，也不替代真实 DDS 请求。服务不上传设计、不自动生成 DDS、不切换到其他版本。

尚未以真实样本验证重新上传后的 DDS 成功读取，成功路径目前由 Mock API 覆盖。`ddsConfigured=true` 只表示有可用配置凭据，实际可用性看 `probe.dds.available` / `capabilities.dds.available`。

## 自动化检查

在 `servers/lanhu` 执行：

```bash
npm ci
npm run check
npm test
npm run build
node dist/cli.js --version
node dist/cli.js --help
npm pack --dry-run --ignore-scripts
```

公开版本基于 `0.1.4`，发布前在全新工作目录按锁文件安装依赖并运行上述检查。测试包含 7 个文件、71 项用例，使用合成数据、Mock API 和官方 MCP SDK 客户端，覆盖：

- 三类设计格式、样式、隐藏子树、缩放和不支持字段说明。
- 版本选择、业务错误、DDS 降级、主/覆盖凭据隔离及 CDN 不携带凭据。
- 搜索、分页、完整响应字节预算、失效游标、缓存刷新、并发合并与取消。
- 截图与已有素材、PNG/SVG/分段字节、签名刷新、持久性和配额清理。
- 组件映射、快照重启读取、增删改差异及凭据脱敏。
- 官方客户端通过 stdio/本机 HTTP 发现并调用全部 19 个工具，图片/资源内容与 Host/Origin 校验。

GitHub Actions 提供 Node.js 22/24 矩阵，结果以对应提交的实际 CI 状态为准。

## 获授权真实样本与复验

发布前曾使用获授权样本完成列表、诊断、元数据、搜索、上下文、单个/批量样式、指定版本预览、已有文件及节点 PNG/SVG 素材、图片和分段字节读取等验证。完整验收脚本曾在 stdio/HTTP 下成功调用全部 19 个工具，使用隔离临时目录检查组件映射、快照、差异与清理。实际覆盖以样本提供的数据为准；缺少素材或 DDS 不视为该能力验证通过。

尚未完成所有真实导出格式的样式面板逐项对照、原生变量主题/别名、所有客户端兼容性或压力测试。官方 SDK 连接成功不能证明第三方客户端自身的缓存或路由已恢复。

本机在私有 `.env` 填写 `LANHU_COOKIE` 和加引号的 `LANHU_VERIFY_URL`，执行：

```bash
npm run verify:live -- --download
npm run verify:all -- --output reports/full-live.json
```

脚本只读取授权设计；素材、映射、快照和清理使用本机/隔离目录，不编辑云端设计。输出状态与数量，不输出 Cookie、设计文字或签名 URL；报告仍应保留在本机，不提交到公共仓库。
