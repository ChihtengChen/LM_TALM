// 影片網址。Cloudflare 版先向 /api/video-token 換通行證，用它取代網址裡的影片 uid；
// 其他建置版本沒有伺服器，維持原本的 uid。
import { SERVER_GATE } from './serverGate';

export async function videoKey(uid: string): Promise<string> {
  if (!SERVER_GATE) return uid;
  const res = await fetch(`/api/video-token?v=${encodeURIComponent(uid)}`);
  if (res.status === 401) throw new Error('登入已逾時，請重新整理頁面後再播放。');
  if (!res.ok) throw new Error('影片暫時無法載入，請稍後重新整理頁面。');
  return (await res.json()).token;
}

export function embedUrl(host: string, key: string, time: string, opts = ''): string {
  return `${host}${key}/iframe?poster=${encodeURIComponent(`${host}${key}/thumbnails/thumbnail.jpg?time=${time}`)}${opts}`;
}
