// 名單檢查：這個帳號在 lm_allowed_teachers 裡嗎？在授權期間內嗎？
//
// **以登入者自己的 JWT 查自己那一列**（RLS 政策 lm_at_read_own，見 supabase/lm_teachers.sql），
// 所以 Cloudflare 只需要公開的 anon key，不必放 service_role 金鑰。
//
// 登入系統與二部曲 AI_WMS_TMS 共用，「有帳號」不等於「可進本站」，一定要查名單。
//   { status: 'ok' }                    在名單且在期間內
//   { status: 'none' }                  不在名單，或 active=false
//   { status: 'outside', from, until }  不在授權期間
//   查詢失敗 → throw，由 middleware 回 503（絕不放行）
//
// 日期規則與 src/lib/accessWindow.ts、SQL 的 is_lm_teacher() 一致：
// 台北日期，起迄兩端都含當天。三處要一起改（scripts/test_gate.mjs 會比對前兩處）。
const TTL_MS = 60 * 1000;   // 一頁有多張圖，不必每張都查一次；代價是停權最慢 1 分鐘生效
const MAX_ENTRIES = 500;
const cache = new Map();

export function resetRosterCache() { cache.clear(); }

export function taipeiToday(ms = Date.now()) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function evaluate(row, today) {
  if (!row || row.active !== true) return { status: 'none' };
  const from = row.access_from || null;
  const until = row.access_until || null;
  if ((from && today < from) || (until && today > until)) {
    return { status: 'outside', from, until, side: from && today < from ? 'before' : 'after' };
  }
  return { status: 'ok' };
}

export async function checkRoster({ supabaseUrl, anonKey, token, email, fetchImpl = fetch, now = Date.now }) {
  if (!email) return { status: 'none' };
  if (!supabaseUrl || !anonKey) throw new Error('missing config');
  const key = email.toLowerCase();
  const hit = cache.get(key);
  if (hit && now() - hit.at < TTL_MS) return hit.result;

  const res = await fetchImpl(
    `${supabaseUrl}/rest/v1/lm_allowed_teachers?select=active,access_from,access_until&email=eq.${encodeURIComponent(key)}&limit=1`,
    { headers: { apikey: anonKey, Authorization: `Bearer ${token}`, Accept: 'application/json' } },
  );
  if (!res.ok) throw new Error(`roster HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error('roster bad response');

  const result = evaluate(rows[0], taipeiToday(now()));
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(key, { at: now(), result });
  return result;
}
