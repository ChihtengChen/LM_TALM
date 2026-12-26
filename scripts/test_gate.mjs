// 伺服器端閘門（functions/）：node --experimental-strip-types --test scripts/test_gate.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/_middleware.js';
import { onRequestPost } from '../functions/api/session.js';
import { onRequestGet as logout } from '../functions/api/logout.js';
import { isPublicPath, safeNextPath } from '../functions/lib/paths.js';
import { evaluate, taipeiToday, resetRosterCache } from '../functions/lib/roster.js';
import { resetJwksCache } from '../functions/lib/jwt.js';
import fs from 'node:fs';
import { windowStatus, taipeiToday as clientToday } from '../src/lib/accessWindow.ts';

const PUBLIC_PATHS = eval(/PUBLIC_PATHS = (\[[^\]]*\])/.exec(fs.readFileSync(new URL('../src/lib/paths.ts', import.meta.url), 'utf8'))[1]);
const O = 'https://lm.ctone.com.tw';
const ENV = { SUPABASE_URL: 'https://db.example', SUPABASE_ANON_KEY: 'anon' };
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1', alg: 'ES256' };
const b64 = (x) => Buffer.from(x).toString('base64url');
async function token(claims = {}) {
  const body = `${b64(JSON.stringify({ alg: 'ES256', kid: 'k1' }))}.${b64(JSON.stringify({
    sub: 'u1', email: 'A@x.tw', aud: 'authenticated', iss: 'https://db.example/auth/v1',
    exp: Math.floor(Date.now() / 1000) + 3600, ...claims }))}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(body));
  return `${body}.${b64(new Uint8Array(sig))}`;
}
async function hit(path, { tok, rows = [], rosterStatus = 200, jwksStatus = 200, nav = true, type = 'text/html' } = {}) {
  resetRosterCache(); resetJwksCache();
  const calls = []; let served = false; const real = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    calls.push([String(u), init]);
    if (String(u).includes('jwks')) return new Response(JSON.stringify({ keys: [jwk] }), { status: jwksStatus });
    return new Response(JSON.stringify(rows), { status: rosterStatus });
  };
  try {
    const headers = { Accept: nav ? 'text/html' : 'image/*' };
    if (tok) headers.Cookie = `sb_at=${tok}`;
    const res = await onRequest({ request: new Request(O + path, { headers }), env: ENV,
      next: async () => { served = true; return new Response('SECRET', { headers: { 'Content-Type': type, 'Cache-Control': 'public' } }); } });
    return { res, served, calls, text: await res.text() };
  } finally { globalThis.fetch = real; }
}
const ACTIVE = [{ active: true, access_from: null, access_until: null }];

test('未登入：頁面導向登入頁，檔案回 401，內容都沒有送出', async () => {
  for (const p of ['/', '/ch/04/', '/part/1/', '/quiz/', '/usage/', '/cert/', '/login/index.html', '/Login/', '/auth/', '/casesx/', '/cases/..%2Fch/01/', '/cases/%2e%2e%2fch/01/']) {
    const r = await hit(p);
    assert.equal(r.res.status, 302, p); assert.equal(r.served, false, p);
    assert.equal(r.res.headers.get('Location'), `/login/?next=${encodeURIComponent(p)}`);
  }
  const f = await hit('/assets/ch04/podcast.mp3', { nav: false });
  assert.equal(f.res.status, 401); assert.equal(f.served, false);
});
test('公開路徑：案例篇、勘誤、KSA、登入流程與打包後的 CSS／JS，且與前端清單一致', () => {
  for (const p of PUBLIC_PATHS) assert.ok(isPublicPath(`/${p}`), p);
  for (const p of ['/cases/01/', '/cases/media/image2.jpeg', '/errata/lm3-exercise-errata.pdf', '/auth/callback/', '/_astro/a.css']) assert.ok(isPublicPath(p), p);
  for (const p of ['/', '/index.html', '/figures/ch13.svg', '/ch/13/', '/loginx', '/_astro', '/cases//x']) assert.ok(!isPublicPath(p), p);
});
test('在名單且在期間內：看得到內容，且不進共用快取', async () => {
  const tok = await token(); const r = await hit('/ch/04/', { tok, rows: ACTIVE });
  assert.equal(r.res.status, 200); assert.equal(r.text, 'SECRET');
  assert.match(r.res.headers.get('Cache-Control'), /no-store/);
  const q = r.calls.find(([u]) => u.includes('/lm_allowed_teachers'));
  assert.ok(q[0].includes('email=eq.a%40x.tw')); assert.equal(q[1].headers.Authorization, `Bearer ${tok}`);
  const img = await hit('/assets/ch04/fig1.svg', { tok, rows: ACTIVE, nav: false, type: 'image/svg+xml' });
  assert.match(img.res.headers.get('Cache-Control'), /^private/);
});
test('不在名單、已停權：403 說明頁，沒有送出內容', async () => {
  for (const rows of [[], [{ active: false }]]) {
    const r = await hit('/ch/04/', { tok: await token(), rows });
    assert.equal(r.res.status, 403); assert.equal(r.served, false); assert.match(r.text, /尚未開通/);
  }
});
test('到期：看不到內容，顯示續約聯絡方式', async () => {
  const r = await hit('/', { tok: await token(), rows: [{ active: true, access_from: null, access_until: '2020-01-31' }] });
  assert.equal(r.res.status, 403); assert.equal(r.served, false);
  assert.match(r.text, /2020\/01\/31 到期/); assert.match(r.text, /續約請洽/); assert.match(r.text, /service@ctone\.com\.tw/);
  const f = await hit('/assets/ch04/fig1.svg', { tok: await token(), nav: false, rows: [{ active: true, access_until: '2020-01-31' }] });
  assert.equal(f.res.status, 403); assert.equal(f.served, false);
});
test('查不動就 503，絕不放行', async () => {
  for (const o of [{ rosterStatus: 500 }, { rosterStatus: 401 }, { jwksStatus: 500 }]) {
    const r = await hit('/ch/04/', { tok: await token(), rows: ACTIVE, ...o });
    assert.equal(r.res.status, 503); assert.equal(r.served, false);
  }
});
test('偽造、過期、別的專案的 token 都當成未登入', async () => {
  const t = await token();
  const p = t.split('.'); const forged = `${p[0]}.${b64(JSON.stringify({ sub: 'x', email: 'a@x.tw', aud: 'authenticated', iss: 'https://db.example/auth/v1', exp: 9999999999 }))}.${p[2]}`;
  for (const tok of ['garbage', forged, await token({ exp: 1 }), await token({ iss: 'https://other/auth/v1' })]) {
    const r = await hit('/ch/04/', { tok, rows: ACTIVE });
    assert.equal(r.res.status, 302); assert.equal(r.served, false);
  }
});
test('日期規則與前端一致：起迄兩端都含當天', () => {
  for (const [f, u] of [[null, null], ['2026-12-25', null], [null, '2026-12-25'], ['2026-12-24', '2026-12-26']])
    for (const d of ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'])
      assert.equal(evaluate({ active: true, access_from: f, access_until: u }, d).status, windowStatus({ access_from: f, access_until: u }, d).status, `${f} ${u} ${d}`);
  for (const ms of [Date.UTC(2026, 11, 31, 15, 59), Date.UTC(2026, 11, 31, 16, 0)]) assert.equal(taipeiToday(ms), clientToday(ms));
});
test('登入後只能回本站頁面', () => {
  assert.equal(safeNextPath('/ch/04/?a=1'), '/ch/04/?a=1');
  for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', '/login/', '/api/logout', '/auth/callback/', '/.//evil.com', null]) assert.equal(safeNextPath(bad), '/', String(bad));
});
test('換 cookie 要同源；登出會清 cookie 並回登入頁', async () => {
  const post = (origin, tok) => onRequestPost({ env: ENV, request: new Request(`${O}/api/session`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ access_token: tok, next: '/ch/04/' }) }) });
  assert.equal((await post('https://evil.com', 'x')).status, 403);
  const real = globalThis.fetch; resetJwksCache();
  globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] }));
  try {
    const r = await post(O, await token());
    assert.equal(r.status, 200); assert.equal((await r.json()).redirect, '/ch/04/');
    assert.match(r.headers.get('Set-Cookie'), /HttpOnly; Secure; SameSite=Lax/);
  } finally { globalThis.fetch = real; }
  const o = logout(); assert.equal(o.headers.get('Location'), '/login/?logout=1'); assert.match(o.headers.get('Set-Cookie'), /Max-Age=0/);
});
test('影片通行證：只發本站影片，簽章可驗證，缺金鑰回 503', async () => {
  const { onRequestGet } = await import('../functions/api/video-token.js');
  const { default: data } = await import('../src/data/videos.json', { with: { type: 'json' } });
  const rsa = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const env = { STREAM_KEY_ID: 'kid1', STREAM_JWK: Buffer.from(JSON.stringify(await crypto.subtle.exportKey('jwk', rsa.privateKey))).toString('base64') };
  const get = (v, e = env) => onRequestGet({ env: e, request: new Request(`${O}/api/video-token?v=${v}`) });
  const uid = data.chapters.CH01.main.uid; const r = await get(uid); assert.equal(r.status, 200);
  const [h, p, s] = (await r.json()).token.split('.');
  assert.ok(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', rsa.publicKey, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${p}`)));
  const c = JSON.parse(Buffer.from(p, 'base64url')); assert.equal(c.sub, uid); assert.equal(c.kid, 'kid1'); assert.ok(c.exp > Date.now() / 1000 + 3600);
  assert.equal((await get('b07c3dab746a5971a9217b14e1d59498')).status, 404);  // 成功營的影片
  assert.equal((await get('')).status, 404);
  assert.equal((await get(uid, {})).status, 503);
  assert.ok(!isPublicPath('/api/video-token'));
});
test('不經過閘門的路徑（_routes.json）只能是公開檔案', async () => {
  const { readFile } = await import('node:fs/promises');
  const r = JSON.parse(await readFile(new URL('../public/_routes.json', import.meta.url), 'utf8'));
  assert.deepEqual(r.include, ['/*']);
  assert.ok(r.exclude.length > 0);
  for (const p of r.exclude) {
    assert.notEqual(p, '/*');
    assert.ok(isPublicPath(p.replace('*', 'x.js')), p);   // 加進來的每一條都必須本來就公開
  }
});
