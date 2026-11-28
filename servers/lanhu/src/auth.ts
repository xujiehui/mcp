/** Match browser Basic authentication using only the selected API Cookie. */
export function authorizationFromCookie(cookie: string): string | undefined {
  const values = new Set(cookie.split(';').flatMap(pair => {
    const separator = pair.indexOf('=');
    return separator >= 0 && pair.slice(0, separator).trim() === 'user_token'
      ? [pair.slice(separator + 1).trim()] : [];
  }));
  // Do not guess between sessions when a Cookie header has conflicting tokens.
  if (values.size !== 1) return undefined;
  let token = [...values][0];
  try { token = decodeURIComponent(token); } catch { return undefined; }
  if (token.startsWith('"') && token.endsWith('"')) token = token.slice(1, -1);
  if (!token || token === 'undefined' || token === 'null' || /[\r\n\0]/.test(token)) return undefined;
  return `Basic ${Buffer.from(`${token}:`, 'utf8').toString('base64')}`;
}
