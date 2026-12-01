// 授權期間（allowed_teachers.access_from／access_until）的判斷與顯示。
//
// 純函式，不碰網路也不碰 DOM，可單元測試（scripts/test_accessWindow.mjs）。
// 作法沿用 Allen_Courses/NetZero_C/functions/lib/enrollment.js。
//
// ⚠️ 這裡的判斷是**給前端顯示提示用的**，不是門禁。真正的門禁在 Supabase 的
// is_allowed_teacher()（supabase/access_window.sql），它管的是題庫 Storage、
// 受保護素材與出題工具。本檔算出 'outside' 只會讓頁面多一條橫幅——章頁正文與圖
// 仍是 GitHub Pages 上的靜態檔，**不會因為到期就讀不到**（SPEC §9.2 的半門禁現況）。
// 所以頁面文案不可以寫「到期即無法閱讀」。

export type AccessWindowStatus = 'ok' | 'outside';

export interface AccessWindowRow {
  access_from?: string | null;
  access_until?: string | null;
}

export interface AccessWindowResult {
  status: AccessWindowStatus;
  from: string | null;
  until: string | null;
  /** 'before'：還沒開始；'after'：已到期；null：在期間內 */
  side: 'before' | 'after' | null;
}

/**
 * 某個時刻在台北是哪一天，'YYYY-MM-DD'。
 *
 * 不用 toLocaleDateString('en-CA')——CLDR 沒有保證 en-CA 一定印成 YYYY-MM-DD，
 * 哪天 runtime 換了格式（多了句點、順序不同），日期比對會全部失準而且**不會報錯**。
 * 改用 formatToParts 直接取年月日三個欄位自己組。
 */
export function taipeiToday(ms: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/**
 * 在期間內嗎。日期是 'YYYY-MM-DD' 或 null（該端不限）；
 * 這個格式下字串比較就是日期比較，不必 parse 成 Date。
 *
 * **起日當天 00:00 就算開始，迄日當天整天都算在內**——使用者說「到 12/31」
 * 意思是含 12/31，用 `>` 會讓人在最後一天被擋掉。
 */
export function windowStatus(
  row: AccessWindowRow | null | undefined,
  today: string = taipeiToday(),
): AccessWindowResult {
  const from = (row && row.access_from) || null;
  const until = (row && row.access_until) || null;
  if (from && today < from) return { status: 'outside', from, until, side: 'before' };
  if (until && today > until) return { status: 'outside', from, until, side: 'after' };
  return { status: 'ok', from, until, side: null };
}

const slash = (d: string) => String(d).replace(/-/g, '/');

/** 給人看的期間字串。只有一端時寫「自…起」「至…止」。 */
export function describeWindow(from: string | null, until: string | null): string {
  if (from && until) return `${slash(from)}–${slash(until)}`;
  if (from) return `自 ${slash(from)} 起`;
  if (until) return `至 ${slash(until)} 止`;
  return '不限';
}

/**
 * 期間外時要顯示的那句話。
 *
 * 刻意只說「題庫與受保護素材」會取用不到，不說「無法閱讀教材」——後者不是事實
 * （見檔頭）。不實的提示比沒有提示更糟：師資會以為自己被鎖了而來問，
 * 或以為教材真的受保護而放心轉發網址。
 */
export function windowNotice(result: AccessWindowResult): string | null {
  if (result.status === 'ok') return null;
  const range = describeWindow(result.from, result.until);
  const when = result.side === 'before'
    ? `授權尚未開始（${range}）`
    : `授權已於 ${slash(result.until || '')} 到期`;
  return `${when}。你仍可瀏覽教材頁面，但教學網頁、投影片與題庫等受保護素材將無法取用。`
    + '需要延長請與課程負責人聯繫。';
}
