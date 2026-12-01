// src/lib/accessWindow.ts 的測試（node --test）
//   npm test
//
// 這一組守的是「到期日算錯一天」那一類錯。授權期間是講給人聽的（「到 2027/12/31」），
// 而 `>` 與 `>=` 差一個字就會讓師資在最後一天被擋掉——那一天正好是最可能有人在用的
// 一天（要趕在到期前下載題庫）。所以邊界三天（迄日前、迄日當天、迄日隔天）各驗一次。
//
// 時區也要驗：伺服器與瀏覽器都可能不在台北，而 UTC 的「今天」在台灣早上 8 點以前
// 還是前一天。這類錯不會噴錯，只會讓期間整體偏移一天。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  taipeiToday, windowStatus, describeWindow, windowNotice,
} from '../src/lib/accessWindow.ts';

const WINDOW = { access_from: '2026-09-01', access_until: '2027-12-31' };

test('taipeiToday：UTC 當日 16:00 之後在台北已是隔天', () => {
  // 2026-09-01T15:59Z = 台北 23:59 同日；16:00Z = 台北隔日 00:00
  assert.equal(taipeiToday(Date.parse('2026-09-01T15:59:00Z')), '2026-09-01');
  assert.equal(taipeiToday(Date.parse('2026-09-01T16:00:00Z')), '2026-09-02');
});

test('taipeiToday：UTC 的凌晨在台北仍是同一天（早上 8 點）', () => {
  assert.equal(taipeiToday(Date.parse('2026-09-01T00:00:00Z')), '2026-09-01');
});

test('taipeiToday：一律補零成 YYYY-MM-DD，才能用字串比較當日期比較', () => {
  const d = taipeiToday(Date.parse('2026-01-05T04:00:00Z'));
  assert.equal(d, '2026-01-05');
  assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
});

test('windowStatus：起日當天就算開始，前一天還不算', () => {
  assert.equal(windowStatus(WINDOW, '2026-08-31').status, 'outside');
  assert.equal(windowStatus(WINDOW, '2026-08-31').side, 'before');
  assert.equal(windowStatus(WINDOW, '2026-09-01').status, 'ok');
});

test('windowStatus：迄日當天整天都算在內，隔天才失效（用 > 而非 >= 的那一個字）', () => {
  assert.equal(windowStatus(WINDOW, '2027-12-30').status, 'ok');
  assert.equal(windowStatus(WINDOW, '2027-12-31').status, 'ok', '迄日當天必須還在期間內');
  assert.equal(windowStatus(WINDOW, '2028-01-01').status, 'outside');
  assert.equal(windowStatus(WINDOW, '2028-01-01').side, 'after');
});

test('windowStatus：兩端皆 null＝不限，任何日期都 ok', () => {
  assert.equal(windowStatus({ access_from: null, access_until: null }, '1999-01-01').status, 'ok');
  assert.equal(windowStatus({}, '2099-12-31').status, 'ok');
});

test('windowStatus：沒有名單列（讀不到自己那一列）時視為不限，不要把人擋在外面', () => {
  // 讀不到通常是 RLS 政策還沒上線，不是「這個人沒授權」。
  // 判成 outside 會讓全站師資都看到到期橫幅，那比漏提示糟得多。
  assert.equal(windowStatus(null).status, 'ok');
  assert.equal(windowStatus(undefined).status, 'ok');
});

test('windowStatus：只有一端時只看那一端', () => {
  assert.equal(windowStatus({ access_from: '2026-09-01' }, '2099-01-01').status, 'ok');
  assert.equal(windowStatus({ access_until: '2027-12-31' }, '1999-01-01').status, 'ok');
  assert.equal(windowStatus({ access_until: '2027-12-31' }, '2028-01-01').status, 'outside');
});

test('windowStatus：回傳一定帶 from／until，橫幅才寫得出期間', () => {
  const r = windowStatus(WINDOW, '2028-01-01');
  assert.equal(r.from, '2026-09-01');
  assert.equal(r.until, '2027-12-31');
});

test('describeWindow：兩端、單端、不限各有寫法', () => {
  assert.equal(describeWindow('2026-09-01', '2027-12-31'), '2026/09/01–2027/12/31');
  assert.equal(describeWindow('2026-09-01', null), '自 2026/09/01 起');
  assert.equal(describeWindow(null, '2027-12-31'), '至 2027/12/31 止');
  assert.equal(describeWindow(null, null), '不限');
});

test('windowNotice：期間內不出橫幅', () => {
  assert.equal(windowNotice(windowStatus(WINDOW, '2027-01-01')), null);
});

test('windowNotice：到期與未開始的措辭不同，且都帶出期間', () => {
  const after = windowNotice(windowStatus(WINDOW, '2028-01-01'));
  assert.match(after, /到期/);
  assert.match(after, /2027\/12\/31/);

  const before = windowNotice(windowStatus(WINDOW, '2026-01-01'));
  assert.match(before, /尚未開始/);
  assert.match(before, /2026\/09\/01/);
});

test('windowNotice：不可宣稱「無法閱讀教材」——靜態頁面到期後照樣讀得到（SPEC §9.2 半門禁）', () => {
  // 寫成「到期即無法閱讀」是不實敘述：師資會以為教材真的受保護而放心轉發網址。
  const msg = windowNotice(windowStatus(WINDOW, '2028-01-01'));
  assert.doesNotMatch(msg, /無法閱讀|不能閱讀|看不到教材/);
  assert.match(msg, /仍可瀏覽教材/);
  // 真正擋住的項目要講明白，教師才知道該找誰。首部曲擋的是 lm-protected bucket 的素材（沒有出題工具）。
  assert.match(msg, /教學網頁/);
  assert.match(msg, /題庫/);
  // A／B／C 卷屬正式考試用，不在網站上（2026-11-30 移除），提示中不應再提考卷
  assert.doesNotMatch(msg, /考卷/);
  assert.doesNotMatch(msg, /出題工具/);
});
