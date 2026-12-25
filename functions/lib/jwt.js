// [複製自 Allen_Courses/ProbStat（安全核心）] 修安全問題時兩邊要一起改。
// Supabase access token 驗簽（ES256 非對稱，公鑰由 JWKS 端點取得）。
//
// 回傳約定（middleware 依此決定回應）：
//   合法   → { userId, email, exp }
//   不合法 → null          → 導向登入頁
//   JWKS 取不到 → throw    → 回 503，絕不 fail open

const JWKS_TTL_MS = 10 * 60 * 1000;
const FORCE_REFRESH_MIN_INTERVAL_MS = 30 * 1000;

let jwksCache = null;          // { fetchedAt, keys }
let jwksInFlight = null;       // Promise<keys>｜null
let lastForcedRefreshAt = 0;

export function resetJwksCache() {
  jwksCache = null;
  jwksInFlight = null;
  lastForcedRefreshAt = 0;
}

function base64UrlToBytes(segment) {
  const b64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJsonSegment(segment) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment)));
}

async function fetchJwks(jwksUrl, fetchImpl, now) {
  const res = await fetchImpl(jwksUrl);
  if (!res.ok) throw new Error(`JWKS fetch failed: HTTP ${res.status}`);

  const body = await res.json();
  if (!Array.isArray(body.keys) || body.keys.length === 0) {
    throw new Error('JWKS response contains no keys');
  }

  // 只在成功時寫快取——失敗不快取，下次請求會重試。
  jwksCache = { fetchedAt: now(), keys: body.keys };
  return body.keys;
}

// 併發去重：同時 miss 的請求共用同一個 in-flight 請求。
// 少了這層，冷 isolate 上一次頁面載入會對 JWKS 端點打出數十個請求，
// 一旦被 Supabase 以 429 回絕，依 fail-closed 約定就是全站 503——
// 等於快取設計缺陷自己把自己打掛。
function loadJwks(jwksUrl, fetchImpl, now) {
  if (!jwksInFlight) {
    jwksInFlight = fetchJwks(jwksUrl, fetchImpl, now).finally(() => {
      jwksInFlight = null;
    });
  }
  return jwksInFlight;
}

async function getJwks(jwksUrl, fetchImpl, now) {
  if (jwksCache && now() - jwksCache.fetchedAt < JWKS_TTL_MS) return jwksCache.keys;
  return loadJwks(jwksUrl, fetchImpl, now);
}

export async function verifySupabaseJwt(token, { jwksUrl, issuer, fetchImpl = fetch, now = Date.now }) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  let header;
  let payload;
  try {
    header = decodeJsonSegment(parts[0]);
    payload = decodeJsonSegment(parts[1]);
  } catch {
    return null;
  }

  // JSON.parse('null') 是合法 JSON 但回傳 null。少了這道守衛，
  // 18 bytes 的 cookie「bnVsbA.bnVsbA.AAAA」會在下一行丟 TypeError，
  // 使 middleware 回 503 而非導向登入頁——使用者將永遠卡在 503，
  // 連能清掉壞 cookie 的登入頁都到不了。
  if (!header || typeof header !== 'object' || Array.isArray(header)) return null;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;

  // 白名單演算法。不接受 none、也不接受 HS256——
  // 否則攻擊者可用公開的 JWKS 公鑰當 HMAC 金鑰偽造 token。
  if (header.alg !== 'ES256') return null;
  if (typeof header.kid !== 'string') return null;

  let keys = await getJwks(jwksUrl, fetchImpl, now); // 失敗會 throw，往上傳
  let jwk = keys.find((k) => k && k.kid === header.kid);

  // Supabase 輪替簽章金鑰後會改用新的 kid。若只認快取，使用者會在快取過期前
  // 一直被判為 token 無效 → 導向登入 → 拿到同樣的新 kid → 迴圈，且沒有任何錯誤訊息。
  // 未知 kid 時強制重抓一次，並節流以免本站變成 JWKS 端點的流量放大器。
  if (!jwk && now() - lastForcedRefreshAt > FORCE_REFRESH_MIN_INTERVAL_MS) {
    lastForcedRefreshAt = now();
    jwksCache = null;
    keys = await loadJwks(jwksUrl, fetchImpl, now);
    jwk = keys.find((k) => k && k.kid === header.kid);
  }

  if (!jwk) return null;

  let key;
  try {
    key = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
  } catch {
    return null;
  }

  let signatureValid;
  try {
    signatureValid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      base64UrlToBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    return null;
  }
  if (!signatureValid) return null;

  const nowSeconds = Math.floor(now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) return null;
  if (payload.iss !== issuer) return null;
  if (payload.aud !== 'authenticated') return null;
  if (typeof payload.sub !== 'string' || payload.sub === '') return null;

  return {
    userId: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : null,
    exp: payload.exp,
  };
}
