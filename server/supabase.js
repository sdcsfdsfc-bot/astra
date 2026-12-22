const ACCESS_COOKIE = '__Host-astra-access';
const REFRESH_COOKIE = '__Host-astra-refresh';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const JSON_HEADERS = {'cache-control': 'no-store', 'x-content-type-options': 'nosniff'};

export const json = (body, status = 200) => Response.json(body, {
  status,
  headers: JSON_HEADERS,
});

export function streamJson(fragments) {
  const encoder = new TextEncoder();
  function* bytes() {
    for (const fragment of fragments) yield encoder.encode(fragment);
  }
  return new Response(ReadableStream.from(bytes()), {
    headers: {...JSON_HEADERS, 'content-type': 'application/json'},
  });
}

export const failure = (status, error) => json({error}, status);
export const authRequired = () => json({
  code: 'AUTH_REQUIRED',
  error: '로그인해 주세요.',
}, 401);

export function supabaseConfig(env) {
  const origin = new URL(env.SUPABASE_URL).origin;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) || !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) {
    throw new Error('Missing hosted Supabase URL or publishable key.');
  }
  return {origin, key: env.SUPABASE_PUBLISHABLE_KEY};
}

export async function supabase(config, path, {token, method = 'GET', value, headers} = {}) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set('apikey', config.key);
  if (token) requestHeaders.set('authorization', 'Bearer ' + token);
  if (value !== undefined) requestHeaders.set('content-type', 'application/json');
  return fetch(config.origin + path, {
    method,
    headers: requestHeaders,
    body: value === undefined ? undefined : JSON.stringify(value),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
}

export function readCookie(request, name) {
  const prefix = name + '=';
  const cookie = (request.headers.get('cookie') || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(prefix))?.slice(prefix.length);
  return cookie && /^[A-Za-z0-9._~-]{1,3500}$/.test(cookie) ? cookie : null;
}

export function setCookie(response, name, value, seconds) {
  response.headers.append('set-cookie', name + '=' + value
    + '; Path=/; Max-Age=' + seconds + '; HttpOnly; Secure; SameSite=Lax');
}

export function setSession(response, session) {
  setCookie(response, ACCESS_COOKIE, session.access_token, Math.min(Number(session.expires_in) || 3600, SESSION_MAX_AGE));
  setCookie(response, REFRESH_COOKIE, session.refresh_token, SESSION_MAX_AGE);
  return response;
}

function clearSession(response) {
  setCookie(response, ACCESS_COOKIE, '', 0);
  setCookie(response, REFRESH_COOKIE, '', 0);
  return response;
}

export async function getSession(request, config) {
  const token = readCookie(request, ACCESS_COOKIE);
  if (token) {
    const response = await supabase(config, '/auth/v1/user', {token});
    if (response.ok) return {token, user: await response.json()};
    if (![401, 403].includes(response.status)) throw new Error('Supabase could not verify the session.');
  }
  const refreshToken = readCookie(request, REFRESH_COOKIE);
  if (!refreshToken) return null;
  const refreshed = await supabase(config, '/auth/v1/token?grant_type=refresh_token', {
    method: 'POST', value: {refresh_token: refreshToken},
  });
  if (refreshed.status >= 500) throw new Error('Supabase could not refresh the session.');
  if (!refreshed.ok) return null;
  const session = await refreshed.json();
  return {token: session.access_token, user: session.user, rotated: session};
}

export async function authRoute(request, config, action) {
  if (request.method !== 'POST') return failure(405, '지원하지 않는 요청이에요.');
  if (action === 'logout') {
    const session = await getSession(request, config);
    if (session) {
      const response = await supabase(config, '/auth/v1/logout?scope=local', {token: session.token, method: 'POST'});
      if (!response.ok && ![401, 403].includes(response.status)) {
        const retry = failure(502, '로그아웃을 완료할 수 없어요. 다시 시도해 주세요.');
        return session.rotated ? setSession(retry, session.rotated) : retry;
      }
    }
    return clearSession(json({ok: true}));
  }
  const input = await request.json();
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return failure(400, '이메일 주소를 확인해 주세요.');
  }
  if (action === 'code') {
    const response = await supabase(config, '/auth/v1/otp', {
      method: 'POST', value: {email, create_user: false},
    });
    if (response.status === 429) return failure(429, '잠시 기다렸다가 코드를 다시 요청해 주세요.');
    if (response.status >= 500) return failure(502, '인증 메일을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.');
    return json({ok: true});
  }
  if (action !== 'verify') return failure(404, '요청을 찾을 수 없어요.');
  if (typeof input.code !== 'string' || !/^\d{6,10}$/.test(input.code)) {
    return failure(400, '이메일에 있는 숫자 코드를 입력해 주세요.');
  }
  const response = await supabase(config, '/auth/v1/verify', {
    method: 'POST', value: {type: 'email', email, token: input.code},
  });
  if (response.status === 429) return failure(429, '잠시 기다렸다가 다시 로그인해 주세요.');
  if (response.status >= 500) return failure(502, '인증 서비스에 연결할 수 없어요.');
  if (!response.ok) return failure(400, '코드가 만료되었거나 일치하지 않아요.');
  return setSession(json({ok: true}), await response.json());
}
