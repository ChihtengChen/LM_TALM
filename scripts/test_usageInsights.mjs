// src/lib/usageInsights.ts 的測試（node --test）。移植自二部曲 AI_WMS_TMS，拿掉題目檢查。
//   npm test
//
// 這兩塊（採用漏斗、續約提醒）都是拿來「決定要不要去找某個人／改某一題」的，
// 錯的數字不會噴錯，只會讓人做錯決定。這一組守的是：
//   · 漏斗的階段必須層層包含——跳級的人被算進後段，流失最多的那一步就會看錯
//   · 解析不了的時間不可以讓人「通過」任何一關
//   · 續約名單的天數以台北日期算，不可以差一天
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FUNNEL_MIN_CHAPTERS, RETURN_GAP_DAYS, RENEW_WINDOW_DAYS, RENEW_IDLE_DAYS,
  FUNNEL_STAGES, toolUsers, stageOf, funnel, biggestDrop,
  daysBetween, renewalList,
} from '../src/lib/usageInsights.ts';

const NOW = Date.parse('2026-10-15T04:00:00Z'); // 台北 2026-10-15 12:00
const TODAY = '2026-10-15';
const daysAgo = (n) => new Date(NOW - n * 86400000).toISOString();

// 一位「走完全程」的教師，各測試再從這裡拿掉條件。
const full = () => ({
  email: 'a@x.tw',
  first_at: daysAgo(RETURN_GAP_DAYS + 5),
  last_at: daysAgo(1),
  chapters_opened: FUNNEL_MIN_CHAPTERS,
  used_tool: true,
});

// ---- toolUsers ----

test('toolUsers：只認題庫測驗頁（/quiz），email 一律小寫', () => {
  const set = toolUsers([
    { email: 'A@X.tw', path: '/quiz', opens: 2 },
    { email: 'b@x.tw', path: '/cert', opens: 1 },
    { email: 'c@x.tw', path: '/', opens: 9 },
  ]);
  assert.ok(set.has('a@x.tw'));
  assert.ok(!set.has('b@x.tw'));
  assert.ok(!set.has('c@x.tw'));
});

test('toolUsers：壞資料不丟錯', () => {
  assert.equal(toolUsers(null).size, 0);
  assert.equal(toolUsers([null, {}, { path: '/quiz' }]).size, 0);
});

// ---- stageOf ----

test('stageOf：走完全程是最後一階', () => {
  assert.equal(stageOf(full()), FUNNEL_STAGES.length - 1);
});

test('stageOf：從未登入停在名單', () => {
  assert.equal(stageOf({ email: 'a@x.tw' }), 0);
  assert.equal(stageOf({ ...full(), first_at: null, last_at: null }), 0);
});

test('stageOf：解析不了的時間不算登入過', () => {
  assert.equal(stageOf({ ...full(), first_at: '壞掉', last_at: '壞掉' }), 0);
});

test('stageOf：章數未達門檻就停在「曾經登入」，即使後面的條件都成立（不可跳級）', () => {
  assert.equal(stageOf({ ...full(), chapters_opened: FUNNEL_MIN_CHAPTERS - 1 }), 1);
});

test('stageOf：沒開過題庫測驗頁就停在「看過 3 章以上」', () => {
  assert.equal(stageOf({ ...full(), used_tool: false }), 2);
  assert.equal(stageOf({ ...full(), used_tool: undefined }), 2);
});

test('stageOf：首次與最後上線相隔恰好門檻天數算回訪（>=）', () => {
  const r = { ...full(), first_at: daysAgo(RETURN_GAP_DAYS + 1), last_at: daysAgo(1) };
  assert.equal(stageOf(r), 4);
  const r2 = { ...full(), first_at: daysAgo(RETURN_GAP_DAYS), last_at: daysAgo(1) };
  assert.equal(stageOf(r2), 3, '只差 13 天不算');
});

// ---- funnel ----

test('funnel：人數逐階遞減，且第一階＝名單人數', () => {
  const rows = [
    { email: 'n@x.tw' },
    { ...full(), email: 'r@x.tw', chapters_opened: 1 },
    full(),
  ];
  const f = funnel(rows);
  assert.deepEqual(f.map((s) => s.count), [3, 2, 1, 1, 1]);
  for (let i = 1; i < f.length; i += 1) assert.ok(f[i].count <= f[i - 1].count);
  assert.equal(f[0].ofListed, 1);
  assert.equal(f[1].fromPrev, 2 / 3);
});

test('funnel：空名單時比例是 null 而不是 NaN', () => {
  const f = funnel([]);
  assert.equal(f[0].count, 0);
  assert.equal(f[0].ofListed, null);
  assert.equal(f[1].fromPrev, null);
});

test('biggestDrop：找出少最多人的那一步；沒人流失時回 null', () => {
  const f = funnel([{ email: 'n@x.tw' }, { email: 'm@x.tw' }, full()]);
  const d = biggestDrop(f);
  assert.equal(d.from.key, 'listed');
  assert.equal(d.to.key, 'logged_in');
  assert.equal(d.lost, 2);
  assert.equal(biggestDrop(funnel([full()])), null);
});

// ---- daysBetween ----

test('daysBetween：以日曆日計，跨月跨年都對', () => {
  assert.equal(daysBetween('2026-10-15', '2026-10-15'), 0);
  assert.equal(daysBetween('2026-10-15', '2026-11-14'), 30);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(daysBetween('2026-10-15', '2026-10-14'), -1);
});

test('daysBetween：格式不對回 NaN', () => {
  assert.ok(Number.isNaN(daysBetween('2026/10/15', '2026-10-16')));
  assert.ok(Number.isNaN(daysBetween('', '2026-10-16')));
  assert.ok(Number.isNaN(daysBetween('2026-10-15', null)));
});

// ---- renewalList ----

test('renewalList：只列未來 RENEW_WINDOW_DAYS 天內到期、仍啟用的人', () => {
  const rows = [
    { email: 'today@x.tw', active: true, access_until: TODAY, last_at: daysAgo(1) },
    { email: 'edge@x.tw', active: true, access_until: '2026-11-14', last_at: daysAgo(1) },
    { email: 'late@x.tw', active: true, access_until: '2026-11-15', last_at: daysAgo(1) },
    { email: 'past@x.tw', active: true, access_until: '2026-10-14', last_at: daysAgo(1) },
    { email: 'off@x.tw', active: false, access_until: '2026-10-20', last_at: daysAgo(1) },
    { email: 'open@x.tw', active: true, access_until: null, last_at: daysAgo(1) },
  ];
  const list = renewalList(rows, TODAY, NOW);
  assert.deepEqual(list.map((x) => x.row.email).sort(), ['edge@x.tw', 'today@x.tw']);
  assert.equal(RENEW_WINDOW_DAYS, 30);
});

test('renewalList：很久沒來的排前面；從未登入也算很久沒來', () => {
  const rows = [
    { email: 'busy@x.tw', active: true, access_until: '2026-10-16', last_at: daysAgo(1) },
    { email: 'idle@x.tw', active: true, access_until: '2026-11-01', last_at: daysAgo(RENEW_IDLE_DAYS) },
    { email: 'never@x.tw', active: true, access_until: '2026-11-10', last_at: null },
  ];
  const list = renewalList(rows, TODAY, NOW);
  assert.deepEqual(list.map((x) => x.row.email), ['idle@x.tw', 'never@x.tw', 'busy@x.tw']);
  assert.deepEqual(list.map((x) => x.idle), [true, true, false]);
  assert.equal(list[2].daysLeft, 1);
});
