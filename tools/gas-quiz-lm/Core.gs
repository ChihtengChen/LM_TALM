/**
 * TALM 出題工具（首部曲《物流運籌管理》）— Core（共用邏輯）
 *
 * ★ 移植自二部曲 AI_WMS_TMS 的 tools/gas-quiz/Core.gs（2026-12-01）。差異：
 *   - 出題權限查 public.is_lm_teacher()（首部曲名單 lm_allowed_teachers，含授權期間）
 *   - 表單說明的書名改為《物流運籌管理》
 *   - 題庫只有 A–D 選項、沒有第 12 章（不列入考試）
 *   這是另一個獨立的 Apps Script 專案，綁在另一份題庫試算表上，與二部曲互不影響。
 *
 * 被 Code.gs（試算表選單）與 Api.gs（網頁 API）共用。
 * Apps Script 各檔共享全域範圍，這裡的常數與函式可直接被其他兩檔呼叫。
 *
 * 設計：docs/superpowers/specs/2026-08-01-web-quiz-builder-design.md
 * 核心產物 createQuizForm_(cfg) 回傳 { title, counts, totalPoints, editUrl,
 *   pubUrl, shared[], failed[], warn[], detail[], collectEmail, chapter }，
 * 與網站 QuizBuilder.astro 期待的 result 形狀一致。
 */

const BANK_SHEET   = '題庫';
const CFG_SHEET    = '出題設定';
const RESULT_SHEET = '產生結果';
const DETAIL_SHEET = '本次出題明細';
const LETTERS = ['A', 'B', 'C', 'D', 'E'];

/** 讀某章題庫；回傳 { single:[], multiple:[] } */
function readBank_(chapter) {
  const sh = SpreadsheetApp.getActive().getSheetByName(BANK_SHEET);
  if (!sh) throw new Error('找不到「' + BANK_SHEET + '」分頁');
  const values = sh.getDataRange().getValues();
  values.shift(); // 表頭：章,題號,題型,題幹,A,B,C,D,E,答案,解析,難度,節次
  const toObj = (r) => ({
    ch: Number(r[0]), no: r[1], type: String(r[2]), stem: String(r[3]),
    options: { A: r[4], B: r[5], C: r[6], D: r[7], E: r[8] },
    answer: String(r[9]).toUpperCase(), explain: String(r[10] || ''),
    difficulty: r[11], section: r[12],
  });
  const rows = values.filter((r) => Number(r[0]) === chapter).map(toObj);
  return {
    single:   rows.filter((q) => q.type.indexOf('單') >= 0),
    multiple: rows.filter((q) => q.type.indexOf('複') >= 0),
  };
}

/** 題庫中最大的章號（供 ping 與範圍檢查） */
function maxChapter_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(BANK_SHEET);
  if (!sh) return 0;
  const vals = sh.getDataRange().getValues(); vals.shift();
  let mx = 0;
  vals.forEach((r) => { const c = Number(r[0]); if (c > mx) mx = c; });
  return mx;
}

/** 各章可用題數 → [{ chapter, single, multiple }]（供網站下拉即時提示） */
function chapterStats_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(BANK_SHEET);
  if (!sh) return [];
  const vals = sh.getDataRange().getValues(); vals.shift();
  const m = {};
  vals.forEach((r) => {
    const ch = Number(r[0]); if (!ch) return;
    m[ch] = m[ch] || { single: 0, multiple: 0 };
    const t = String(r[2]);
    if (t.indexOf('單') >= 0) m[ch].single++;
    else if (t.indexOf('複') >= 0) m[ch].multiple++;
  });
  return Object.keys(m).map((k) => Number(k)).sort((a, b) => a - b)
    .map((ch) => ({ chapter: ch, single: m[ch].single, multiple: m[ch].multiple }));
}

/** Fisher–Yates 抽 n 題 */
function sample_(arr, n) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a.slice(0, Math.max(0, Math.min(n, a.length)));
}

function correctLetters_(answer) {
  return String(answer).toUpperCase().match(/[A-E]/g) || [];
}

/**
 * 選項文字清理。題庫是從 docx／PDF 抽出來的，殘留兩種雜訊：
 *   1. 欄位標題混進值裡 → 「E 選項：Customer」應該只是「Customer」
 *   2. 出題者的批註沒刪 → 「盤（正確）」直接把答案印在選項上
 * 站上的 md 已清乾淨，但 GAS 讀的是 Google 試算表，那份可能還沒清，
 * 故在建表單前再擋一次——寧可重複，也不要把答案送到學生眼前。
 */
function cleanOptionText_(v) {
  return String(v == null ? '' : v)
    .replace(/^\s*[A-E]\s*選項\s*[:：]\s*/, '')
    .replace(/（\s*(?:正確|錯誤)\s*）\s*$/, '')
    .trim();
}

/** email 字串正規化為陣列（逗號、分號、空白、全形標點皆可分隔） */
function normalizeEmails_(v) {
  if (!v) return [];
  if (Array.isArray(v)) v = v.join(',');
  return String(v).split(/[,，;；\s]+/).map((s) => s.trim()).filter(Boolean);
}

/** 指令碼屬性 */
function scriptProp_(k) {
  return PropertiesService.getScriptProperties().getProperty(k);
}

/** 用 Supabase access_token 換回 email（驗證登入）；失敗回 null */
function verifySupabaseEmail_(token) {
  const url = scriptProp_('SUPABASE_URL');
  const anon = scriptProp_('SUPABASE_ANON_KEY');
  if (!url || !anon) throw new Error('尚未設定指令碼屬性 SUPABASE_URL / SUPABASE_ANON_KEY');
  if (!token) return null;
  const res = UrlFetchApp.fetch(url.replace(/\/+$/, '') + '/auth/v1/user', {
    method: 'get',
    headers: { apikey: anon, Authorization: 'Bearer ' + token },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) return null;
  const u = JSON.parse(res.getContentText() || '{}');
  return (u && u.email) ? String(u.email).toLowerCase() : null;
}

/**
 * 是否為首部曲有效授權教師（＝出題權限）。
 *
 * 直接問 Supabase 的 lm_allowed_teachers，讓「能取用受保護素材」與「能出題」共用同一份名單。
 * 先前這裡比對的是指令碼屬性 ADMIN_EMAILS，等於在 Supabase 之外另養一份名單，
 * 新增師資要改兩個地方、漏一邊就會出現「登得進來卻不能出題」。
 *
 * 呼叫的 public.is_lm_teacher() 是 security definer：lm_allowed_teachers 有 RLS，
 * 一般身分只讀得到自己那一列，得靠這個函式判斷（見 site-member/supabase/lm_teachers.sql）。
 * can_download 不影響出題（作者 2026-12-01 定案：只能線上看的教師也可以出題）。
 * 它的 execute 權限已 grant 給 authenticated，故用師資自己的 token 呼叫即可，
 * 不需要 service_role 金鑰——service_role 不該出現在這支腳本裡。
 *
 * 失敗一律回 false（擋下）而非放行：這是門禁，網路異常時該關門而不是開門。
 */
function isLmTeacher_(token, email) {
  const url = scriptProp_('SUPABASE_URL');
  const anon = scriptProp_('SUPABASE_ANON_KEY');
  if (!url || !anon) throw new Error('尚未設定指令碼屬性 SUPABASE_URL / SUPABASE_ANON_KEY');
  if (!token || !email) return false;

  const res = UrlFetchApp.fetch(url.replace(/\/+$/, '') + '/rest/v1/rpc/is_lm_teacher', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: anon, Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ p_email: email }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) return false;
  // RPC 回傳的是裸 JSON 布林值（true／false），不是物件
  return String(res.getContentText() || '').trim() === 'true';
}

/**
 * email 是否為管理員（ADMIN_EMAILS）。
 *
 * 注意：這不是出題權限——出題看 isLmTeacher_()。此處僅用於
 * 「能看全體出題紀錄」（historyFor_），是比授權教師更小的一圈人。
 * ADMIN_EMAILS 未設定時所有人都只看得到自己的紀錄，屬安全的預設。
 */
function isAdminEmail_(email) {
  const list = normalizeEmails_(String(scriptProp_('ADMIN_EMAILS') || '').toLowerCase());
  return !!email && list.indexOf(String(email).toLowerCase()) >= 0;
}

/** 每 email 每分鐘上限 10 次；快取故障不擋出題 */
function rateLimitOk_(email) {
  try {
    const cache = CacheService.getScriptCache();
    const key = 'rl_' + String(email || '').toLowerCase();
    const n = Number(cache.get(key) || 0);
    if (n >= 10) return false;
    cache.put(key, String(n + 1), 60);
    return true;
  } catch (err) {
    return true;
  }
}

/**
 * 核心：依 cfg 產生一份自動評分測驗表單，共用給師資。
 * cfg = { chapter, nSingle, ptSingle, nMulti, ptMulti, title, editors:[],
 *         shuffle, collectEmail, createdBy }
 * 回傳 result 物件（含 detail 答案卷）；失敗會 throw。
 */
function createQuizForm_(cfg) {
  if (!cfg.chapter || cfg.chapter < 1) throw new Error('章別必須是正整數');
  if ((Number(cfg.nSingle) || 0) + (Number(cfg.nMulti) || 0) <= 0) {
    throw new Error('單選與複選題數至少要有一項大於 0');
  }

  const bank = readBank_(cfg.chapter);
  if (!bank.single.length && !bank.multiple.length) {
    throw new Error('題庫中找不到第 ' + cfg.chapter + ' 章的題目');
  }

  const singles = sample_(bank.single, cfg.nSingle);
  const multis  = sample_(bank.multiple, cfg.nMulti);
  let picked = singles.concat(multis);
  if (cfg.shuffle) picked = sample_(picked, picked.length);

  const warn = [];
  if (cfg.nSingle > bank.single.length) warn.push('單選只有 ' + bank.single.length + ' 題可抽（要 ' + cfg.nSingle + '）');
  if (cfg.nMulti  > bank.multiple.length) warn.push('複選只有 ' + bank.multiple.length + ' 題可抽（要 ' + cfg.nMulti + '）');

  const who = cfg.createdBy || '';
  const tz = Session.getScriptTimeZone() || 'Asia/Taipei';
  const stamp = Utilities.formatDate(new Date(), tz, 'MMdd HH:mm');
  const title = String(cfg.title || '').trim()
    || ('第 ' + cfg.chapter + ' 章 隨堂測驗（' + (who ? who + ' ' : '') + stamp + '）');

  const collectEmail = cfg.collectEmail !== false;

  const form = FormApp.create(title);
  form.setIsQuiz(true);                    // 測驗模式：自動評分
  form.setCollectEmail(collectEmail);      // 收集作答者 email（會要求 Google 登入）
  form.setDescription(
    '《物流運籌管理》第 ' + cfg.chapter + ' 章　自動評分測驗。複選題須全部選對才給分。'
    + (who ? '（產生者：' + who + '）' : '')
  );
  // 不收 email 時作答者不必登入 Google，代價是成績對不上人，故自動補一題必填姓名／學號
  if (!collectEmail) {
    form.addTextItem().setTitle('姓名／學號').setRequired(true);
  }

  const detail = [];
  let seq = 1;
  picked.forEach((q) => {
    // 先清理再判空：清掉「E 選項：」後若整格只剩空白，那一格本來就沒有選項
    const opts = LETTERS.filter((l) => cleanOptionText_(q.options[l]) !== '');
    const correct = correctLetters_(q.answer);
    const isSingle = q.type.indexOf('單') >= 0;
    const item = isSingle ? form.addMultipleChoiceItem() : form.addCheckboxItem();
    item.setTitle('（第 ' + q.no + ' 題' + (isSingle ? '' : '・複選') + '）' + q.stem);
    item.setChoices(opts.map((l) => item.createChoice(cleanOptionText_(q.options[l]), correct.indexOf(l) >= 0)));
    item.setPoints(isSingle ? cfg.ptSingle : cfg.ptMulti);
    item.setRequired(true);
    if (q.explain) {
      const fb = FormApp.createFeedback().setText('正解：' + q.answer + '\n' + q.explain).build();
      item.setFeedbackForCorrect(fb);
      item.setFeedbackForIncorrect(fb);
    }
    detail.push({
      seq: seq++, no: q.no, type: isSingle ? '單選' : '複選',
      points: isSingle ? cfg.ptSingle : cfg.ptMulti,
      answer: q.answer, stem: q.stem, explain: q.explain || '',
    });
  });

  const file = DriveApp.getFileById(form.getId());
  const shared = [];
  const failed = [];
  (cfg.editors || []).forEach((e) => {
    try { file.addEditor(e); shared.push(e); }
    catch (err) { failed.push({ email: e, reason: String((err && err.message) || err) }); }
  });

  const counts = { single: singles.length, multiple: multis.length };
  const totalPoints = singles.length * (Number(cfg.ptSingle) || 0)
    + multis.length * (Number(cfg.ptMulti) || 0);

  return {
    title: title, chapter: cfg.chapter, counts: counts, totalPoints: totalPoints,
    editUrl: form.getEditUrl(), pubUrl: form.getPublishedUrl(),
    shared: shared, failed: failed, warn: warn, detail: detail,
    collectEmail: collectEmail,
  };
}

/** 回填「產生結果」一列（第 8 欄＝產生者） */
function appendResultRow_(cfg, r, producer) {
  const rs = SpreadsheetApp.getActive().getSheetByName(RESULT_SHEET);
  if (!rs) return;
  rs.appendRow([
    new Date(), cfg.chapter,
    r.counts.single + '題/' + cfg.ptSingle + '分',
    r.counts.multiple + '題/' + cfg.ptMulti + '分',
    r.editUrl, r.pubUrl, (r.shared || []).join(', '),
    producer || '',   // 第 8 欄：產生者（選單＝執行帳號、API＝登入師資）
  ]);
}

/** 「產生結果」出題紀錄，依 email 過濾（管理員看全部）；供 doGet?action=history */
function historyFor_(email) {
  const rs = SpreadsheetApp.getActive().getSheetByName(RESULT_SHEET);
  if (!rs) return [];
  const vals = rs.getDataRange().getValues(); vals.shift();
  const admin = isAdminEmail_(email);
  const me = String(email || '').toLowerCase();
  const out = [];
  vals.forEach((r) => {
    const producer = String(r[7] || '');
    if (admin || producer.toLowerCase() === me) {
      out.push({
        time: r[0], chapter: r[1], single: r[2], multiple: r[3],
        editUrl: r[4], pubUrl: r[5], shared: r[6], producer: producer,
      });
    }
  });
  return out;
}

/** 教師版答案卷（覆寫「本次出題明細」）——選單路徑用；API 路徑改回傳 detail[] */
function writeDetail_(chapter, detail) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(DETAIL_SHEET);
  if (!sh) sh = ss.insertSheet(DETAIL_SHEET);
  sh.clear();
  sh.appendRow(['第 ' + chapter + ' 章　本次出題答案卷　' + new Date().toLocaleString()]);
  sh.appendRow(['序', '原題號', '題型', '配分', '正解', '題幹', '解析']);
  (detail || []).forEach((d) => sh.appendRow([d.seq, d.no, d.type, d.points, d.answer, d.stem, d.explain]));
  sh.setColumnWidth(6, 420); sh.setColumnWidth(7, 420);
  sh.getRange(2, 1, 1, 7).setFontWeight('bold').setBackground('#EEF3F9');
}
