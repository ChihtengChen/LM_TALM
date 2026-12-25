// [複製自 Allen_Courses/ProbStat（安全核心）] 修安全問題時兩邊要一起改。
import { verifySupabaseJwt } from '../lib/jwt.js';
import { buildSetCookie } from '../lib/cookie.js';
import { safeNextPath } from '../lib/paths.js';

function json(body, status, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  // Request.json() 不看 Content-Type，因此純 HTML 表單配 enctype="text/plain"
  // 就能 POST 出合法 JSON，把攻擊者的 token 種進受害者的瀏覽器
  // （session fixation）。SameSite=Lax 管的是送出而非寫入，擋不住這個。
  // 同源 fetch 一定會帶 Origin，所以正常流程零影響。
  const origin = request.headers.get('Origin');
  if (origin !== new URL(request.url).origin) {
    return json({ error: 'bad origin' }, 403);
  }
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) {
    return json({ error: 'bad content-type' }, 415);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }

  const token = body?.access_token;
  if (typeof token !== 'string' || token === '') {
    return json({ error: 'missing access_token' }, 400);
  }

  let user;
  try {
    user = await verifySupabaseJwt(token, {
      jwksUrl: `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`,
      issuer: `${env.SUPABASE_URL}/auth/v1`,
    });
  } catch {
    return json({ error: 'auth service unavailable' }, 503);
  }

  if (!user) return json({ error: 'invalid token' }, 401);

  const maxAge = user.exp - Math.floor(Date.now() / 1000);
  // 剩不到一分鐘的 token 種下去會產生 Max-Age=0，效果等同刪除 cookie，
  // 但回應卻是 200——前端會跳轉、middleware 找不到 cookie、再導回登入頁，
  // 陷入沒有任何錯誤訊息的迴圈。當成失敗處理才是對的。
  if (maxAge < 60) return json({ error: 'token expiring' }, 401);

  // next 在此驗證而非前端——前端的檢查繞得掉，這裡繞不掉。
  return json({ redirect: safeNextPath(body?.next) }, 200, {
    'Set-Cookie': buildSetCookie(token, maxAge),
  });
}
