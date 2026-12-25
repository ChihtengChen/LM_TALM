// [複製自 Allen_Courses/ProbStat（安全核心）] 只有登入頁路徑不同（本站是 /login/）。
import { buildClearCookie } from '../lib/cookie.js';

// 導向 ?logout=1：登入頁看到這個參數會呼叫 supabase.auth.signOut()
// 清掉 localStorage 裡的 refresh token。少了這一步，登入頁會用
// 尚未過期的 refresh token 立刻把使用者又登回去，登出等於無效。
export function onRequestGet() {
  return new Response(null, {
    status: 302,
    headers: {
      Location: '/login/?logout=1',
      'Set-Cookie': buildClearCookie(),
      // no-store 不保證阻止 bfcache；Clear-Site-Data 的 "cache" 依規範
      // 會一併清掉該來源的 bfcache 項目，避免登出後按上一頁仍看得到
      // 含 email 的頁面。localStorage 裡的 refresh token 仍由登入頁的
      // supabase.auth.signOut() 負責清除。
      'Clear-Site-Data': '"cache", "cookies"',
      'Cache-Control': 'no-store',
    },
  });
}
