// src/lib/quizBuilder.ts 的純函式測試（node --test）
//   npm test
// 這是出題工具唯一能自動驗證的部分——GAS 端要真的 Google 帳號才跑得動，
// 靠 tools/gas-quiz/GAS_出題工具_使用說明.md 的手動驗收清單把關。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEmails, isEmail, capsFor, effectiveCounts, totalPoints,
  validateConfig, detailToCsv, errorMessage, FALLBACK_CAP, BANK_CAPS, MAX_CHAPTER,
} from '../src/lib/quizBuilder.ts';

const base = {
  chapter: 1, nSingle: 10, ptSingle: 2, nMulti: 3, ptMulti: 4,
  title: '', editors: '', shuffle: false, collectEmail: true,
};
const stats = [
  { chapter: 1, single: 30, multiple: 5 },
  { chapter: 7, single: 30, multiple: 5 },
];

test('parseEmails：全形逗號、分號、換行、空白皆可分隔', () => {
  assert.deepEqual(parseEmails('a@x.edu.tw，b@y.edu.tw; c@z.edu.tw\n d@w.edu.tw'),
    ['a@x.edu.tw', 'b@y.edu.tw', 'c@z.edu.tw', 'd@w.edu.tw']);
});

test('parseEmails：去重且不分大小寫，保留輸入順序', () => {
  assert.deepEqual(parseEmails('B@x.edu.tw, a@x.edu.tw, b@X.EDU.TW'),
    ['B@x.edu.tw', 'a@x.edu.tw']);
});

test('parseEmails：空字串與純分隔符回空陣列', () => {
  assert.deepEqual(parseEmails(''), []);
  assert.deepEqual(parseEmails(' , ; ，'), []);
});

test('isEmail：擋掉沒有網域或沒有 @ 的輸入', () => {
  assert.equal(isEmail('a@x.edu.tw'), true);
  assert.equal(isEmail('a@x'), false);
  assert.equal(isEmail('ax.edu.tw'), false);
});

test('capsFor：查得到用實際題數，查不到用內建各章題數', () => {
  assert.deepEqual(capsFor(1, stats), { single: 30, multiple: 5 });
  assert.deepEqual(capsFor(9, stats), { single: 45, multiple: 8 });
  assert.deepEqual(capsFor(1, []), { single: 40, multiple: 8 });
  assert.deepEqual(capsFor(13, []), { single: 15, multiple: 5 });
  assert.deepEqual(capsFor(12, []), FALLBACK_CAP);
  const total = Object.values(BANK_CAPS).reduce((s, c) => s + c.single + c.multiple, 0);
  assert.equal(total, 533);
});

test('effectiveCounts：要求超過上限時只算得到上限', () => {
  assert.deepEqual(effectiveCounts({ ...base, nSingle: 99, nMulti: 8 }, { single: 30, multiple: 5 }),
    { single: 30, multiple: 5 });
});

test('totalPoints：一般情形', () => {
  assert.equal(totalPoints({ ...base, nSingle: 10, ptSingle: 2, nMulti: 3, ptMulti: 4 }), 10 * 2 + 3 * 4);
});

test('totalPoints：超過上限時滿分要跟著壓到上限，不能虛報', () => {
  const cfg = { ...base, nSingle: 99, ptSingle: 2, nMulti: 8, ptMulti: 4 };
  assert.equal(totalPoints(cfg, { single: 30, multiple: 5 }), 30 * 2 + 5 * 4);
});

test('totalPoints：題數為 0 得 0 分', () => {
  assert.equal(totalPoints({ ...base, nSingle: 0, nMulti: 0 }), 0);
});

test('validateConfig：正常設定通過且無警告', () => {
  const v = validateConfig(base, stats);
  assert.equal(v.ok, true);
  assert.deepEqual(v.errors, {});
  assert.deepEqual(v.warnings, []);
});

test('validateConfig：章別超出 1–13 要報錯', () => {
  assert.equal(validateConfig({ ...base, chapter: 0 }, stats).ok, false);
  assert.equal(validateConfig({ ...base, chapter: MAX_CHAPTER + 1 }, stats).ok, false);
  assert.equal(validateConfig({ ...base, chapter: 14 }, stats).errors.chapter !== undefined, true);
});

test('validateConfig：一題都不出要報錯', () => {
  const v = validateConfig({ ...base, nSingle: 0, nMulti: 0 }, stats);
  assert.equal(v.ok, false);
  assert.match(v.errors.count, /至少要出一題/);
});

test('validateConfig：負數題數與負數配分要報錯', () => {
  assert.equal(validateConfig({ ...base, nSingle: -1 }, stats).ok, false);
  assert.equal(validateConfig({ ...base, ptSingle: -2 }, stats).ok, false);
});

test('validateConfig：超過題庫上限是警告不是錯誤（仍可出題，抽到上限）', () => {
  const v = validateConfig({ ...base, nMulti: 8 }, stats);
  assert.equal(v.ok, true);
  assert.equal(v.warnings.some((w) => w.includes('複選只有 5 題')), true);
});

test('validateConfig：email 格式錯誤要指出是哪一個', () => {
  const v = validateConfig({ ...base, editors: 'good@x.edu.tw, bad-email' }, stats);
  assert.equal(v.ok, false);
  assert.match(v.errors.editors, /bad-email/);
});

test('validateConfig：不收 email 時要提醒會自動加姓名題', () => {
  const v = validateConfig({ ...base, collectEmail: false }, stats);
  assert.equal(v.ok, true);
  assert.equal(v.warnings.some((w) => w.includes('姓名／學號')), true);
});

test('detailToCsv：含逗號、引號、換行的題幹要正確跳脫', () => {
  const csv = detailToCsv([
    { seq: 1, no: 3, type: '單選', points: 2, answer: 'B', stem: 'A, B 何者對？', explain: '他說「對」' },
    { seq: 2, no: 4, type: '複選', points: 4, answer: 'AC', stem: '第一行\n第二行', explain: '' },
  ]);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], '序,原題號,題型,配分,正解,題幹,解析');
  assert.equal(lines[1].includes('"A, B 何者對？"'), true);
  assert.equal(csv.includes('"第一行\n第二行"'), true);
});

test('detailToCsv：內含半形引號要加倍', () => {
  const csv = detailToCsv([{ seq: 1, no: 1, type: '單選', points: 2, answer: 'A', stem: 'say "hi"', explain: '' }]);
  assert.equal(csv.includes('"say ""hi"""'), true);
});

test('detailToCsv：空清單只有表頭', () => {
  assert.equal(detailToCsv([]), '序,原題號,題型,配分,正解,題幹,解析');
});

test('errorMessage：已知代碼轉成人話，未知代碼原樣帶出', () => {
  assert.match(errorMessage('unauthorized'), /重新登入/);
  assert.match(errorMessage('rate_limited'), /稍候/);
  assert.match(errorMessage('server', '找不到題庫分頁'), /找不到題庫分頁/);
  assert.match(errorMessage('weird_code'), /weird_code/);
});

test('errorMessage：不在師資名單不可提示「改用試算表選單」（不在名單的人開試算表也不能出題）', () => {
  const m = errorMessage('server', '此帳號不在種子師資名單內：a@x.edu.tw　請洽課程管理員加入 allowed_teachers。');
  assert.match(m, /allowed_teachers/);
  assert.equal(m.includes('可改用試算表選單'), false);
});

test('errorMessage：舊版端點的「無出題權限」訊息要補上處理方式', () => {
  // Apps Script 需手動更新部署，過渡期間仍可能回舊訊息。舊訊息只說擋下、
  // 沒說該怎麼辦，前端得自己補，否則使用者看到一句話卻不知道找誰。
  const m = errorMessage('server', '此帳號無出題權限：a@x.edu.tw');
  assert.match(m, /師資名單/);
  assert.equal(m.includes('可改用試算表選單'), false);
});

test('errorMessage：一般伺服器錯誤仍保留試算表退路提示', () => {
  assert.match(errorMessage('server', '找不到題庫分頁'), /試算表選單/);
});

// ---- 首部曲（2026-12-01）----
import { QUIZ_CHAPTERS } from '../src/lib/quizBuilder.ts';

test('首部曲：第 12 章沒有題庫（不列入考試），選了要報錯；1–11、13 章可出題', () => {
  assert.deepEqual(QUIZ_CHAPTERS, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13]);
  assert.match(validateConfig({ ...base, chapter: 12 }, stats).errors.chapter, /第 12 章/);
  for (const ch of QUIZ_CHAPTERS) {
    assert.equal(validateConfig({ ...base, chapter: ch }, stats).errors.chapter, undefined, `第 ${ch} 章應可出題`);
  }
});

test('首部曲：端點回「不在授權教師名單內」時原樣顯示，不補「改用試算表選單」', () => {
  const raw = '此帳號不在《物流運籌管理》授權教師名單內：a@x.edu.tw　請洽 AIBILA 研究室加入授權名單。';
  const m = errorMessage('server', raw);
  assert.equal(m, raw);
  assert.doesNotMatch(m, /試算表選單/);
});
