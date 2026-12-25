// 登入了但不能看內容時的說明頁。不含任何教材內容，也不載入站上的 CSS／JS。
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slash = (d) => String(d).replace(/-/g, '/');

function page(title, lead, contactTitle) {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)}｜物流運籌管理 第三版</title><style>
body{margin:0;background:#f5f7fa;color:#1f2933;font:16px/1.8 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif}
main{max-width:560px;margin:0 auto;padding:48px 20px}
.card{background:#fff;border:1px solid #d9e0e7;border-radius:12px;padding:28px}
h1{font-size:1.4rem;margin:0 0 12px}h2{font-size:1.05rem;margin:24px 0 8px}
ul{margin:0;padding-left:1.3em}a{color:#0b5cad}.out{display:inline-block;margin-top:24px}
</style></head><body><main><div class="card"><h1>${esc(title)}</h1><p>${lead}</p>
<h2>${esc(contactTitle)}</h2><ul>
<li>書籍教學採用：<a href="https://www.chwa.com.tw/newUN/#/contactUs" rel="noopener">全華圖書 聯絡我們</a></li>
<li>證照輔導推廣：宇柏資訊 Annie　<a href="mailto:annie@mail.ipacs.com.tw">annie@mail.ipacs.com.tw</a></li>
<li>其他相關聯繫：<a href="mailto:service@ctone.com.tw">service@ctone.com.tw</a></li></ul>
<p>不需登入即可瀏覽：<a href="/cases/">第五篇 案例篇</a>、<a href="/errata/">勘誤與補充</a>、<a href="/ksa/">職能 KSA</a></p>
<a class="out" href="/api/logout">改用其他帳號登入</a></div></main></body></html>`;
}

export function notEnrolledPage(email) {
  return page('此帳號尚未開通本站',
    `目前登入的帳號（${esc(email || '未知')}）不在《物流運籌管理》第三版的授權名單內。若你有其他已授權的 email，請改用該帳號登入。`,
    '申請開通請洽');
}

export function outsidePage({ from, until, side }) {
  return side === 'before'
    ? page('授權尚未開始', `你的授權自 ${esc(slash(from))} 起生效，屆時即可瀏覽教材內容。`, '有任何疑問請洽')
    : page('授權期間已結束', `你的授權已於 ${esc(slash(until))} 到期，感謝你的使用。續約後即可繼續瀏覽教材內容，原有的作答紀錄都會保留。`, '續約請洽');
}
