// 伺服器端登入閘門（Cloudflare Pages，lm.ctone.com.tw）。改寫自二部曲 AI_WMS_TMS。
//
// GitHub Pages 版只有瀏覽器端的 AuthGuard，內容其實已經送出去了。
// 這裡在送出任何內容**之前**先確認：有登入 → 在授權名單 → 在授權期間內。
// 任何一步查不動就回 503，絕不放行。
import { isPublicPath } from './lib/paths.js';
import { COOKIE_NAME, readCookie } from './lib/cookie.js';
import { verifySupabaseJwt } from './lib/jwt.js';
import { checkRoster } from './lib/roster.js';
import { notEnrolledPage, outsidePage } from './lib/notice.js';

const NO_STORE = 'private, no-store, max-age=0, must-revalidate';

function isNavigation(request) {
  return request.headers.get('Sec-Fetch-Mode') === 'navigate'
    || (request.headers.get('Accept') || '').includes('text/html');
}

function reply(body, status, type = 'text/plain', extra = {}) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': NO_STORE,
      'X-Robots-Tag': 'noindex, nofollow', ...extra,
    },
  });
}

function denied(request, url) {
  // 圖檔等非導覽請求回 401，不要 302——否則會把登入頁當成檔案存下來。
  if (!isNavigation(request)) return reply('未登入', 401);
  return new Response(null, {
    status: 302,
    headers: { Location: `/login/?next=${encodeURIComponent(url.pathname + url.search)}`, 'Cache-Control': NO_STORE },
  });
}

function unavailable(stage, err) {
  const detail = String((err && err.message) || err || 'unknown').slice(0, 120);
  console.error(`[gate] ${stage} failed: ${detail}`);
  return reply(`登入服務暫時無法使用，請稍後再試。\n（代碼：${stage}／${detail}）`, 503);
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  if (isPublicPath(url.pathname)) return next();

  const token = readCookie(request.headers.get('Cookie'), COOKIE_NAME);
  if (!token) return denied(request, url);

  let user;
  try {
    user = await verifySupabaseJwt(token, {
      jwksUrl: `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`,
      issuer: `${env.SUPABASE_URL}/auth/v1`,
    });
  } catch (err) {
    return unavailable('jwks', err);
  }
  if (!user) return denied(request, url);

  let access;
  try {
    access = await checkRoster({
      supabaseUrl: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY, token, email: user.email,
    });
  } catch (err) {
    return unavailable('roster', err);
  }
  // 不導回登入頁：登入頁會用還有效的 session 再登一次，兩邊互踢成無限迴圈。
  if (access.status !== 'ok') {
    if (!isNavigation(request)) return reply('沒有授權', 403);
    return reply(access.status === 'outside' ? outsidePage(access) : notEnrolledPage(user.email), 403, 'text/html');
  }

  const response = await next();
  const headers = new Headers(response.headers);
  // private：不讓共用代理存下後發給未登入的人。圖檔可在自己的瀏覽器暫存 10 分鐘。
  const isHtml = (headers.get('Content-Type') || '').startsWith('text/html');
  headers.set('Cache-Control', isHtml || !response.ok ? NO_STORE : 'private, max-age=600');
  headers.set('Vary', 'Cookie');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
