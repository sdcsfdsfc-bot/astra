import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {handle} from '../api/astra.js';
import callback from '../api/auth/google/callback.js';
import {finishGoogleLogin} from '../server/google-auth.js';

const site = 'https://astra.example';
const callbackUrl = site + '/api/auth/google/callback';
const env = {
  SUPABASE_URL: 'https://astra-test.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
};
const authStartUrl = site + '/api/astra?route=auth/google';
const startHeaders = {
  origin: site,
  'content-type': 'application/json',
  'sec-fetch-site': 'same-origin',
  'x-astra-google': 'start',
};

function start(body = {}, headers = {}) {
  return handle(new Request(authStartUrl, {
    method: 'POST',
    headers: {...startHeaders, ...headers},
    body: JSON.stringify(body),
  }), env);
}

function finish(query, cookie) {
  return finishGoogleLogin(new Request(callbackUrl + '?' + new URLSearchParams(query), {
    headers: cookie ? {cookie} : {},
  }), env);
}

test('Google signup starts with a browser-bound PKCE challenge and a fixed callback', async () => {
  const response = await start({note: 'note-one', block: 'block-two', redirect_to: 'https://elsewhere.example'});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const [cookie] = response.headers.getSetCookie();
  const parsed = /^__Host-astra-google-pkce=([A-Za-z0-9_-]{43})\.note-one\.block-two; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/.exec(cookie);
  assert.ok(parsed);
  const {url} = await response.json();
  const authorize = new URL(url);
  assert.equal(authorize.origin, env.SUPABASE_URL);
  assert.equal(authorize.pathname, '/auth/v1/authorize');
  assert.equal(authorize.searchParams.get('provider'), 'google');
  assert.equal(authorize.searchParams.get('redirect_to'), callbackUrl);
  assert.equal(authorize.searchParams.get('code_challenge_method'), 's256');
  assert.equal(authorize.searchParams.get('code_challenge'), createHash('sha256').update(parsed[1]).digest('base64url'));
  assert.ok(!url.includes(parsed[1]));
  assert.notEqual((await start()).headers.get('set-cookie'), cookie);
});

test('Google signup accepts only an Astra login action', async () => {
  assert.equal((await handle(new Request(authStartUrl), env)).status, 405);
  assert.equal((await start({}, {origin: 'https://other.example'})).status, 403);
  assert.equal((await start({}, {'sec-fetch-site': 'cross-site'})).status, 403);
  assert.equal((await start({}, {'x-astra-google': ''})).status, 403);
  assert.equal((await callback.fetch(new Request(callbackUrl, {method: 'POST'}))).status, 405);
});

test('Google callback exchanges a one-time code and redirects to the private bookmark', async t => {
  const initiation = await start({note: 'note-one', block: 'block-two'});
  const [cookie] = initiation.headers.get('set-cookie').split(';');
  const verifier = cookie.split('=')[1].split('.')[0];
  const fetch = t.mock.method(globalThis, 'fetch', async (input, options) => {
    assert.equal(input, env.SUPABASE_URL + '/auth/v1/token?grant_type=pkce');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.get('apikey'), env.SUPABASE_PUBLISHABLE_KEY);
    assert.deepEqual(JSON.parse(options.body), {auth_code: 'provider-code', code_verifier: verifier});
    return Response.json({
      access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600,
      user: {id: 'new-user', email: 'new-user@example.com'},
    });
  });
  const response = await finish({code: 'provider-code', next: 'https://elsewhere.example'}, cookie);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/?note=note-one&block=block-two');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  const cookies = response.headers.getSetCookie();
  assert.match(cookies[0], /^__Host-astra-google-pkce=; Path=\/; Max-Age=0;/);
  assert.match(cookies[1], /^__Host-astra-access=access-token; .*HttpOnly; Secure; SameSite=Lax$/);
  assert.match(cookies[2], /^__Host-astra-refresh=refresh-token; .*HttpOnly; Secure; SameSite=Lax$/);
  assert.equal(await response.text(), '');
});

test('Google callback clears temporary cookies on cancellation and failure', async t => {
  const initiation = await start({note: '//outside.example', block: 'block-two'});
  const [cookie] = initiation.headers.get('set-cookie').split(';');
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({user: {id: 'user'}}));
  const cancelled = await finish({error: 'access_denied', error_description: 'private details'}, cookie);
  assert.equal(cancelled.headers.get('location'), '/?auth=google-cancelled');
  for (const result of [cancelled, await finish({code: 'provider-code'}), await finish({code: 'invalid code'}, cookie)]) {
    assert.equal(result.status, 303);
    const cookies = result.headers.getSetCookie();
    assert.equal(cookies.length, 1);
    assert.match(cookies[0], /^__Host-astra-google-pkce=; Path=\/; Max-Age=0;/);
  }
  assert.equal(fetch.mock.callCount(), 0);
  const invalidSession = await finish({code: 'provider-code'}, cookie);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(invalidSession.headers.get('location'), '/?auth=google-error');
  assert.equal(invalidSession.headers.getSetCookie().length, 1);
});
