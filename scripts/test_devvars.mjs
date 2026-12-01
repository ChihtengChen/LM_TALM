// scripts/devvars.mjs 的純函式測試（node --test）
//   npm test
// 這裡守的是「金鑰明明填了卻讀不到／讀成錯的值」那一類錯 —— 它的症狀是一句
// 沒頭沒尾的 401，從訊息完全看不出問題出在解析。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseDevVars, loadDevVars } from './devvars.mjs';

test('parseDevVars：基本 KEY=VALUE', () => {
  assert.deepEqual(parseDevVars('SUPABASE_URL=https://x.supabase.co\n'), {
    SUPABASE_URL: 'https://x.supabase.co',
  });
});

test('parseDevVars：忽略空行與 # 註解', () => {
  const out = parseDevVars('# 說明\n\nA=1\n   # 縮排註解\nB=2\n');
  assert.deepEqual(out, { A: '1', B: '2' });
});

test('parseDevVars：去掉從後台複製時被順手包上的引號', () => {
  assert.equal(parseDevVars('K="abc.def"\n').K, 'abc.def');
  assert.equal(parseDevVars("K='abc.def'\n").K, 'abc.def');
});

test('parseDevVars：容許貼上時帶進來的 export 前綴', () => {
  assert.equal(parseDevVars('export K=v\n').K, 'v');
});

test('parseDevVars：JWT 裡的 = 補位字元不可被當成分隔符切掉', () => {
  const jwt = 'eyJhbGci.eyJyb2xl.c2ln==';
  assert.equal(parseDevVars(`SUPABASE_SERVICE_ROLE_KEY=${jwt}\n`).SUPABASE_SERVICE_ROLE_KEY, jwt);
});

test('parseDevVars：去掉記事本另存 UTF-8 會加的 BOM，否則第一個鍵名讀不到', () => {
  assert.deepEqual(parseDevVars('﻿A=1\n'), { A: '1' });
});

test('parseDevVars：未加引號的值截掉行尾註解；加了引號則原樣保留', () => {
  assert.equal(parseDevVars('K=v  # 說明\n').K, 'v');
  assert.equal(parseDevVars('K="v  # 不是註解"\n').K, 'v  # 不是註解');
});

test('parseDevVars：CRLF 不會在值尾巴留下 \\r', () => {
  assert.equal(parseDevVars('K=v\r\n').K, 'v');
});

test('loadDevVars：.dev.vars 勝過 .env，但都不覆寫已設定的環境變數', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'devvars-'));
  writeFileSync(join(dir, '.dev.vars'), 'FROM_DEVVARS=1\nBOTH=devvars\nALREADY_SET=file\n');
  writeFileSync(join(dir, '.env'), 'FROM_ENV=1\nBOTH=env\n');

  const keys = ['FROM_DEVVARS', 'FROM_ENV', 'BOTH', 'ALREADY_SET'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  t.after(() => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  for (const k of keys) delete process.env[k];

  process.env.ALREADY_SET = 'shell'; // 當場設定的值必須勝出
  loadDevVars(dir);

  assert.equal(process.env.FROM_DEVVARS, '1');
  assert.equal(process.env.FROM_ENV, '1', '.env 也要讀，非 PUBLIC_* 的值維運腳本用得到');
  assert.equal(process.env.BOTH, 'devvars', '兩邊都有時以 .dev.vars 為準');
  assert.equal(process.env.ALREADY_SET, 'shell', '既有環境變數不可被檔案覆寫');
});

test('loadDevVars：兩個檔案都不存在時靜靜跳過（CI 就是這種情況）', () => {
  assert.deepEqual(loadDevVars(mkdtempSync(join(tmpdir(), 'devvars-empty-'))), []);
});
