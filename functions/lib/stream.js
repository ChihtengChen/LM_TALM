// Cloudflare Stream 播放通行證（簽章權杖）。影片設了 requireSignedURLs，沒有通行證就播不出來。
// 金鑰放在 Pages 的加密變數：STREAM_KEY_ID、STREAM_JWK（Stream 給的 base64 JWK）。不進 log、不進錯誤回應。
//
// 白名單直接讀頁面用的同一份 videos.json：帳號底下還有其他課程的影片，
// 不能讓本站登入者拿任意影片 ID 來換通行證。新增影片只要改那份 JSON，這裡不用動。
import data from '../../src/data/videos.json' with { type: 'json' };

export const TOKEN_TTL_S = 6 * 3600;   // 最長的一支約 32 分鐘；留給上課中途暫停、分段播放
const ALLOWED = new Set(Object.values(data.chapters).flatMap((c) => [c.main?.uid, c.quiz?.uid]).filter(Boolean));

export const isSiteVideo = (uid) => ALLOWED.has(uid);

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const enc = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

export async function signVideoToken(uid, { keyId, jwk, now = Date.now }) {
  if (!keyId || !jwk) throw new Error('stream key missing');
  const key = await crypto.subtle.importKey('jwk', JSON.parse(atob(jwk)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const body = `${enc({ alg: 'RS256', kid: keyId })}.${enc({ sub: uid, kid: keyId, exp: Math.floor(now() / 1000) + TOKEN_TTL_S })}`;
  const sig = await crypto.subtle.sign({ name: 'RSASSA-PKCS1-v1_5' }, key, new TextEncoder().encode(body));
  return `${body}.${b64url(sig)}`;
}
