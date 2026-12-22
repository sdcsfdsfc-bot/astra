import {createHash, randomBytes} from 'node:crypto';
import {failure, json, readCookie, setCookie, setSession, supabase, supabaseConfig} from './supabase.js';

const PKCE_COOKIE = '__Host-astra-google-pkce';
const CALLBACK_PATH = '/api/auth/google/callback';
const COOKIE_VALUE = /^[A-Za-z0-9._~-]{1,3500}$/;
const NOTE_ID = /^[a-z0-9-]{1,55}$/i;
const BLOCK_ID = /^[a-z0-9-]{1,80}$/i;

function safeId(value, pattern) {
  return typeof value === 'string' && pattern.test(value) ? value : '';
}

export async function startGoogleLogin(request, config, url) {
  if (request.method !== 'POST') return failure(405, '지원하지 않는 요청이에요.');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (request.headers.get('x-astra-google') !== 'start' || (fetchSite && fetchSite !== 'same-origin')) {
    return failure(403, 'Astra에서 다시 시도해 주세요.');
  }
  if (url.protocol !== 'https:') return failure(400, 'HTTPS 주소에서 로그인해 주세요.');

  const input = await request.json();
  const note = safeId(input?.note, NOTE_ID);
  const block = note ? safeId(input?.block, BLOCK_ID) : '';
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorize = new URL('/auth/v1/authorize', config.origin);
  authorize.search = new URLSearchParams({
    provider: 'google',
    redirect_to: new URL(CALLBACK_PATH, url).href,
    code_challenge: challenge,
    code_challenge_method: 's256',
    prompt: 'select_account',
  });
  const response = json({url: authorize.href});
  // Keep the proof and the private bookmark in the initiating browser.
  setCookie(response, PKCE_COOKIE, [verifier, note, block].join('.'), 600);
  return response;
}

export async function finishGoogleLogin(request, env = process.env) {
  if (request.method !== 'GET') return failure(405, '지원하지 않는 요청이에요.');
  const {searchParams} = new URL(request.url);
  const [verifier, note, block] = (readCookie(request, PKCE_COOKIE) || '').split('.');
  const target = new URLSearchParams();
  if (safeId(note, NOTE_ID)) {
    target.set('note', note);
    if (safeId(block, BLOCK_ID)) target.set('block', block);
  }

  function redirect(status) {
    if (status) target.set('auth', status);
    const response = new Response(null, {
      status: 303,
      headers: {
        location: target.size ? '/?' + target.toString() : '/',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      },
    });
    setCookie(response, PKCE_COOKIE, '', 0);
    return response;
  }

  if (searchParams.get('error') === 'access_denied') return redirect('google-cancelled');
  const code = searchParams.get('code');
  if (searchParams.has('error') || !/^[A-Za-z0-9_-]{43}$/.test(verifier)
      || typeof code !== 'string' || !/^[A-Za-z0-9._~-]{1,500}$/.test(code)) {
    return redirect('google-error');
  }
  try {
    const result = await supabase(supabaseConfig(env), '/auth/v1/token?grant_type=pkce', {
      method: 'POST',
      value: {auth_code: code, code_verifier: verifier},
    });
    if (!result.ok) return redirect('google-error');
    const session = await result.json();
    if (!session?.user?.id || !session.user.email
        || typeof session.access_token !== 'string' || !COOKIE_VALUE.test(session.access_token)
        || typeof session.refresh_token !== 'string' || !COOKIE_VALUE.test(session.refresh_token)) {
      return redirect('google-error');
    }
    return setSession(redirect(), session);
  } catch {
    return redirect('google-error');
  }
}
