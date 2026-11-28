# 来源与许可

本服务采用 MIT 许可。

## 仓库内 Moonvy MCP

协议传输、MCP 工具组织、诊断、分页、资源存储、本机组件映射及快照实现改编自本仓库 `servers/moonvy`（MIT，Copyright (c) 2026），保留 LICENSE。新增蓝湖 Cookie 认证、API 与原始文档适配器；未使用 Moonvy Genome/vendor 解析器。

## 蓝湖接口与格式参考

以下项目用于查阅非公开 API 路由、请求/响应结构及格式字段。蓝湖 TypeScript 解析器独立实现；未引入其运行时依赖或完整转换器。调研日期：2026-11-26。

- [dsphper/lanhu-mcp](https://github.com/dsphper/lanhu-mcp/tree/46df70298814f645d251d9a8fcbdf4e9746bd358)，提交 `46df70298814f645d251d9a8fcbdf4e9746bd358`，MIT，Copyright (c) 2025 Lanhu MCP Server Contributors。参考 `lanhu_mcp_server.py`、`lanhu_design/normalize.py`、`lanhu_design/service.py`。
- [refinist/lanhu-context-mcp](https://github.com/refinist/lanhu-context-mcp/tree/5aa53c3c73516e6c9305e311c26022816f00ca9b)，提交 `5aa53c3c73516e6c9305e311c26022816f00ca9b`，MIT，Copyright (c) 2026-present, REFINIST。参考 `src/services/lanhu-api.ts`、`src/services/clients.ts`、`src/utils/url-parser.ts`。

上述两项目的 MIT 许可文本均为：

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
