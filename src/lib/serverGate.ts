// 伺服器端閘門（Cloudflare 版，PUBLIC_GATE=server）在瀏覽器這一側要做的事：
// 把 Supabase 的 access token 交給 /api/session 換成 HttpOnly cookie，閘門（functions/_middleware.js）才認得人。
// GitHub Pages 版沒有伺服器，SERVER_GATE 為 false，行為與原本完全相同。
export const SERVER_GATE = import.meta.env.PUBLIC_GATE === 'server';

export type CookieResult =
  | { ok: true; redirect: string }
  | { ok: false; reason: 'network' | 'unavailable' | 'rejected' };

export async function syncCookie(accessToken: string, next = '/'): Promise<CookieResult> {
  let res: Response;
  try {
    res = await fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: accessToken, next }),
    });
  } catch {
    return { ok: false, reason: 'network' };
  }
  if (res.status === 503) return { ok: false, reason: 'unavailable' };
  if (!res.ok) return { ok: false, reason: 'rejected' };
  const { redirect } = await res.json();
  return { ok: true, redirect };
}

export function gateMessage(reason: 'network' | 'unavailable' | 'rejected'): string {
  if (reason === 'network') return '無法連線到伺服器，請檢查網路後重新整理頁面。';
  if (reason === 'unavailable') return '登入服務暫時無法使用，這不是你的連結有問題，請稍後再重新整理頁面。';
  return '登入狀態已失效，請回登入頁重新索取登入連結。';
}
