import { chromium } from 'playwright';
import { loadConfig } from '../src/config.js';

// Hosted Ubuntu runners may restrict unprivileged Chromium sandboxes.
// Opt out only when explicitly configured, or when testing as root.
const noSandbox = process.getuid?.() === 0 || process.env.WECOM_DOC_NO_SANDBOX === 'true';
export const testBrowserOptions = {
  headless: true,
  executablePath: process.env.WECOM_DOC_BROWSER_EXECUTABLE || undefined,
  chromiumSandbox: !noSandbox,
};
export const openBrowser = () => chromium.launch(testBrowserOptions);
export function testConfig(profileDir: string) {
  return { ...loadConfig({}), ...testBrowserOptions, noSandbox, profileDir, timeoutMs: 5000 };
}
export const fixture = `<!doctype html><meta charset="utf-8"><title>测试文档</title>
<style>body{margin:0}nav,aside{position:fixed}article{padding:20px}p{min-height:24px}</style>
<nav>工具菜单：分享 编辑 删除</nav><aside>目录导航，不是正文</aside>
<article role="document"><h1>项目说明</h1><p>你好，<strong>企业微信</strong>。</p>
<p>相同段落</p><p>相同段落</p><h2>功能列表</h2>
<ul><li>第一项</li><li>第二项<ul><li>嵌套项</li></ul></li></ul>
<ol start="3"><li>第三项</li></ol>
<table><tr><th>字段</th><th>说明</th></tr><tr><td>名称</td><td>文档</td></tr></table>
<blockquote><p>引用内容</p></blockquote><pre><code>const a = 1;\n\nconsole.log(a);</code></pre>
<p><a href="https://example.com/a(b)">参考资料</a><img src="https://example.com/image.png" alt="流程图"></p>
<p hidden>隐藏正文</p><div role="toolbar">编辑器按钮</div>
</article>`;
