/**
 * TALM 出題工具（首部曲《物流運籌管理》）— Code（試算表選單）
 * ★ 移植自二部曲，未改邏輯。
 * 常數與核心邏輯在 Core.gs；本檔只負責選單 UI 與讀「出題設定」分頁。
 * 這是離線退路——網站或 Web App 故障時，仍能開試算表用選單出題。
 * 需與 Core.gs、Api.gs 放在同一個 Apps Script 專案。
 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('出題工具')
    .addItem('產生 Google 表單', 'generateForm')
    .addItem('檢查題庫統計', 'showStats')
    .addToUi();
}

/** 讀「出題設定」B2..B9 → cfg（選單一律 collectEmail=true） */
function readConfig_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CFG_SHEET);
  if (!sh) throw new Error('找不到「' + CFG_SHEET + '」分頁');
  const g = (r) => sh.getRange(r, 2).getValue();
  return {
    chapter:  Number(g(2)),
    nSingle:  Number(g(3)) || 0,
    ptSingle: Number(g(4)) || 0,
    nMulti:   Number(g(5)) || 0,
    ptMulti:  Number(g(6)) || 0,
    title:    String(g(7) || '').trim(),
    editors:  normalizeEmails_(g(8)),
    shuffle:  String(g(9) || '').trim() === '是',
    collectEmail: true,
  };
}

function generateForm() {
  const ui = SpreadsheetApp.getUi();
  try {
    const cfg = readConfig_();
    const maxCh = maxChapter_();
    if (!cfg.chapter || cfg.chapter < 1 || cfg.chapter > maxCh) {
      ui.alert('請在「出題設定」B2 填入 1–' + maxCh + ' 的章別。'); return;
    }
    cfg.createdBy = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail() || '';
    const r = createQuizForm_(cfg);
    writeDetail_(cfg.chapter, r.detail);   // 選單路徑仍寫「本次出題明細」分頁
    appendResultRow_(cfg, r, cfg.createdBy);
    ui.alert(
      '✅ 已產生：' + r.title + '\n\n' +
      '單選 ' + r.counts.single + ' 題 × ' + cfg.ptSingle + ' 分、複選 ' + r.counts.multiple + ' 題 × ' + cfg.ptMulti + ' 分，滿分 ' + r.totalPoints + ' 分。\n' +
      (r.warn.length ? '\n⚠ ' + r.warn.join('；') + '\n' : '') +
      '\n【編輯連結】\n' + r.editUrl +
      '\n\n【作答連結】\n' + r.pubUrl +
      '\n\n已共用（編輯權限）：' + (r.shared.join(', ') || '（未指定）') +
      (r.failed.length ? '\n共用失敗：' + r.failed.map((f) => f.email).join(', ') : '') +
      '\n\n正解與解析見「本次出題明細」分頁。Google 會自動批改，但成績預設「手動批閱後」才公布；'
      + '要讓作答者立刻看到分數，請到表單 設定 → 測驗 → 發布成績 改為「提交後立即公布成績」。'
    );
  } catch (e) {
    ui.alert('產生失敗：' + e.message);
  }
}

function showStats() {
  const stats = chapterStats_();
  let msg = '各章可用題數：\n\n';
  stats.forEach((s) => {
    msg += '第 ' + s.chapter + ' 章：單選 ' + s.single + '、複選 ' + s.multiple + '\n';
  });
  SpreadsheetApp.getUi().alert(msg);
}
