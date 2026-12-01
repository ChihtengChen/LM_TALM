// src/lib/usageStats.ts 的測試（node --test）
// ★ 首部曲版：移植自二部曲，章數改為 13，路徑改 /LM_TALM/，名冊匯出改列「可下載」
//   npm test
//
// 這一組守的是「數字看起來很合理但是錯的」那一類錯——使用狀況頁的每個數字都會被
// 用來決定要不要去提醒某位師資，而錯的數字不會噴錯，只會讓人做錯決定：
//   · attentionOf 把資料壞掉的人標成「正常」→ 那個人再也不會被看一眼
//   · 排序原地改動 → 總表與矩陣的列對不起來，甲的資料出現在乙那一列
//   · 「今日上線」直接切 ISO 前 10 碼 → 台灣早上 8 點以前全部算成前一天
//   · CSV 跳脫漏掉 → 姓名含逗號的人整列在 Excel 裡錯位
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STALE_DAYS, CHAPTER_COUNT, ATTENTION_LABELS, DEVICE_LABELS,
  attentionOf, sortTeachers, deviceSummary, summarize,
  taipeiDayOf, shortDay, buildMatrix, mergeByEmail,
  csvCell, toCsv, rosterCsv, logPath, chapterOf,
} from '../src/lib/usageStats.ts';

const NOW = Date.parse('2026-10-15T04:00:00Z'); // 台北 2026-10-15 12:00
const TODAY = '2026-10-15';
const daysAgo = (n) => new Date(NOW - n * 86400000).toISOString();

// ---- attentionOf ----

test('attentionOf：沒有最後上線時間＝從未登入', () => {
  assert.equal(attentionOf(null, NOW), 'never');
  assert.equal(attentionOf(undefined, NOW), 'never');
  assert.equal(attentionOf('', NOW), 'never');
});

test('attentionOf：恰好滿門檻天數算 stale（>= 而非 >）', () => {
  assert.equal(attentionOf(daysAgo(STALE_DAYS - 0.01), NOW), 'ok');
  assert.equal(attentionOf(daysAgo(STALE_DAYS), NOW), 'stale', '恰好 7 天要算很久沒來');
  assert.equal(attentionOf(daysAgo(STALE_DAYS + 1), NOW), 'stale');
});

test('attentionOf：解析不了的時間當 never，不可以當 ok（標成正常就再也沒人看一眼）', () => {
  assert.equal(attentionOf('不是日期', NOW), 'never');
  assert.equal(attentionOf('0000-00-00', NOW), 'never');
});

test('attentionOf：門檻可由呼叫端覆寫，但預設就是 STALE_DAYS', () => {
  assert.equal(attentionOf(daysAgo(3), NOW, 2), 'stale');
  assert.equal(attentionOf(daysAgo(3), NOW), 'ok');
});

// ---- sortTeachers ----

const ROWS = () => [
  { email: 'c@x.tw', name: '丙', last_at: daysAgo(1), attention: 'ok' },
  { email: 'a@x.tw', name: '甲', last_at: null, attention: 'never' },
  { email: 'b@x.tw', name: '乙', last_at: daysAgo(30), attention: 'stale' },
  { email: 'd@x.tw', name: '丁', last_at: daysAgo(9), attention: 'stale' },
];

test('sortTeachers：需關心優先＝never → stale → ok，同組內最久沒來的在前', () => {
  const out = sortTeachers(ROWS(), 'attention');
  assert.deepEqual(out.map((r) => r.email), ['a@x.tw', 'b@x.tw', 'd@x.tw', 'c@x.tw']);
});

test('sortTeachers：依姓名時不看狀態', () => {
  const out = sortTeachers(ROWS(), 'name');
  assert.deepEqual(out.map((r) => r.name), ['丁', '丙', '乙', '甲'].sort((a, b) => a.localeCompare(b, 'zh-Hant')));
});

test('sortTeachers：**回新陣列，不可原地改動**（總表與矩陣共用同一份資料）', () => {
  const rows = ROWS();
  const before = rows.map((r) => r.email);
  const out = sortTeachers(rows, 'attention');
  assert.notEqual(out, rows, '必須是新陣列');
  assert.deepEqual(rows.map((r) => r.email), before, '傳進來的陣列順序不可被動到');
});

test('sortTeachers：沒有 attention 欄位的列歸到 never 那一組（當成最需要關心），不可丟 NaN 進 comparator', () => {
  const out = sortTeachers([{ email: 'x@x.tw', last_at: daysAgo(1) }, ...ROWS()], 'attention');
  // never 組有兩位：a@x.tw（真的從未登入，last_at 為 null 排最前）與 x@x.tw（沒有 attention 欄）。
  // 重點是 x@x.tw 必須排在 stale／ok 之前，而不是被丟到最後。
  assert.deepEqual(out.slice(0, 2).map((r) => r.email), ['a@x.tw', 'x@x.tw']);
  // comparator 若回 NaN，排序結果未定義；這裡順便確認四位都還在、沒有被吃掉。
  assert.equal(out.length, 5);
});

test('sortTeachers：非陣列輸入回空陣列，不要讓頁面整塊掛掉', () => {
  assert.deepEqual(sortTeachers(null), []);
  assert.deepEqual(sortTeachers(undefined), []);
});

// ---- deviceSummary / summarize ----

test('deviceSummary：從未登入的人（main_device 為 null）不計入任何一類', () => {
  const out = deviceSummary([
    { email: 'a', main_device: 'mobile' },
    { email: 'b', main_device: 'desktop' },
    { email: 'c', main_device: null },
    { email: 'd' },
  ]);
  assert.deepEqual(out, { mobile: 1, desktop: 1, unknown: 0 });
});

test('deviceSummary：認不出的裝置歸到 unknown，不要憑空多一個 key', () => {
  const out = deviceSummary([{ email: 'a', main_device: '智慧冰箱' }]);
  assert.deepEqual(out, { mobile: 0, desktop: 0, unknown: 1 });
});

test('summarize：「今日上線」以台北日期比，UTC 前一天的凌晨仍算今天', () => {
  const rows = [
    // 台北 2026-10-15 07:00（UTC 10-14 23:00）＝今天
    { email: 'a', last_at: '2026-10-14T23:00:00Z', attention: 'ok' },
    // 台北 2026-10-14 23:00（UTC 10-14 15:00）＝昨天
    { email: 'b', last_at: '2026-10-14T15:00:00Z', attention: 'ok' },
  ];
  const s = summarize(rows, TODAY);
  assert.equal(s.activeToday, 1, '直接切 ISO 前 10 碼會算成 0');
});

test('summarize：各項計數與期間外人數', () => {
  const rows = [
    { email: 'a', last_at: null, attention: 'never', in_window: true },
    { email: 'b', last_at: daysAgo(30), attention: 'stale', in_window: false },
    { email: 'c', last_at: '2026-10-15T02:00:00Z', attention: 'ok', in_window: true, main_device: 'mobile' },
  ];
  const s = summarize(rows, TODAY);
  assert.equal(s.listed, 3);
  assert.equal(s.everLoggedIn, 2);
  assert.equal(s.never, 1);
  assert.equal(s.stale, 1);
  assert.equal(s.activeToday, 1);
  assert.equal(s.outsideWindow, 1);
  assert.deepEqual(s.devices, { mobile: 1, desktop: 0, unknown: 0 });
});

test('summarize：in_window 缺席（欄位還沒上線）不可算成期間外', () => {
  assert.equal(summarize([{ email: 'a', attention: 'never' }], TODAY).outsideWindow, 0);
});

// ---- 日期呈現 ----

test('taipeiDayOf：解析不了回空字串（不會等於任何日期，所以不會被算成今日上線）', () => {
  assert.equal(taipeiDayOf(null), '');
  assert.equal(taipeiDayOf('壞資料'), '');
  assert.notEqual(taipeiDayOf('壞資料'), TODAY);
});

test('shortDay：M/D 不補零，空值回空字串（矩陣空格要留白而不是 0/0）', () => {
  assert.equal(shortDay('2026-10-05T04:00:00Z'), '10/5');
  assert.equal(shortDay('2026-01-05T04:00:00Z'), '1/5');
  assert.equal(shortDay(null), '');
});

// ---- buildMatrix ----

test('buildMatrix：email 大小寫不同視為同一人（access_log 的 email 來自 JWT 原樣）', () => {
  const { matrix, opened } = buildMatrix([
    { email: 'A@X.TW', chapter: 1, opens: 2, first_at: '2026-10-01T00:00:00Z' },
    { email: 'a@x.tw', chapter: 3, opens: 1, first_at: '2026-10-02T00:00:00Z' },
  ]);
  assert.equal(opened['a@x.tw'], 2);
  assert.equal(matrix['a@x.tw'][1].opens, 2);
  assert.equal(matrix['a@x.tw'][3].opens, 1);
});

test('buildMatrix：chapter 為 null 或超出 1..14 的列丟掉，不進矩陣也不算「看過的章」', () => {
  const { matrix, opened } = buildMatrix([
    { email: 'a@x.tw', chapter: null, opens: 5 },
    { email: 'a@x.tw', chapter: 0, opens: 5 },
    { email: 'a@x.tw', chapter: CHAPTER_COUNT + 1, opens: 5 },
    { email: 'a@x.tw', chapter: 2, opens: 1, first_at: '2026-10-01T00:00:00Z' },
  ]);
  assert.deepEqual(Object.keys(matrix['a@x.tw']), ['2']);
  assert.equal(opened['a@x.tw'], 1);
});

test('buildMatrix：沒有 email 的列丟掉，不要生出一個空字串鍵的幽靈師資', () => {
  const { matrix } = buildMatrix([{ email: '', chapter: 1 }, { chapter: 2 }]);
  assert.deepEqual(Object.keys(matrix), []);
});

test('buildMatrix：重複的 (email, chapter) 要合併次數並取較早的 first_at，不可後蓋前', () => {
  const { matrix, opened } = buildMatrix([
    { email: 'a@x.tw', chapter: 1, opens: 2, first_at: '2026-10-05T00:00:00Z' },
    { email: 'a@x.tw', chapter: 1, opens: 3, first_at: '2026-10-01T00:00:00Z' },
  ]);
  assert.equal(matrix['a@x.tw'][1].opens, 5);
  assert.equal(matrix['a@x.tw'][1].firstAt, '2026-10-01T00:00:00Z');
  assert.equal(opened['a@x.tw'], 1, '同一章開兩次還是一章');
});

test('buildMatrix：__proto__ 這種 email 不可汙染原型', () => {
  const { matrix } = buildMatrix([{ email: '__proto__', chapter: 1, opens: 1 }]);
  assert.equal(({}). // eslint-disable-line no-prototype-builtins
    hasOwnProperty('1'), false);
  assert.ok(matrix['__proto__']);
});

test('buildMatrix：空輸入回空物件，不丟錯', () => {
  // 回的是 Object.create(null)（無原型，見實作），所以比 keys 而不是 deepEqual({})。
  assert.deepEqual(Object.keys(buildMatrix([]).matrix), []);
  assert.deepEqual(Object.keys(buildMatrix(null).opened), []);
  assert.deepEqual(Object.keys(buildMatrix(undefined).matrix), []);
});

// ---- mergeByEmail ----

test('mergeByEmail：以 email 併入學習紀錄，大小寫不影響配對', () => {
  const out = mergeByEmail(
    [{ email: 'a@x.tw', name: '甲' }, { email: 'b@x.tw', name: '乙' }],
    [{ email: 'A@X.TW', answered: 10, correct: 8 }],
  );
  assert.equal(out[0].answered, 10);
  assert.equal(out[0].name, '甲', '併入不可蓋掉原本的欄位');
  assert.equal(out[1].answered, undefined);
});

test('mergeByEmail：回新物件，不改傳進來的列', () => {
  const base = [{ email: 'a@x.tw' }];
  mergeByEmail(base, [{ email: 'a@x.tw', answered: 3 }]);
  assert.equal(base[0].answered, undefined);
});

// ---- CSV ----

test('csvCell：含逗號、引號、換行要加引號並把引號加倍', () => {
  assert.equal(csvCell('甲'), '甲');
  assert.equal(csvCell('甲, 乙'), '"甲, 乙"');
  assert.equal(csvCell('他說"好"'), '"他說""好"""');
  assert.equal(csvCell('第一行\n第二行'), '"第一行\n第二行"');
});

test('csvCell：前後有空白要加引號（Excel 會吃掉未加引號的前導空白）', () => {
  assert.equal(csvCell(' 甲'), '" 甲"');
  assert.equal(csvCell('甲 '), '"甲 "');
});

test('csvCell：null／undefined 變空字串，不可印出 "null"', () => {
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
  assert.equal(csvCell(0), '0');
});

test('toCsv：開頭有 BOM（Excel 沒有 BOM 會把中文開成亂碼）', () => {
  assert.ok(toCsv(['a'], [['甲']]).startsWith('﻿'));
});

test('toCsv：用 CRLF 換行', () => {
  assert.equal(toCsv(['a', 'b'], [['1', '2']]), '﻿a,b\r\n1,2\r\n');
});

test('rosterCsv：一定要含 email（這份檔是拿來寄信提醒人的）', () => {
  const csv = rosterCsv([{ email: 'a@x.tw', name: '甲', attention: 'never' }]);
  assert.match(csv, /a@x\.tw/);
  assert.match(csv, /email/);
});

test('rosterCsv：狀態與裝置輸出中文標籤，缺值輸出空欄而非 undefined', () => {
  const csv = rosterCsv([
    { email: 'a@x.tw', name: '甲', attention: 'stale', main_device: 'mobile', active_days: 3 },
    { email: 'b@x.tw', name: '乙', attention: 'never' },
  ]);
  assert.match(csv, new RegExp(ATTENTION_LABELS.stale));
  assert.match(csv, new RegExp(DEVICE_LABELS.mobile));
  assert.doesNotMatch(csv, /undefined|NaN/);
});

test('rosterCsv：首部曲列「可下載」，不列二部曲才有的完成章數／作答題數', () => {
  const csv = rosterCsv([
    { email: 'a@x.tw', name: '甲', attention: 'ok', can_download: false },
    { email: 'b@x.tw', name: '乙', attention: 'ok' },
  ]);
  const [head, a, b] = csv.replace(/^﻿/, '').split('\r\n');
  const col = head.split(',').indexOf('可下載');
  assert.ok(col > -1);
  assert.equal(a.split(',')[col], '否');
  assert.equal(b.split(',')[col], '是', '欄位缺席（舊資料）視為可下載，與資料表預設一致');
  assert.doesNotMatch(head, /完成章數|作答題數|答對題數/);
});

test('rosterCsv：姓名含逗號時整列不可錯位', () => {
  const csv = rosterCsv([{ email: 'a@x.tw', name: '甲, 乙', attention: 'ok' }]);
  const line = csv.split('\r\n')[1];
  assert.match(line, /"甲, 乙"/);
});

// ---- 路徑解析（AccessLogger） ----

test('logPath：去掉 GitHub Pages 的 base 前綴（不去掉的話同一頁會被算成兩頁）', () => {
  assert.equal(logPath('/LM_TALM/ch/03/', '/LM_TALM/'), '/ch/03');
  assert.equal(logPath('/ch/03/', '/'), '/ch/03');
});

test('logPath：去掉查詢字串與 hash', () => {
  assert.equal(logPath('/ch/03/?x=1', '/'), '/ch/03');
  assert.equal(logPath('/ch/03/#s2', '/'), '/ch/03');
});

test('logPath：首頁回 /（不是空字串——path 欄位是 not null）', () => {
  assert.equal(logPath('/LM_TALM/', '/LM_TALM/'), '/');
  assert.equal(logPath('/', '/'), '/');
});

test('logPath：base 只在完整一段相符時才去掉（/LM_TALM2/ 不可被當成 base）', () => {
  assert.equal(logPath('/LM_TALM2/ch/03/', '/LM_TALM/'), '/LM_TALM2/ch/03');
});

test('chapterOf：章頁回章號，其餘回 null', () => {
  assert.equal(chapterOf('/ch/01'), 1);
  assert.equal(chapterOf('/ch/13'), CHAPTER_COUNT);
  assert.equal(CHAPTER_COUNT, 13);
  assert.equal(chapterOf('/'), null);
  assert.equal(chapterOf('/quiz'), null);
  assert.equal(chapterOf('/cases/04'), null);
  assert.equal(chapterOf('/part/core'), null);
});

test('chapterOf：超出 1..13 回 null（違反 lm_access_log 的 check 會讓整筆 insert 失敗）', () => {
  assert.equal(chapterOf('/ch/00'), null);
  assert.equal(chapterOf('/ch/14'), null);
  assert.equal(chapterOf('/ch/15'), null);
  assert.equal(chapterOf('/ch/99'), null);
});
