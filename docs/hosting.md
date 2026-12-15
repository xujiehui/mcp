# MCP 托管配置

本页说明四个服务如何接入配套 MCP 托管台。托管台、网关及 Docker 构建文件需另行部署，**不包含在本开源仓库中**。仅克隆本仓库即可按各服务 README 在本机使用，无需托管台。

以下 `/opt/...` 路径是配套运行镜像的约定，不是本机源码路径。部署方应先将对应服务的构建产物和生产依赖加入镜像；企业微信文档还需要 Chromium、系统运行库及远程扫码控制支持。

[返回工具目录](../README.md)

## 创建服务

在管理台点击「添加服务」，启动方式选择「启动命令」，可执行命令统一填写 `node`，启动参数填写 JSON 数组：

| 服务 | 启动参数 | 登录方式 |
| --- | --- | --- |
| [Moonvy](../servers/moonvy/README.md) | `["/opt/moonvy/dist/cli.js"]` | Moonvy Token |
| [蓝湖](../servers/lanhu/README.md) | `["/opt/lanhu/dist/cli.js"]` | 浏览器请求 Cookie |
| [企业微信文档](../servers/wecom-doc/README.md) | `["/opt/wecom-doc/dist/cli.js"]` | 管理台远程扫码 |
| [禅道](../servers/zentao/README.md) | `["/opt/zentao/dist/cli.js"]` | Cookie、Token 或账号密码 |

使用默认 **stdio** 传输，网关负责转换为远程 Streamable HTTP。启动参数不需要添加 `--transport http`，也无需在服务中配置本机 HTTP 端口。

## 环境变量

环境变量栏填写 JSON 对象，值均为字符串。下面均为占位符，应替换为实际凭据。

### Moonvy

```json
{
  "MOONVY_TOKEN": "替换为实际令牌",
  "MOONVY_ASSET_DIR": "/workspace/moonvy/assets",
  "MOONVY_COMPONENT_MAP": "/workspace/moonvy/components.json",
  "MOONVY_SNAPSHOT_DIR": "/workspace/moonvy/snapshots"
}
```

Token 获取方式见 [Moonvy 配置](../servers/moonvy/README.md#配置)。`/workspace` 是服务的云端持久目录，重启保留；客户端读取已下载资源时使用 `moonvy_read_asset`。

### 蓝湖

```json
{
  "LANHU_COOKIE": "替换为浏览器请求的完整 Cookie 值，不含 Cookie: 前缀",
  "LANHU_DDS_ENABLED": "true",
  "LANHU_ASSET_DIR": "/workspace/lanhu/assets",
  "LANHU_COMPONENT_MAP": "/workspace/lanhu/components.json",
  "LANHU_SNAPSHOT_DIR": "/workspace/lanhu/snapshots"
}
```

DDS 默认复用主 Cookie，只有实际使用不同凭据时才配置 `LANHU_DDS_COOKIE`。托管台「运行配置 → 设计图转代码数据」控制读取已有 DDS，单独修改该开关会保留 Cookie。生成 DDS 需在蓝湖上传插件启用后上传，托管开关不生成数据。详见 [认证与 DDS](../servers/lanhu/docs/authentication.md)。

### 企业微信文档

环境变量使用空对象：

```json
{}
```

平台为该内置命令选择专用浏览器镜像，配置持久登录目录和私有控制通道。服务启动后：

1. 点击「企业微信登录 / 重新扫码」。
2. 在远程画面扫码，确认账号有文档访问及复制权限。
3. 点击「保存并结束」，再从客户端读取文档。

无需企业应用 Secret、导出 Cookie 或本机 `login`。登录态过期后保持服务运行，在管理台重新扫码。登录目录位于 `/workspace/.wecom-doc-mcp/profile`，重启保留，删除服务会清理。详见 [企业微信文档 README](../servers/wecom-doc/README.md#托管台)。

### 禅道

```json
{
  "ZENTAO_BASE_URL": "https://zentao.example.com:8000/",
  "ZENTAO_COOKIE": "替换为完整 Cookie 值，不含 Cookie: 前缀"
}
```

站点地址保留端口和部署子路径，不包含 `index.php?...`。认证优先级是 Cookie、Token、账号密码。使用 Token 时去掉 `ZENTAO_COOKIE`，配置 `ZENTAO_TOKEN`；使用账号密码时去掉 Cookie 和 Token，配置 `ZENTAO_ACCOUNT` 与 `ZENTAO_PASSWORD`。详见 [禅道配置](../servers/zentao/README.md#配置)。

容器必须能访问禅道实际地址；容器内 `localhost` 指向容器自身。内网实例需由部署方提供网络或 VPN 路径。

## 保存并连接客户端

1. 创建服务并保存首次展示的访问密钥。
2. 点击「启动服务」，等待显示「运行中」；失败时查看日志。
3. 打开「查看连接配置」，将生成的配置复制到支持 Streamable HTTP 和自定义请求头的客户端。

通用客户端配置如下，地址和访问密钥均由实际托管台提供：

```json
{
  "mcpServers": {
    "my-mcp": {
      "url": "https://mcp.example.com/mcp/替换为服务ID",
      "headers": {
        "Authorization": "Bearer 替换为托管台生成的访问密钥"
      }
    }
  }
}
```

客户端使用的是**托管台访问密钥**；Moonvy Token、蓝湖 Cookie、禅道凭据填在服务环境变量中。企业微信登录态保存在专用目录中。各服务实例的连接共享该实例的上游账号权限。

## 修改与排障

| 情况 | 处理方式 |
| --- | --- |
| 更新 Cookie / Token | 编辑服务，勾选「替换全部环境变量」并填写全部变量，保存后重启对应服务 |
| 密钥遗失 | 在连接配置中重置访问密钥，再更新客户端；旧密钥失效 |
| `Cannot find module /opt/.../dist/cli.js` | 镜像未包含服务，先由部署方构建对应镜像，再重启服务加载新镜像 |
| 客户端 401 | 检查托管台访问密钥及 Authorization 头；不要替换为上游 Cookie |
| 工具返回认证失败 | 检查上游账号和登录态，更新服务配置或重新扫码 |
| 网络错误或超时 | 从运行容器核对目标域名、端口、代理、防火墙及内网路径 |
| 云端素材无法在本机路径打开 | 使用 `moonvy_read_asset` / `lanhu_read_asset` 读取 |
| 企业微信更新后仍使用旧提取器 | 部署方重建专用镜像，再重启对应服务；刷新客户端不会更新容器代码 |

连接后先调用 `moonvy_diagnose`、`lanhu_diagnose`、`wecom_status` 或 `zentao_diagnose`；企业微信状态只反映历史观察，需实际读取文档验证权限。禅道诊断只检查产品列表，不能代替其他接口验证。
