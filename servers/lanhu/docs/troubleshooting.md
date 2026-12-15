# 蓝湖故障排查

[返回 README](../README.md)。认证和 DDS 问题见 [认证说明](authentication.md)。

## 客户端工具定义异常

若 Cursor 仍显示 `lanhu_get_design_conREDACTED` 或 `[REDACTED]Runs`，公布的正常名称是 `lanhu_get_design_context`，正常字段是 `textRuns`。`lanhu_diagnose` 的 `server.version` 可用于核对实际加载版本：显式 PNG 选择从 `0.1.1` 起支持。SDK 使用 Cursor 客户端标识的全新连接验证不能替代 Cursor 本身的缓存刷新与实际复测。先比较同一连接的原始 HTTP 发现结果与客户端定义；配套托管台的 `scripts/verify-discovery.mjs`（不包含在本仓库）可在 Cursor 所在电脑读取现有 MCP 配置并输出不含凭据的诊断报告。原始定义正常时，可禁用旧连接，以新配置名称添加同一 URL 和 headers，再新建 Agent 会话复验；不能仅凭临时实例通过就认定原连接或 Cursor 已恢复。

## 连接与素材

| 现象 | 检查方式 |
| --- | --- |
| stdio 启动后没有普通文本 | 进程正在等待 MCP 输入；请从客户端连接，日志在 stderr |
| HTTP 端口被占用 | 修改 `LANHU_PORT` 为未占用端口，同步修改客户端 URL；蓝湖默认 3336，企业微信文档默认 3337 |
| 素材下载成功但客户端看不到图片 | 调用 `lanhu_read_asset`，不要将服务器文件路径当作本机路径 |
| Cookie 失效 | 重新登录并从 Network 复制请求头值，更新配置后重启 |
