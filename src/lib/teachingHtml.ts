// 教學網頁線上閱讀前的處理（2026-11-30 作者指示：線上閱讀不提供列印／轉 PDF）
//
// 13 章教學網頁的原始檔都有一顆 <button onclick="window.print()">🖨 列印／存 PDF</button>。
// 原始檔（種子教師包）不改，改在網站取回之後、轉成 blob 之前處理：
//   1. 移除列印按鈕
//   2. window.print() 改為無作用；攔下 Ctrl／⌘＋P
//   3. 列印樣式把整頁隱藏 → 從瀏覽器選單列印也只會得到空白頁
// 限制：這擋的是「方便地整份列印／存 PDF」，擋不住截圖或另存網頁。

const NO_PRINT_STYLE = '<style id="lm-no-print">@media print{html,body{display:none!important}}</style>';
const NO_PRINT_SCRIPT =
  '<script id="lm-no-print-js">(function(){window.print=function(){};' +
  'addEventListener("keydown",function(e){if((e.ctrlKey||e.metaKey)&&(e.key==="p"||e.key==="P")){e.preventDefault();e.stopImmediatePropagation();}},true);' +
  'addEventListener("beforeprint",function(){document.documentElement.style.display="none";});' +
  'addEventListener("afterprint",function(){document.documentElement.style.display="";});})();</script>';

// 「展開：本章簡答題／英文術語」（<details class="qa">，在各章最後一張「本章總結」）：
// 投影片是固定 16:9 且 .sbody overflow:hidden，展開後的清單超出底邊就被切掉（2026-12-02 作者回報）。
// 處理：該張投影片有展開項時，內容區可捲動；展開時自動捲到清單；同一張只展開一項，避免太長。
// 用 document 的 capture 監聽 toggle（toggle 不冒泡），不改原始檔。
const QA_STYLE =
  '<style id="lm-qa-scroll">.slide:has(details[open]) .sbody{overflow-y:auto;overscroll-behavior:contain}</style>';
const QA_SCRIPT =
  '<script id="lm-qa-scroll-js">document.addEventListener("toggle",function(e){var d=e.target;' +
  'if(!d||d.tagName!=="DETAILS"||!d.open)return;var s=d.closest(".slide")||document;' +
  's.querySelectorAll("details[open]").forEach(function(o){if(o!==d)o.open=false;});' +
  'requestAnimationFrame(function(){d.scrollIntoView({block:"nearest",behavior:"smooth"});});},true);</script>';

export function fixDetails(html: string): string {
  if (html.includes('lm-qa-scroll')) return html;
  const out = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, QA_STYLE + '</head>') : QA_STYLE + html;
  return /<\/body>/i.test(out) ? out.replace(/<\/body>(?![\s\S]*<\/body>)/i, QA_SCRIPT + '</body>') : out + QA_SCRIPT;
}

export function stripPrint(html: string): string {
  let out = html.replace(/<button\b[^>]*onclick="[^"]*print\(\)[^"]*"[^>]*>[\s\S]*?<\/button>/gi, '');
  out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, NO_PRINT_STYLE + '</head>') : NO_PRINT_STYLE + out;
  // 腳本放在最前面（<head> 開頭），比頁面自己的腳本先執行
  out = /<head[^>]*>/i.test(out) ? out.replace(/<head[^>]*>/i, (m) => m + NO_PRINT_SCRIPT) : NO_PRINT_SCRIPT + out;
  return out;
}
