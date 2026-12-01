/**
 * TALM 出題工具（首部曲《物流運籌管理》）— Api（網頁應用程式端點）
 * ★ 移植自二部曲；service 名稱 talm-quiz-lm，權限查 is_lm_teacher()。
 * 部署為「網頁應用程式」後，教學網站 QuizBuilder.astro 呼叫此端點出題。
 *
 *   GET  ?action=ping                       → 健康檢查
 *   GET  ?action=stats                      → 各章可用題數 { ok, stats:[{chapter,single,multiple}] }
 *   GET  ?action=history&token=<jwt>        → 我的出題紀錄
 *   POST { token, config:{...} }            → 驗證登入後產生表單，回 { ok, result:{...} }
 *
 * 契約與 QuizBuilder.astro 一致：成功回 { ok:true, result }，失敗回 { ok:false, error, [errors|message] }。
 * Apps Script 無法自訂回應標頭與 HTTP 狀態碼，成敗一律看 payload.ok；前端以 text/plain POST 避開 CORS 預檢。
 * 需要 Core.gs 的函式與指令碼屬性 SUPABASE_URL / SUPABASE_ANON_KEY / ADMIN_EMAILS。
 */

function doGet(e) {
  const p = (e && e.parameter) || {};
  const action = p.action || 'ping';

  if (action === 'ping') {
    return json_({ ok: true, service: 'talm-quiz-lm', maxChapter: maxChapter_() });
  }
  if (action === 'stats') {
    return json_({ ok: true, stats: chapterStats_() });
  }
  if (action === 'history') {
    const email = verifySupabaseEmail_(p.token);
    if (!email) return json_({ ok: false, error: 'unauthorized' });
    return json_({ ok: true, history: historyFor_(email) });
  }
  return json_({ ok: false, error: 'bad_action', message: 'GET 支援 action=ping|stats|history。' });
}

function doPost(e) {
  try {
    let body = {};
    if (e && e.postData && e.postData.contents) {
      try { body = JSON.parse(e.postData.contents); }
      catch (err) { return json_({ ok: false, error: 'bad_json' }); }
    }

    // 也接受把 config 平鋪在最外層的舊格式，過渡期不報錯
    const token = body.token;
    const raw = body.config || body;

    if (String(body.action || '') === 'ping') {
      return json_({ ok: true, service: 'talm-quiz-lm', maxChapter: maxChapter_() });
    }

    // 1) 驗證登入者（Supabase access_token → email）
    const email = verifySupabaseEmail_(token);
    if (!email) return json_({ ok: false, error: 'unauthorized' });
    // 出題權限＝首部曲授權名單（Supabase lm_allowed_teachers，含授權期間）
    if (!isLmTeacher_(token, email)) {
      return json_({
        ok: false,
        error: 'server',
        message: '此帳號不在《物流運籌管理》授權教師名單內（或已超過授權期間）：' + email + '　如需授權請洽 AIBILA 研究室。',
      });
    }
    if (!rateLimitOk_(email)) return json_({ ok: false, error: 'rate_limited' });

    // 2) 設定正規化與驗證
    const cfg = normalizeConfig_(raw);
    const v = validateConfig_(cfg);
    if (!v.ok) return json_({ ok: false, error: 'invalid', errors: v.errors });

    // 3) 出題並回填紀錄；答案卷放回傳值的 detail[]
    const r = createQuizForm_({ ...cfg, createdBy: email });
    appendResultRow_(cfg, r, email);
    return json_({ ok: true, result: r });
  } catch (err) {
    return json_({ ok: false, error: 'server', message: String((err && err.message) || err) });
  }
}

/** 前端 config → 內部 cfg（editors 字串→陣列；型別轉換） */
function normalizeConfig_(raw) {
  raw = raw || {};
  return {
    chapter:  Number(raw.chapter),
    nSingle:  Number(raw.nSingle) || 0,
    ptSingle: Number(raw.ptSingle) || 0,
    nMulti:   Number(raw.nMulti) || 0,
    ptMulti:  Number(raw.ptMulti) || 0,
    title:    String(raw.title || '').trim(),
    editors:  normalizeEmails_(raw.editors),
    shuffle:  raw.shuffle === true || raw.shuffle === '是',
    collectEmail: raw.collectEmail !== false,
  };
}

/** 伺服器端設定驗證（前端 quizBuilder.ts 的鏡像，回 { ok, errors }） */
function validateConfig_(cfg) {
  const errors = {};
  const maxCh = maxChapter_() || 13;
  const ch = Number(cfg.chapter);
  const have = chapterStats_().map((x) => x.chapter);
  if (!(ch >= 1 && ch <= maxCh) || have.indexOf(ch) < 0) {
    errors.chapter = '題庫沒有第 ' + ch + ' 章（第 12 章不列入考試）';
  }

  const nS = Number(cfg.nSingle) || 0;
  const nM = Number(cfg.nMulti) || 0;
  if (nS < 0 || nM < 0) errors.count = '題數不可為負數';
  else if (nS + nM < 1) errors.count = '至少要出一題';

  if ((Number(cfg.ptSingle) || 0) < 0 || (Number(cfg.ptMulti) || 0) < 0) {
    errors.points = '配分不可為負數';
  }
  return { ok: Object.keys(errors).length === 0, errors: errors };
}

/** 以 JSON 回應（教學網站以 text/plain 呼叫可避免 CORS 預檢） */
function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
