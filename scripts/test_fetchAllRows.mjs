// src/lib/fetchAllRows.ts 的測試（node --test）
//   npm test
//
// 這一組守的是「Supabase 的 Max rows（預設 1000）安靜截斷」那一類錯。
// 症狀最惡劣的地方在於它不報錯：矩陣少掉後面幾位師資的格子，看起來像那幾位沒讀書。
// 所以這裡每一條都在問同一個問題——**撈不完的時候，它會丟錯還是回一份殘缺的資料？**
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchAllRows, PAGE_SIZE } from '../src/lib/fetchAllRows.ts';

/**
 * 假的 PostgREST：有 total 列，但每次呼叫最多只回 serverMax 列
 * （模擬 Supabase 的 Max rows 設定）。回傳 { calls } 供檢查分頁行為。
 */
function fakeTable(total, serverMax = Infinity, { withCount = true } = {}) {
  const all = Array.from({ length: total }, (_, i) => ({ i }));
  const calls = [];
  const fetchPage = async (from, to) => {
    calls.push([from, to]);
    const want = to - from + 1;
    const data = all.slice(from, from + Math.min(want, serverMax));
    return { data, count: withCount ? total : null, error: null };
  };
  return { fetchPage, calls, all };
}

test('fetchAllRows：一頁就讀完時不多送第二次查詢', async () => {
  const t = fakeTable(10);
  const rows = await fetchAllRows(t.fetchPage);
  assert.equal(rows.length, 10);
  assert.equal(t.calls.length, 1);
});

test('fetchAllRows：超過一頁時分頁撈完，總數與內容都要完整', async () => {
  const t = fakeTable(1250, Infinity);
  const rows = await fetchAllRows(t.fetchPage, { pageSize: 500 });
  assert.equal(rows.length, 1250);
  assert.deepEqual(rows.map((r) => r.i), t.all.map((r) => r.i), '不可漏列也不可重複');
});

test('fetchAllRows：**伺服器端 Max rows = 1000 時仍要讀完 1250 列**（本案要防的就是這個）', async () => {
  // 32 位師資 × 14 章 = 448 列還沒事；71 位就會超過 1000。
  const t = fakeTable(1250, 1000);
  const rows = await fetchAllRows(t.fetchPage, { pageSize: 500 });
  assert.equal(rows.length, 1250);
});

test('fetchAllRows：**Max rows 比 pageSize 還小時，offset 要依實際收到的列數前進**', async () => {
  // 有人把 Max rows 調成 200，而我們每頁要 500。
  // offset 若依 pageSize 跳（0, 500, 1000…），會跳過中間沒讀到的列。
  const t = fakeTable(448, 200);
  const rows = await fetchAllRows(t.fetchPage, { pageSize: 500 });
  assert.equal(rows.length, 448);
  assert.deepEqual(rows.map((r) => r.i), t.all.map((r) => r.i));
  assert.deepEqual(t.calls.map(([from]) => from), [0, 200, 400], 'offset 必須是 0/200/400');
});

test('fetchAllRows：count 說有但讀不到那麼多 → **丟錯，不可回殘缺資料**', async () => {
  // 模擬「count 回 1250，但伺服器只肯給前 1000 列就不再給」。
  const all = Array.from({ length: 1250 }, (_, i) => ({ i }));
  const fetchPage = async (from, to) => ({
    data: from >= 1000 ? [] : all.slice(from, Math.min(to + 1, 1000)),
    count: 1250,
    error: null,
  });
  await assert.rejects(
    () => fetchAllRows(fetchPage, { pageSize: 500, label: 'usage_chapters' }),
    /不完整.*1250.*1000|usage_chapters/s,
  );
});

test('fetchAllRows：錯誤訊息要指名是哪一份資料，並叫人不要採用這次的數字', async () => {
  const all = Array.from({ length: 100 }, (_, i) => ({ i }));
  const fetchPage = async (from) => ({ data: from >= 50 ? [] : all.slice(from, 50), count: 100, error: null });
  await assert.rejects(
    () => fetchAllRows(fetchPage, { pageSize: 50, label: 'usage_chapters' }),
    (e) => {
      assert.match(e.message, /usage_chapters/);
      assert.match(e.message, /請勿採用這次的數字/);
      return true;
    },
  );
});

test('fetchAllRows：PostgREST 回錯誤時往上拋，不可當成空資料', async () => {
  const fetchPage = async () => ({ data: null, count: null, error: { message: 'permission denied' } });
  await assert.rejects(() => fetchAllRows(fetchPage, { label: 'usage_teachers' }), /usage_teachers.*permission denied/);
});

test('fetchAllRows：回非陣列（PostgREST 出錯時的形狀）要當成查詢失敗，不可當成沒有資料', async () => {
  // 當成「還沒有人來過」會把服務故障誤報成正常的空名單。
  const fetchPage = async () => ({ data: { message: 'oops' }, count: null, error: null });
  await assert.rejects(() => fetchAllRows(fetchPage), /回傳非陣列/);
});

test('fetchAllRows：真的是空表時回空陣列，不丟錯', async () => {
  const t = fakeTable(0);
  assert.deepEqual(await fetchAllRows(t.fetchPage), []);
});

test('fetchAllRows：沒有 count 可依靠時，回的比要的少就算讀完', async () => {
  const t = fakeTable(120, Infinity, { withCount: false });
  const rows = await fetchAllRows(t.fetchPage, { pageSize: 50 });
  assert.equal(rows.length, 120);
});

test('fetchAllRows：沒有 count 且恰好整除時，多送一次空頁確認，不可少讀', async () => {
  const t = fakeTable(100, Infinity, { withCount: false });
  const rows = await fetchAllRows(t.fetchPage, { pageSize: 50 });
  assert.equal(rows.length, 100);
  assert.equal(t.calls.length, 3, '50 + 50 + 空頁');
});

test('fetchAllRows：一直回滿頁卻到不了 count 時，以 maxPages 中止並丟錯（不無止境查詢）', async () => {
  // count 謊報成很大，而每頁都回滿 → 沒有 maxPages 就會一直打下去。
  const fetchPage = async (from, to) => ({
    data: Array.from({ length: to - from + 1 }, (_, i) => ({ i: from + i })),
    count: Number.MAX_SAFE_INTEGER,
    error: null,
  });
  await assert.rejects(
    () => fetchAllRows(fetchPage, { pageSize: 10, maxPages: 3 }),
    /超過 3 頁仍未讀完/,
  );
});

test('fetchAllRows：pageSize 不合法要丟錯（免得 range 算出負數而安靜回錯資料）', async () => {
  const t = fakeTable(10);
  await assert.rejects(() => fetchAllRows(t.fetchPage, { pageSize: 0 }), /正整數/);
  await assert.rejects(() => fetchAllRows(t.fetchPage, { pageSize: -5 }), /正整數/);
  await assert.rejects(() => fetchAllRows(t.fetchPage, { pageSize: 1.5 }), /正整數/);
});

test('PAGE_SIZE：必須低於 Supabase 的 Max rows 預設值 1000，才留得住餘裕', () => {
  assert.ok(PAGE_SIZE < 1000, `PAGE_SIZE=${PAGE_SIZE} 不可 >= 1000`);
  assert.ok(PAGE_SIZE > 0);
});

test('fetchAllRows：range 的 from/to 是包含兩端，寬度必須剛好等於 pageSize', async () => {
  const t = fakeTable(5);
  await fetchAllRows(t.fetchPage, { pageSize: 500 });
  assert.deepEqual(t.calls[0], [0, 499]);
});
