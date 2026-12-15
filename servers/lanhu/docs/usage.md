# 蓝湖使用说明

[返回 README](../README.md)。

## 读取流程

推荐顺序：**项目链接 → 设计稿列表 → 元数据 → 上下文与样式 → 截图和素材**。

支持完整项目或详情链接，例如：

```text
https://lanhuapp.com/web/#/item/project/product?tid=TEAM&pid=PROJECT
https://lanhuapp.com/web/#/item/project/detailDetach?tid=TEAM&pid=PROJECT&image_id=DESIGN
```

兼容 `project_id`、`team_id`、`docId` 参数别名。`tid` 可省略，最终权限由蓝湖检查。`image_id` 与 `docId` 同时存在但不同会报错，不猜测目标。添加 `versionId=VERSION` 严格读取该历史版本；未指定则读取最新可访问版本。

工具清单见 [README](../README.md#工具)。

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

## 输出裁剪

`maxTextLength` 用于裁剪规范化文本和部分已识别的文本字段，`textTruncated=true` 表示出现裁剪；它不是所有 `source`、`rawStyle` 原始字符串的统一长度上限，也不是文本脱敏功能。减少输出时可同时选择 `fields`、`format=compact` 并设置整个响应的 `maxBytes`。
