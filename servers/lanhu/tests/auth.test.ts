import { describe, expect, it } from 'vitest';
import { authorizationFromCookie } from '../src/auth.js';
import { redact } from '../src/errors.js';
import { LanhuClient } from '../src/client.js';
import { fixtureConfig, fixtureFetcher, url } from './fixtures.js';

describe('browser API authorization', () => {
  it('uses the complete user_token with an empty Basic password', () => {
    expect(authorizationFromCookie('session=other; user_token=fixture.browser.token; preference=1')).toBe(`Basic ${Buffer.from('fixture.browser.token:').toString('base64')}`);
    expect(authorizationFromCookie('user_token="fixture%2Ebrowser%2Etoken"')).toBe(authorizationFromCookie('user_token=fixture.browser.token'));
  });
  it('does not manufacture credentials from missing, invalid or conflicting tokens', () => {
    for (const cookie of ['', 'session=present', 'user_token=', 'user_token=undefined', 'user_token=null', 'user_token=%zz', 'user_token=%0Ainjected', 'user_token=one; user_token=two']) expect(authorizationFromCookie(cookie)).toBeUndefined();
  });
  it.each([false, true])('binds API Authorization to its own Cookie, override=%s, and keeps storage requests credential-free', async override => {
    const mainToken = 'main-browser-fixture-token', ddsToken = 'dds-browser-fixture-token';
    const config = fixtureConfig('/tmp/lanhu-auth-tests', { LANHU_COOKIE: `session=main; user_token=${mainToken}`, ...(override ? { LANHU_DDS_COOKIE: `session=dds; user_token=${ddsToken}` } : {}) });
    const mock = fixtureFetcher();
    await new LanhuClient(config, mock.fetcher).getDesign(url);
    for (const call of mock.calls) {
      const headers = new Headers(call.init?.headers);
      if (call.url.pathname.startsWith('/api/')) {
        const expected = call.url.hostname === 'dds.lanhuapp.com' && override ? ddsToken : mainToken;
        expect(headers.get('authorization')).toBe(`Basic ${Buffer.from(`${expected}:`).toString('base64')}`);
      } else { expect(headers.has('cookie')).toBe(false); expect(headers.has('authorization')).toBe(false); }
      expect(call.init?.redirect).toBe('error');
    }
  });
  it('omits Authorization when the selected Cookie has no token, including a DDS override', async () => {
    const config = fixtureConfig('/tmp/lanhu-auth-tests', { LANHU_COOKIE: 'user_token=main-browser-fixture-token', LANHU_DDS_COOKIE: 'session=separate-dds-session' });
    const mock = fixtureFetcher(); await new LanhuClient(config, mock.fetcher).getDesign(url);
    expect(new Headers(mock.calls.find(call => call.url.hostname === 'dds.lanhuapp.com')!.init?.headers).has('authorization')).toBe(false);
  });
  it('redacts both derived Basic headers and their encoded payload, including decoded Cookie values', () => {
    const cookie = 'session=fixture-session; user_token=private%2Ebrowser%2Etoken';
    const authorization = authorizationFromCookie(cookie)!;
    expect(redact({ note: authorization, encoded: authorization.slice(6), decoded: 'private.browser.token' }, [cookie])).toEqual({ note: '[REDACTED]', encoded: '[REDACTED]', decoded: '[REDACTED]' });
  });
});
