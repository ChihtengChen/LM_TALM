// GET /api/video-token?v=<影片 uid> → { token }
// 不在公開白名單（lib/paths.js），所以 _middleware.js 已經確認過登入、名單與授權期間才會走到這裡。
import { isSiteVideo, signVideoToken } from '../lib/stream.js';

const json = (body, status) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

export async function onRequestGet({ request, env }) {
  const uid = new URL(request.url).searchParams.get('v') || '';
  if (!isSiteVideo(uid)) return json({ error: 'not_found' }, 404);
  try {
    return json({ token: await signVideoToken(uid, { keyId: env.STREAM_KEY_ID, jwk: env.STREAM_JWK }) }, 200);
  } catch (err) {
    console.error(`[video-token] ${err && err.name}`);
    return json({ error: 'unavailable' }, 503);
  }
}
