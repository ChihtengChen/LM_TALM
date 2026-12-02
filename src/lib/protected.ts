// 受保護素材的瀏覽器端取用（教學網頁、PPTX、題庫）
//
// 作法：登入者以自己的 JWT 呼叫 storage.download()，由 RLS 判斷
// is_lm_teacher()（首部曲名單，含授權期間）。取回後在本機轉成 blob URL：
//   - 不產生可轉貼的網址：blob: 網址只在這個分頁有效，貼給別人打不開
//   - 不依賴 Supabase 回什麼 Content-Type：Storage 可能把 HTML 當純文字送，
//     這裡自己把型別標成 text/html，iframe 才會正常渲染教學網頁
import { supabase, APP_MODE } from './supabase';
import { stripPrint, fixDetails } from './teachingHtml';

export const BUCKET = 'lm-protected';

export class ProtectedError extends Error {}

export async function fetchProtected(key: string, type?: string): Promise<Blob> {
  if (APP_MODE !== 'public' || !supabase) {
    throw new ProtectedError('本建置版本沒有登入功能，無法取用受保護素材。');
  }
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) throw new ProtectedError('登入狀態已失效，請重新登入後再試。');

  const { data, error } = await supabase.storage.from(BUCKET).download(key);
  if (error || !data) {
    // RLS 擋下時 Supabase 一律回「查無此物件」，不會明說是權限問題，兩種可能都要講
    throw new ProtectedError(
      '無法取得檔案（可能尚未上傳，或你的帳號不在授權名單、已超過授權期間、授權未包含檔案下載）。' +
        (error?.message ? `　訊息：${error.message}` : ''),
    );
  }
  return type ? new Blob([data], { type }) : data;
}

/** 下載成檔案；中文檔名由 a[download] 直接給，不經 HTTP 標頭，不會亂碼 */
export async function downloadProtected(key: string, filename: string): Promise<number> {
  const blob = await fetchProtected(key);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return blob.size;
}

/** 取回 HTML 並回傳 blob URL（呼叫端負責在不用時 revoke）。線上閱讀不提供列印，見 teachingHtml.ts */
export async function protectedHtmlUrl(key: string): Promise<string> {
  const raw = await fetchProtected(key);
  const html = fixDetails(stripPrint(await raw.text()));
  return URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
}

export const fmtSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
