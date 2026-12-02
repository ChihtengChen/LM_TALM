// src/lib/teachingHtml.ts：線上閱讀移除列印功能（npm test）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripPrint, fixDetails } from '../src/lib/teachingHtml.ts';

const SAMPLE = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>x{}</style></head><body>' +
  '<div class="bar"><button id="pres">▶ 投影模式</button> <button onclick="window.print()">🖨 列印／存 PDF</button></div>' +
  '<script>document.getElementById("pres")</script></body></html>';

test('stripPrint：移除列印按鈕，其他按鈕保留', () => {
  const out = stripPrint(SAMPLE);
  assert.doesNotMatch(out, /列印／存 PDF/);
  assert.doesNotMatch(out, /onclick="window\.print\(\)"/);
  assert.match(out, /投影模式/);
});

test('stripPrint：加上列印隱藏樣式，且停用腳本在頁面腳本之前', () => {
  const out = stripPrint(SAMPLE);
  assert.match(out, /@media print\{html,body\{display:none!important\}\}/);
  assert.ok(out.indexOf('lm-no-print-js') < out.indexOf('getElementById("pres")'));
  assert.ok(out.indexOf('lm-no-print-js') < out.indexOf('<style>x{}'));
});

test('stripPrint：重複處理不會壞（按鈕已不在，仍是合法 HTML）', () => {
  const twice = stripPrint(stripPrint(SAMPLE));
  assert.doesNotMatch(twice, /列印／存 PDF/);
  assert.match(twice, /<\/html>$/);
});

test('fixDetails：加上展開捲動樣式與腳本，腳本在 </body> 前，重複處理只加一次', () => {
  const out = fixDetails(SAMPLE);
  assert.match(out, /lm-qa-scroll"/);
  assert.ok(out.indexOf('lm-qa-scroll-js') < out.indexOf('</body>'));
  assert.ok(out.indexOf('getElementById("pres")') < out.indexOf('lm-qa-scroll-js'));
  const twice = fixDetails(out);
  assert.equal(twice, out);
});
