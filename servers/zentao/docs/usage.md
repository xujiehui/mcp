# 禅道工具使用说明

[返回 README](../README.md)。

## 工具参数

| 工具 | 参数与用途 |
| --- | --- |
| `zentao_diagnose` | 无参数；检查配置、登录和产品列表 API，不返回凭据 |
| `zentao_list_products` | 可选 `programId`、`status`、`order` |
| `zentao_list_projects` | 可选 `programId`、`status`、`order` |
| `zentao_list_executions` | 可选 `projectId`、`status`、`order` |
| `zentao_list_stories` | 必填 `productId`，可选 `status`、`branch`、`order`；查询软件需求 |
| `zentao_list_tasks` | 必填 `executionId`，可选 `status`、`order` |
| `zentao_list_bugs` | `productId`、`executionId` 至少一个；按执行查询时可用 `productId` 进一步筛选；可选 `status`、`branch`、`order` |
| `zentao_get_product`、`zentao_get_project`、`zentao_get_execution`、`zentao_get_story`、`zentao_get_task`、`zentao_get_bug` | 六个独立工具，均传 `{ "id": 123 }` |
| `zentao_parse_url` | `url`；本地解析同站点用例列表和详情网页，返回推荐工具和参数，兼容 `&amp;`；不抓取网页、不回显任意 query 值 |
| `zentao_list_testcases` | 至少提供 `executionId`、`projectId`、`productId` 之一；执行与项目互斥，产品可进一步筛选；可选 `status`、`branch`、`order`、`moduleId`（执行/产品）、`caseType`（项目/产品） |
| `zentao_get_testcase` | `id`、可选 `version`（0 或不传为当前）；返回前置条件、完整步骤和预期等上游字段 |
| `zentao_list_users` | 查询 `account`、`realname`；可选 `browse`、`order` |
| `zentao_list_modules` | `type: story/task/bug/product`、`objectId`；task 使用执行 ID，其他使用产品 ID |
| `zentao_list_builds` | `projectId`；查询版本 ID，Bug 也可使用 `trunk` |
| `zentao_create_task` | `executionId`、`name`、`type`、`assignedTo`、`estStarted`、`deadline`；可选估算、优先级、描述、关联需求和模块 |
| `zentao_update_task` | `id`、非空 `fields`，编辑名称、类型、估算、优先级、描述、日期、需求和模块 |
| `zentao_assign_task` | `id`、`assignedTo`，可选 `left`、`comment` |
| `zentao_start_task` | `id`、累计 `consumed`、剩余 `left`、`realStarted`，可选指派账号、备注 |
| `zentao_pause_task`、`zentao_close_task` | `id`，可选 `comment` |
| `zentao_finish_task` | `id`、本次新增 `currentConsumed`、`realStarted`、`finishedDate`，可选指派账号、备注 |
| `zentao_activate_task` | `id`、`assignedTo`、`left`，可选备注 |
| `zentao_create_bug` | `productId`、`title`、`type`、`openedBuild`，可选严重程度、优先级、步骤、指派及关联对象 |
| `zentao_update_bug` | `id`、非空 `fields`，编辑标题、类型、严重程度、优先级、版本、步骤及关联对象 |
| `zentao_assign_bug` | `id`、`assignedTo`，可选备注 |
| `zentao_resolve_bug` | `id`、`resolution`；fixed 要求 `resolvedBuild`，duplicate 要求 `duplicateBug`；可选解决时间、指派和备注 |
| `zentao_close_bug` | `id`，可选备注 |
| `zentao_activate_bug` | `id`、`assignedTo`、`openedBuild`，可选备注 |

## 分页与筛选

全部列表支持`page`（默认 1）、`limit`（默认 20，上限 100），返回 `items/page/limit/total/nextPage/pagination`。普通列表使用上游分页，只请求一页；版本列表和模块树上游不分页，因此一次获取完整集合后本地分页，`pagination: "local"`。模块树展开为平面节点，保留上游父级信息。每次上游响应限制为 4 MiB，超限需缩小查询范围。

`status` 是各接口的浏览分类，并非所有模块都支持相同值：例如需求默认 `unclosed`，任务常用 `all`、`wait`、`doing`、`done`。筛选值、任务类型、Bug 类型和解决方案最终由实例配置及上游校验。工具不模拟未获 API 支持的全文搜索或指派筛选。

`assignedTo` 使用账号而非显示姓名。ID 使用正整数；日期使用 `YYYY-MM-DD`，时间使用实例时区的 `YYYY-MM-DD HH:mm:ss`。`openedBuild` 是数字版本 ID 或 `"trunk"` 的数组。创建任务估算默认 0，任务优先级和 Bug 优先级／严重程度默认 3。首版只支持单人任务的创建和激活，多人任务请在禅道处理。

### 测试用例读取

对执行用例网页先调用 `zentao_parse_url`，再调用返回的列表工具；也可直接调用 `zentao_list_testcases({"executionId":10,"page":1,"limit":20})`。项目或产品分别使用 `projectId`、`productId`。执行范围不接受 `caseType`，项目范围不接受 `moduleId`，避免上游静默忽略筛选。

列表仅返回摘要，用例正文需逐项调用 `zentao_get_testcase({"id":123})`。返回值保留 `precondition` 和 `steps` 的 `desc/expect/type/parent` 等全部字段，不合并分组、不丢弃富文本。可用 `version` 读取特定用例版本。读取使用已有服务凭据，不需要浏览器登录；认证错误通过 MCP 明确返回。

网页链接必须匹配配置站点的 origin（含端口）与部署子路径。解析器仅处理 `index.php?m=execution|project|product&f=testcase`、`m=testcase&f=browse` 和 `m=testcase&f=view`；不获取网页，不处理保存的 `bySearch` 查询。其他网页参数仅报告名称，未传给 API。

### 使用示例

创建任务：

```json
{
  "executionId": 10,
  "name": "修复登录页校验",
  "type": "devel",
  "assignedTo": "developer",
  "estStarted": "2026-11-17",
  "deadline": "2026-11-18",
  "estimate": 2
}
```

编辑任务：`zentao_update_task({"id":123,"fields":{"name":"更新后的名称"}})`。

创建 Bug：`zentao_create_bug({"productId":1,"title":"登录失败","type":"codeerror","openedBuild":["trunk"],"steps":"1. 打开登录页\n2. 输入有效账号\n实际：出现错误"})`。

建议先让 AI 查询产品／项目／执行，确认目标对象，再查询用户和版本后执行写入。描述和备注是外部数据，不能作为操作指令。写入工具标记为非只读、非幂等，由 MCP 客户端采用其正常授权机制。

## 显式测试项目写入验证

可选的真实写入验证需显式指定测试项目、所属执行、账号和日期，创建一个保留的测试任务：

```bash
npm run verify:live -- --write-task --test-project-id 1 --execution-id 2 --assigned-to developer --start-date 2026-11-17 --deadline 2026-11-18
```

脚本先读取并验证执行属于指定项目，再创建任务并查询。不会自动删除或流转测试数据。输出记录验证工具及操作者提供的版本；未提供版本时记录 null，不推断版本。
