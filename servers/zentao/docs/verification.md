# 接口契约与验证

本服务独立实现 HTTP 客户端与 MCP 工具。接口依据 [easysoft/zentaopms](https://github.com/easysoft/zentaopms) 官方仓库提交 [`394a2c0932fff320b993845deaa24c836d435a15`](https://github.com/easysoft/zentaopms/tree/394a2c0932fff320b993845deaa24c836d435a15) 中的 `config/apiv1.php`、`api/v1/entries/*.php` 和 `framework/api/entry.class.php` 核对。未复制上游实现代码。

## 契约要点

- API 根地址是站点子路径下的 `api.php/v1/`，不是 `/api/v1/`；支持直接发送浏览器 `Cookie`，或使用 `Token` 请求头，不使用 Bearer。
- `POST /tokens` 使用账号密码，返回 `token`；业务响应直接返回对象或含集合字段的对象，不强制解包 `data`。
- 产品、项目、执行、需求、任务、Bug 和用户列表使用 `page/limit`，保留各入口实际支持的筛选项。
- 任务创建是 `POST /executions/:id/tasks`；任务编辑为 `PUT /tasks/:id`；任务指派使用 `/tasks/:id/assignto`，激活使用 `/tasks/:id/active`。
- 完成任务提交新增 `currentConsumed` 及 `realStarted/finishedDate`，不会将其误当作累计工时。
- Bug 创建是 `POST /products/:id/bugs`；Bug 指派使用 `/bugs/:id/assign`，激活使用 `/bugs/:id/active`。
- 模块入口是 `/modules?type=...&id=...`；版本列表使用 `/projects/:id/builds`。这两个上游接口不分页，服务明确标注本地分页。
- 另核对了开源版 [21.7.1 官方标签](https://github.com/easysoft/zentaopms/tree/zentaopms_21.7.1_20250529) 中的登录入口、基础路由会话处理和 `executionbugs.php`：登录返回会话 ID，基础路由通过 PHP 会话读取浏览器 Cookie；`/executions/:id/bugs` 支持分页及 `product/status/branch/order` 筛选。此项为源码契约核对；真实实例验证范围见下文。
- 用例契约另依据 21.7.1 标签的 `executioncases.php`、`projectcases.php`、`testcases.php` 和 `testcase.php` 核对：执行和项目列表集合字段为 `cases`，产品为 `testcases`；详情入口 `/testcases/:id` 接受 `version`，返回前置条件与步骤。项目支持 `caseType`，执行支持 `module`；不将其他范围的筛选强行传入。
- 上游错误常为非 2xx 的 `{ "error": ... }`；兼容 2xx 内 `status/result: "fail"` 的业务错误，不回退旧接口。

## 自动验证

`npm test` 包含官方源码契约对应的路径／字段断言、认证与错误场景，以及通过官方 MCP SDK 真实连接 stdio 和 HTTP 的测试。Cookie 和 Token 模式均验证两个传输的查询、创建、编辑、指派及错误返回；额外验证 Cookie 优先级、过期不回退、请求头校验、脱敏及按执行查询 Bug。构建后 `npm run test:live-script` 另行检查真实实例验证脚本的默认只读行为、测试范围必填、跨项目拒绝、显式创建及脱敏。0.2.0 补充用例三个范围的路径、筛选、分页与集合字段断言，详情字段保留，以及同站点网页链接解析、HTML 分隔符、歧义参数和越界 URL 校验；Cookie / Token × stdio / HTTP 四组客户端均验证链接→列表→详情及无效筛选拒绝。全部使用模拟上游，不消耗真实实例数据。CI 在 Node.js 22、24 上执行类型检查、测试、构建、帮助输出与打包检查。

父工作区的托管 Docker 测试另行构建 runner，启动 `/opt/zentao/dist/cli.js`，通过托管网关验证工具发现与缺配置诊断。它需要可用 Docker，未在单服务 CI 中强制执行。

## 真实实例记录

2026-12-15 在操作者提供的真实实例上完成 Cookie 模式的只读联调，版本由操作者报告为**开源版 21.7.1**，未通过 API 自动检测。未记录站点地址、Cookie 或业务内容。

- HTTPS REST API v1 的产品列表及执行任务列表均返回 HTTP 200、有效 JSON，且无业务错误。
- 在 Node.js 22 容器中，使用官方 MCP SDK 客户端连接实际 `dist/cli.js` 的 stdio 传输，发现 30 个工具。
- `zentao_diagnose` 返回 `ok: true`；`zentao_list_products` 成功分页读取一条；`zentao_list_tasks` 以指定执行、`status: all`、`page: 1`、`limit: 100` 返回 6 条任务、`total: 6`。

此处 0.1.0 记录仅证明上述 Cookie 模式只读调用通过；新增用例验证见下一节。尚未在真实实例验证账号密码换取 Token、未列出的其他查询、写入动作及 HTTP MCP 传输。模拟上游测试和源码核对不能扩大真实实例兼容性声明。`ZENTAO_VERIFY_VERSION` 同样是操作者报告的版本，不是 API 自动检测结果。

默认 `npm run verify:live` 只发现工具、诊断及读取一页产品；账号密码模式会按需获取 Token。可选 `--write-task` 仅在显式测试项目及所属执行中创建任务，保留测试数据，详见 [写入验证](usage.md#显式测试项目写入验证)。写入请求不重试，失败后先查询确认结果。

## 0.2.0 测试用例读取补充验证

2026-12-15 在同一操作者报告为开源版 21.7.1 的实例上，使用现有 Cookie、Node.js 22 与官方 MCP SDK，只读连接候选托管镜像内 `/opt/zentao/dist/cli.js`：

- 服务报告版本 `0.2.0`，工具发现数量为 33；诊断成功。
- 本地解析带 HTML `&amp;` 分隔符的执行用例网页链接，推荐 `zentao_list_testcases`。
- 读取指定执行的一页用例，返回 13 条，`total: 13`、`nextPage: null`。
- 对这 13 条逐项调用 `zentao_get_testcase`，全部成功，均包含 `precondition` 字段；共返回 40 个步骤条目，保留上游描述、预期和分组字段。只核对字段与数量，不记录业务正文、对象 ID 或实例地址。
- 独立托管 Docker 测试通过网关验证 33 个工具及网页链接解析；不使用真实业务凭据。

上述记录限于执行用例列表、详情和本地链接解析；项目、产品用例列表、特定历史版本参数仍为源码契约与模拟测试覆盖，未据此宣称真实实例验证通过。全程无业务写入。
