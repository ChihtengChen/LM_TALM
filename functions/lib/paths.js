// 公開路徑白名單。**預設全部要登入**，只有這裡列出的例外。
//
// 2026-12-25 Allen 決定：第五篇案例篇（課本讀者用 ctone.com.tw/lm/cases 進來）、勘誤與補充、
// 職能 KSA 維持公開；對外介紹由廣宣頁負責，所以首頁也要登入。
// 與 src/lib/paths.ts 的 PUBLIC_PATHS 是同一份規則，兩邊要一起改（scripts/test_gate.mjs 會比對）。
const PUBLIC_EXACT = new Set([
  '/login', '/login/', '/auth/callback', '/auth/callback/',
  '/cases', '/errata', '/ksa',
  '/api/session', '/api/logout', '/robots.txt', '/favicon.ico',
]);
// 前綴比對只用在整個資料夾都公開的地方；/_astro/ 是打包後的 CSS／JS，登入頁自己就要用。
const PUBLIC_PREFIX = ['/cases/', '/errata/', '/ksa/', '/_astro/'];

export function isPublicPath(pathname) {
  if (PUBLIC_EXACT.has(pathname)) return true;
  // 前綴規則只收單純的字元：/cases/..%2Fch/01/ 這類編碼過的上層路徑一律當成要登入。
  if (!/^[A-Za-z0-9_\-./]+$/.test(pathname) || pathname.includes('..') || pathname.includes('//')) return false;
  return PUBLIC_PREFIX.some((p) => pathname.startsWith(p));
}

// 登入後要回去的頁面。只接受本站路徑；//evil.com、/\evil.com、javascript: 一律退回首頁。
export function safeNextPath(next) {
  if (typeof next !== 'string' || !next.startsWith('/')) return '/';
  if (/[\\\u0000-\u001f]/.test(next)) return '/';
  let url;
  try { url = new URL(next, 'https://self.invalid'); } catch { return '/'; }
  if (url.origin !== 'https://self.invalid') return '/';
  if (/^\/(login|auth|api)(\/|$)/.test(url.pathname) || url.pathname.startsWith('//')) return '/';
  return url.pathname + url.search;
}
