# 蓝湖配置与存储

[返回 README](../README.md)。所有变量与示例值见 [配置示例](../.env.example)。环境变量优先于 `.env`，可通过 `DOTENV_CONFIG_PATH` 指定配置文件。

默认 HTTP 端口 3336，工具/上游请求时限 30 秒，设计缓存 5 分钟、20 项、128 MiB；429/5xx/网络异常最多额外重试 2 次，尊重 Retry-After。认证失败不自动重试或续期。

原始 JSON 上限 50 MiB，单素材 20 MiB、内联图片 5 MiB。素材默认保留 7 天、512 MiB、最多 2048 条记录；快照保留 30 天、20 份、128 MiB。组件映射最多 1000 条、1 MiB。清缓存不删除持久数据。

默认目录 `.lanhu/assets`、`.lanhu/snapshots`、`.lanhu/components.json`。实际路径会添加登录配置摘要作为命名空间；更换 Cookie 后使用新命名空间，旧数据不会被新配置读取。旧命名空间不自动清理，可由操作者删除对应本机目录。

一个进程使用一个账号，所有连接共享权限。Cookie 仅发送至相应 API 域名，下载端点不附认证头且拒绝重定向。下载使用固定 `Referer: https://lanhuapp.com/web/`，满足图片 CDN 的防盗链校验，不发送具体设计链接。资源只接受 HTTPS 蓝湖域名和已知蓝湖 OSS 桶。错误包含调用编号、失败阶段和建议，不输出 Cookie 或签名 URL。
