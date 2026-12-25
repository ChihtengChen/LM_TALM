// [複製自 Allen_Courses/ProbStat（安全核心）] 修安全問題時兩邊要一起改。
export const COOKIE_NAME = 'sb_at';

export function readCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

// HttpOnly 是刻意的：token 由 /api/session 這支 Function 種下，
// 前端 JS 讀不到，XSS 也就偷不走。
// Secure 在 http://localhost 仍可運作(瀏覽器視 localhost 為安全來源)。
function attributes(maxAgeSeconds) {
  const maxAge = Math.max(0, Math.floor(maxAgeSeconds));
  return `Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function buildSetCookie(value, maxAgeSeconds) {
  // Set-Cookie 的值若含 CR/LF/分號，會被解讀成標頭或屬性的分隔符，
  // 進而竄改整個回應標頭。呼叫端目前只會傳已驗簽的 JWT（base64url + 點，
  // 不可能含這些字元），但這個保證住在別的檔案裡，此處自行守住。
  // 觸發即代表呼叫端有 bug，直接拋錯而非靜默清洗。
  if (/[;,\r\n]/.test(value)) {
    throw new Error('cookie value contains illegal characters');
  }
  return `${COOKIE_NAME}=${value}; ${attributes(maxAgeSeconds)}`;
}

export function buildClearCookie() {
  return `${COOKIE_NAME}=; ${attributes(0)}`;
}
