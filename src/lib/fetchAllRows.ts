// 從 PostgREST 分頁把整份結果撈完，並驗證「真的撈完了」。
//
// 純函式（只依賴傳進來的 fetchPage），可單元測試：scripts/test_fetchAllRows.mjs。
//
// ## 為什麼需要這支
//
// Supabase 的 API 設定有一個 **Max rows（預設 1000）**。超過時 PostgREST
// **不會報錯，只是安靜地回前 1000 列**。使用狀況查詢的 usage_chapters 是
// 「人數 × 看過的章數」，名單成長到 71 位就會超過——而症狀是矩陣少掉後面幾位的格子，
// 看起來像那幾位沒讀書。**那是最糟的一種錯：數字看起來很合理，但是錯的。**
//
// ## 兩條規矩
//
// 1. **offset 依「實際收到幾列」前進，不是依 pageSize。**
//    伺服器端的 Max rows 可能比我們要的 pageSize 還小（有人把它調成 200），
//    那時每頁只會回 200 列。若 offset 每次跳 pageSize，就會跳過中間沒讀到的列，
//    而且總數對不上之後還會誤判成「資料不見了」。
//
// 2. **撈不完一定丟錯，絕不回一份殘缺的資料。**
//    呼叫端（UsageDashboard）對錯誤的處理是「顯示原因、不畫表」；
//    回半份資料的話它會照畫，而畫出來的東西沒有任何地方看得出少了人。
//    寧可整頁顯示讀取失敗，也不要讓人拿著錯的名單去提醒錯的人。
//
// ## ⚠️ 呼叫端的義務：查詢一定要帶 order()
//
// PostgreSQL **不保證** 同一個查詢兩次回來的列順序一致（沒有 ORDER BY 時，
// 順序取決於執行計畫與資料實體位置）。用 offset 分頁時，這代表第二頁可能
// 重複第一頁的列、也可能跳過某些列——**而且總數仍然對得上 count，所以這支
// 檔案裡的任何檢查都抓不到**。每一支分頁查詢都必須有一個唯一的排序鍵
// （usage_chapters 是 email + chapter，其餘是 email 或 day）。

/** 每頁筆數。刻意低於 Supabase 的 Max rows 預設值（1000），留餘裕給調小過的專案。 */
export const PAGE_SIZE = 500;

/** 跑掉的迴圈防線。只在 fetchPage 一直回滿頁卻永遠到不了 count 時才會踩到。 */
export const MAX_PAGES = 200;

export interface PageResult<T> {
  data: T[] | null;
  /** PostgREST 的 exact count；第一頁一定要帶（select 時加 { count: 'exact' }）。 */
  count?: number | null;
  error?: { message?: string } | null;
}

export type FetchPage<T> = (from: number, to: number) => Promise<PageResult<T>>;

export interface FetchAllOptions {
  pageSize?: number;
  maxPages?: number;
  /** 出錯訊息裡用來指名是哪一份資料，例如 'usage_chapters'。 */
  label?: string;
}

/**
 * 把 fetchPage 分頁撈到完。
 *
 * fetchPage(from, to) 要回 supabase-js 的 { data, count, error } 形狀，
 * 其中 from/to 是**包含兩端**的列索引（對應 supabase-js 的 .range(from, to)）。
 */
export async function fetchAllRows<T>(
  fetchPage: FetchPage<T>,
  { pageSize = PAGE_SIZE, maxPages = MAX_PAGES, label = '資料' }: FetchAllOptions = {},
): Promise<T[]> {
  if (!(Number.isInteger(pageSize) && pageSize > 0)) {
    throw new Error('fetchAllRows：pageSize 必須是正整數');
  }

  const rows: T[] = [];
  let total: number | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    // 規矩 1：offset 用已經收到的列數，不是 page * pageSize。
    const from = rows.length;
    const { data, count, error } = await fetchPage(from, from + pageSize - 1);

    if (error) throw new Error(`讀取 ${label} 失敗：${error.message || String(error)}`);
    // PostgREST 出錯時回的是物件而非陣列。當成「沒有資料」會把服務故障誤報成
    // 「還沒有人來過」，所以視為查詢失敗往上拋（同 invite_teachers.mjs 的 listAllowed）。
    if (!Array.isArray(data)) throw new Error(`讀取 ${label} 失敗：回傳非陣列`);

    // count 只看第一頁的。後續頁的 count 可能因為同時有人寫入而變動，
    // 拿它當條件會讓迴圈條件在跑的中途改變。
    if (page === 0) total = typeof count === 'number' ? count : null;

    rows.push(...data);

    if (total !== null && rows.length >= total) return rows;

    if (data.length === 0) {
      // 沒有進度了。這時只有兩種情況：
      if (total !== null) {
        // 有 count 卻讀不滿 → 規矩 2，丟錯。繼續迴圈只會空轉。
        throw new Error(
          `讀取 ${label} 不完整：count 說有 ${total} 列，只讀到 ${rows.length} 列。`
          + '（多半是 Supabase 的 Max rows 設定或 RLS 政策造成，請勿採用這次的數字）',
        );
      }
      return rows; // 沒有 count 可依靠，空頁就是讀完了
    }

    // 沒有 count 時的退路：回的比要的少就是最後一頁。
    // 有 count 時刻意不看這個條件——伺服器端 Max rows 比 pageSize 小的時候，
    // 每一頁都「比要的少」，依這個條件會在第一頁就停手。
    if (total === null && data.length < pageSize) return rows;
  }

  throw new Error(
    `讀取 ${label} 超過 ${maxPages} 頁仍未讀完（已讀 ${rows.length}`
    + `${total !== null ? ` / ${total}` : ''} 列），中止以免無止境查詢。`,
  );
}
