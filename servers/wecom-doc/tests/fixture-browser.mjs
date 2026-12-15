// Test-only launch adapter. Production has no fixture URL or authentication bypass.
import { launchProfile } from '../dist/browser.js';
export const fixtureUrl = 'https://doc.weixin.qq.com/doc/fixture';
export const fixtureText = Array.from({ length: 30 }, (_, i) => `第${i}段：` + '普通文档正文😀'.repeat(30)).join('\n\n');
export async function fixtureLaunch(config) {
  const context = await launchProfile(config);
  await context.route('https://doc.weixin.qq.com/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/network-error')) { await route.abort('failed'); return; }
    if (path.endsWith('/slow')) return; // The reader closes the page on cancellation/timeout.
    const meloHtml = fixtureText.split('\n\n').map(text => `<p>${text}</p>`).join('');
    const body = path.endsWith('/melo') ? `<canvas class="melo-page-main-view"></canvas><nav>不是正文</nav><script>
      window.clientVars={title:'画布分页测试',collab_client_vars:{isChunked:false}};
      window.pad={editor:{isMeloEditor:true,isRenderFinish:true,isEditFeatureLoaded:true,isCopyable:()=>true,
        _state:{_dataEngine:{getIsChunkLoading:()=>false},getTextStream:()=>({getLength:()=>${fixtureText.length},validRange:()=>({gcpBegin:0,len:${fixtureText.length}})})},
        getCopyContent:()=>({html:${JSON.stringify(meloHtml)},plain:${JSON.stringify(fixtureText)}})}};
      </script>` : path.endsWith('/login') ? '<p>请先登录，扫码登录</p>'
      : path.endsWith('/denied') ? '<p>你没有权限，请申请权限</p>'
      : path.endsWith('/canvas') ? '<canvas width="400" height="400"></canvas>'
      : `<title>MCP 测试文档</title><article role="document">${fixtureText.split('\n\n').map((text, i) => `<p id="paragraph-${i}">${text}</p>`).join('')}</article>`;
    await route.fulfill({ contentType: 'text/html; charset=utf-8', body });
  });
  return context;
}
