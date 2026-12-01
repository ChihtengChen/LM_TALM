// scripts/invite_teachers.mjs 的純函式測試（node --test）
//   npm test
// 這裡守的是「誤刪整份名單」那一類錯：CSV 是人工維護的，
// 大小寫、BOM、重複列都出現過，而任何一個判錯都會讓 --prune 停用到不該停的人。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCsv, diffRoster, normalizeDate, normalizeFlag, inWindow, describeWindow,
} from './invite_teachers.mjs';

const CSV = `email,name,org
teacher.a@school-a.edu.tw,王小明,甲科技大學
teacher.b@school-b.edu.tw,李小華,乙科技大學
`;

test('parseCsv：讀出三欄，email 一律轉小寫', () => {
  const rows = parseCsv('email,name,org\nA.Big@UCH.edu.TW,大寫,某大學\n');
  assert.deepEqual(rows, [{
    email: 'a.big@uch.edu.tw', name: '大寫', org: '某大學', accessFrom: null, accessUntil: null, canDownload: true,
  }]);
});

test('parseCsv：去掉 Excel 另存 CSV 會加的 BOM，否則找不到 email 欄', () => {
  const rows = parseCsv('﻿' + CSV);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].email, 'teacher.a@school-a.edu.tw');
});

test('parseCsv：CRLF 與空白列都不影響筆數', () => {
  const rows = parseCsv(CSV.replace(/\n/g, '\r\n') + '\r\n\r\n');
  assert.equal(rows.length, 2);
});

test('parseCsv：沒有 email 欄就丟錯，不要安靜地回空陣列', () => {
  assert.throws(() => parseCsv('name,org\n甲,某大學\n'), /email/);
});

test('parseCsv：缺 name／org 欄時補空字串，不會變成 undefined 寫進資料表', () => {
  const rows = parseCsv('email\nx@y.edu.tw\n');
  // 期間兩欄缺席時是 null（＝不限）而非空字串：空字串送進 date 欄位會被 PostgREST 拒絕。
  assert.deepEqual(rows, [{
    email: 'x@y.edu.tw', name: '', org: '', accessFrom: null, accessUntil: null, canDownload: true,
  }]);
});

test('parseCsv：重複 email 兩列都留著（後寫的蓋前寫的），行為與警告一致', () => {
  const rows = parseCsv('email,name,org\na@x.tw,甲,A\na@x.tw,甲改,A\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].name, '甲改');
});

test('diffRoster：表裡有、CSV 裡沒有且仍啟用的，才算待停用', () => {
  const csv = [{ email: 'a@x.tw', name: '甲', org: 'A' }];
  const table = [
    { email: 'a@x.tw', name: '甲', org: 'A', active: true },
    { email: 'b@x.tw', name: '乙', org: 'B', active: true },
    { email: 'c@x.tw', name: '丙', org: 'C', active: false }, // 已停用，不必再停一次
  ];
  const { extra } = diffRoster(csv, table);
  assert.deepEqual(extra.map((r) => r.email), ['b@x.tw']);
});

test('diffRoster：大小寫不同的同一個人不可被判成待停用', () => {
  const csv = [{ email: 'a@x.tw', name: '甲', org: 'A' }];
  const table = [{ email: 'A@X.TW', name: '甲', org: 'A', active: true }];
  assert.equal(diffRoster(csv, table).extra.length, 0);
});

test('diffRoster：CSV 裡有、表裡卻是停用的，列為重新啟用', () => {
  const csv = [{ email: 'c@x.tw', name: '丙', org: 'C' }];
  const table = [{ email: 'c@x.tw', name: '丙', org: 'C', active: false }];
  const { extra, reactivate } = diffRoster(csv, table);
  assert.equal(extra.length, 0);
  assert.deepEqual(reactivate.map((r) => r.email), ['c@x.tw']);
});

test('diffRoster：表是空的時候，不會憑空生出待停用的人', () => {
  const { extra, reactivate } = diffRoster(parseCsv(CSV), []);
  assert.equal(extra.length, 0);
  assert.equal(reactivate.length, 0);
});

// ---- 授權起迄日（supabase/access_window.sql）----
// 這一組守的是「打錯的日期安靜變成永不到期」那一類錯：normalizeDate 對格式不明的
// 值一定要丟錯而不是回 null，否則最不該錯的方向（把人多開放一年）會無聲發生。

test('normalizeDate：空白＝該端不限，回 null', () => {
  assert.equal(normalizeDate('', 'x'), null);
  assert.equal(normalizeDate('   ', 'x'), null);
  assert.equal(normalizeDate(undefined, 'x'), null);
});

test('normalizeDate：- / . 三種分隔都收，一律正規化成 -（使用者交代時寫的是 2026.09.01）', () => {
  assert.equal(normalizeDate('2026-09-01', 'x'), '2026-09-01');
  assert.equal(normalizeDate('2026/09/01', 'x'), '2026-09-01');
  assert.equal(normalizeDate('2026.09.01', 'x'), '2026-09-01');
  assert.equal(normalizeDate('2026/9/1', 'x'), '2026-09-01');  // Excel 常這樣存
});

test('normalizeDate：格式不明一定要丟錯，不可以安靜回 null（否則迄日打錯＝永不到期）', () => {
  assert.throws(() => normalizeDate('2026年9月1日', '第 2 列'), /第 2 列/);
  assert.throws(() => normalizeDate('26-09-01', 'x'), /格式/);
  assert.throws(() => normalizeDate('2026-09', 'x'), /格式/);
  assert.throws(() => normalizeDate('明年底', 'x'), /格式/);
});

test('normalizeDate：月／日超範圍與不存在的日子都要擋（2026-02-30 會被 Date 滾成 3/2）', () => {
  assert.throws(() => normalizeDate('2026-13-01', 'x'), /月份/);
  assert.throws(() => normalizeDate('2026-09-32', 'x'), /日期/);
  assert.throws(() => normalizeDate('2026-02-30', 'x'), /沒有這一天/);
});

test('parseCsv：讀出授權期間兩欄', () => {
  const rows = parseCsv('email,name,org,access_from,access_until\na@x.tw,甲,A,2026-09-01,2027-12-31\n');
  assert.deepEqual(rows, [{
    email: 'a@x.tw', name: '甲', org: 'A', accessFrom: '2026-09-01', accessUntil: '2027-12-31', canDownload: true,
  }]);
});

test('parseCsv：沒有那兩欄的舊 CSV 照樣讀得進來，期間視為不限', () => {
  const rows = parseCsv(CSV);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].accessFrom, null);
  assert.equal(rows[0].accessUntil, null);
});

test('parseCsv：只填一端也可以（另一端不限）', () => {
  const rows = parseCsv('email,access_from,access_until\na@x.tw,2026-09-01,\nb@x.tw,,2027-12-31\n');
  assert.deepEqual([rows[0].accessFrom, rows[0].accessUntil], ['2026-09-01', null]);
  assert.deepEqual([rows[1].accessFrom, rows[1].accessUntil], [null, '2027-12-31']);
});

test('parseCsv：起日晚於迄日要丟錯並指出是哪一列（那等於誰都進不來）', () => {
  assert.throws(
    () => parseCsv('email,access_from,access_until\na@x.tw,2027-12-31,2026-09-01\n'),
    /第 2 列.*晚於迄日/,
  );
});

test('parseCsv：日期錯要在解析階段就中止，不可以只回前面幾列（免得寫進一半）', () => {
  assert.throws(
    () => parseCsv('email,access_from\ngood@x.tw,2026-09-01\nbad@x.tw,壞日期\n'),
    /第 3 列/,
  );
});

test('inWindow：起日當天算開始、迄日當天整天都算在內、隔天才失效', () => {
  const row = { accessFrom: '2026-09-01', accessUntil: '2027-12-31' };
  assert.equal(inWindow(row, '2026-08-31'), false, '起日前一天');
  assert.equal(inWindow(row, '2026-09-01'), true, '起日當天');
  assert.equal(inWindow(row, '2027-12-31'), true, '迄日當天必須算在內');
  assert.equal(inWindow(row, '2028-01-01'), false, '迄日隔天');
});

test('inWindow：兩端皆空＝永遠在期間內', () => {
  assert.equal(inWindow({ accessFrom: null, accessUntil: null }, '1999-01-01'), true);
  assert.equal(inWindow({}, '2099-01-01'), true);
});

test('inWindow：只有一端時只看那一端', () => {
  assert.equal(inWindow({ accessFrom: '2026-09-01' }, '2099-01-01'), true);
  assert.equal(inWindow({ accessUntil: '2027-12-31' }, '1999-01-01'), true);
  assert.equal(inWindow({ accessUntil: '2027-12-31' }, '2028-01-01'), false);
});

test('describeWindow：兩端、單端、不限各有寫法', () => {
  assert.equal(describeWindow('2026-09-01', '2027-12-31'), '2026/09/01–2027/12/31');
  assert.equal(describeWindow('2026-09-01', null), '自 2026/09/01 起');
  assert.equal(describeWindow(null, '2027-12-31'), '至 2027/12/31 止');
  assert.equal(describeWindow(null, null), '不限');
});

test('diffRoster：期間外的人列入 outside，但不算 extra（不該被 --prune 停用）', () => {
  const csv = parseCsv('email,name,access_from,access_until\n'
    + 'in@x.tw,在期間內,2026-09-01,2027-12-31\n'
    + 'old@x.tw,已到期,2026-09-01,2026-09-30\n'
    + 'soon@x.tw,還沒開始,2027-01-01,2027-12-31\n');
  const table = csv.map((r) => ({ email: r.email, active: true }));
  const { extra, outside } = diffRoster(csv, table, '2026-10-15');
  assert.equal(extra.length, 0, '期間外不等於要停用');
  assert.deepEqual(outside.map((r) => r.email).sort(), ['old@x.tw', 'soon@x.tw']);
});

test('diffRoster：台北日期換一天，outside 就要跟著變（迄日當天還在期間內）', () => {
  const csv = parseCsv('email,access_until\na@x.tw,2027-12-31\n');
  assert.equal(diffRoster(csv, [], '2027-12-31').outside.length, 0);
  assert.equal(diffRoster(csv, [], '2028-01-01').outside.length, 1);
});

// ---- can_download（2026-11-30 新增）----

test('normalizeFlag：空白＝可下載；1／0 與常見寫法都收', () => {
  for (const v of ['', null, undefined, '1', ' 1 ', 'true', 'Y', '是']) assert.equal(normalizeFlag(v, 't'), true);
  for (const v of ['0', 'false', 'N', '否']) assert.equal(normalizeFlag(v, 't'), false);
});

test('normalizeFlag：打錯字要丟錯，不可以安靜地當成可下載', () => {
  for (const v of ['2', 'o', '1o', '-1']) assert.throws(() => normalizeFlag(v, '第 2 列 can_download'), /只能填 1 或 0/);
});

test('parseCsv：can_download 欄讀成 canDownload；缺欄的舊格式一律 true', () => {
  const rows = parseCsv('email,name,org,access_from,access_until,can_download\na@x.tw,甲,A,,,1\nb@x.tw,乙,B,,,0\nc@x.tw,丙,C,,,\n');
  assert.deepEqual(rows.map((r) => r.canDownload), [true, false, true]);
  assert.equal(parseCsv('email\nd@x.tw\n')[0].canDownload, true);
});

test('parseCsv：can_download 填錯時指出列號', () => {
  assert.throws(() => parseCsv('email,can_download\na@x.tw,1\nb@x.tw,x\n'), /第 3 列 can_download/);
});
