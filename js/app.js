/**
 * 活体演算纸：主交互控制器（桌面三栏实时纸面 + iPhone 原生双模式操控台与本机双存）
 */
(function () {
  'use strict';

  const U = window.LivingPadUnits;
  const E = window.LivingPadEngine;
  const T = window.LivingPadTemplates;
  const Charts = window.LivingPadCharts;
  const QR = window.LivingPadQR;
  const Store = window.LivingPadStore;

  const STORAGE_KEY = 'living_scratchpad_state_v1';

  // 手机源码模式算式符号条
  const MOBILE_SYMBOLS = [
    { label: '=', insert: ' = ' },
    { label: '[..]', insert: ' [0..100, 1]' },
    { label: '+', insert: ' + ' },
    { label: '-', insert: ' - ' },
    { label: '*', insert: ' * ' },
    { label: '/', insert: ' / ' },
    { label: '()', insert: '()', cursorBack: 1 },
    { label: '%', insert: '%' },
    { label: '元', insert: '元' },
    { label: 'to', insert: ' to ' },
    { label: '||', insert: ' || ' },
    { label: 'kΩ', insert: 'kΩ' },
    { label: 'μF', insert: 'μF' },
    { label: '总计', insert: '总计' },
    { label: '换行', insert: '\n' },
  ];

  // ==================== 状态初始化 ====================
  let hasInitialLocalSave = false;
  let state = loadState();
  let lastEval = null;
  let activeSliderLine = -1;
  let pinnedWidgetLine = -1;
  let mobileMode = 'live'; // 'live' | 'source'
  let redrawers = [];
  let mobileRedrawers = [];
  let toastTimer = null;
  let idbSaveTimer = null;
  let saveSeq = 0;
  let widgetsForcedHidden = false;
  let lastMobileDocSig = '';
  const abBaselines = new Map();
  let currentAbDiff = { status: 'none', changedCount: 0, deltas: new Map() };

  function isMobileViewport() {
    return window.matchMedia('(max-width: 820px)').matches;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
          hasInitialLocalSave = true;
          return {
            pages: parsed.pages,
            activeId: parsed.activeId || parsed.pages[0].id,
            theme: parsed.theme === 'dark' ? 'dark' : 'light',
            fontSize: parsed.fontSize || 15,
            sidebarOpen: parsed.sidebarOpen !== false,
          };
        }
      }
    } catch (_) {
      // 忽略损坏存档
    }
    return {
      pages: T.DEFAULT_PAGES.map((p) => Object.assign({}, p)),
      activeId: T.DEFAULT_PAGES[0].id,
      theme: 'light',
      fontSize: 15,
      sidebarOpen: true,
    };
  }

  function formatClockTime(dateObj) {
    const d = dateObj || new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatLocalDateTime(isoStr) {
    const d = isoStr ? new Date(isoStr) : new Date();
    if (Number.isNaN(d.getTime())) return String(isoStr || '').replace('T', ' ').slice(0, 16);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function updateSaveStatus(drawerLabel, sidebarLabel, tone) {
    const mode = tone || 'normal';
    if (el.saveStatusLine) {
      el.saveStatusLine.textContent = drawerLabel;
      el.saveStatusLine.classList.toggle('is-warn', mode === 'warn');
      el.saveStatusLine.classList.toggle('is-err', mode === 'err');
    }
    if (el.sidebarSaveNote) {
      el.sidebarSaveNote.textContent = sidebarLabel || drawerLabel;
      el.sidebarSaveNote.classList.toggle('is-warn', mode === 'warn');
      el.sidebarSaveNote.classList.toggle('is-err', mode === 'err');
    }
  }

  function saveState(immediateIdb) {
    let lsOk = false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      lsOk = true;
    } catch (_) {
      lsOk = false;
    }

    const seq = ++saveSeq;
    const nowStr = formatClockTime();
    const hasIdb = Boolean(Store && Store.saveStateBackup && typeof indexedDB !== 'undefined');

    if (!hasIdb) {
      if (lsOk) {
        updateSaveStatus(`仅主存已保存（当前环境无 IndexedDB，${nowStr}）`, `仅主存已保存（${nowStr}）`, 'warn');
      } else {
        updateSaveStatus('本机写入受限，当前仅在内存中，请立即导出 JSON 文件', '存储受限，仅在内存中', 'err');
      }
      return;
    }

    if (lsOk) {
      updateSaveStatus(`主存已保存，双存同步中（${nowStr}）`, '主存已保存，双存同步中', 'normal');
    } else {
      updateSaveStatus(`主存写入受限，正在尝试 IndexedDB 备份（${nowStr}）`, '主存受限，正在写入备份', 'warn');
    }

    const runIdb = () => {
      Store.saveStateBackup(state)
        .then((idbOk) => {
          if (seq !== saveSeq) return;
          const doneStr = formatClockTime();
          if (lsOk && idbOk) {
            updateSaveStatus(`已双保险保存至本机（${doneStr}）`, `已双保险保存（${doneStr}）`, 'normal');
          } else if (lsOk && !idbOk) {
            updateSaveStatus('仅主存已保存（IndexedDB 写入失败，建议定期导出）', '仅主存已保存（备份失败）', 'warn');
          } else if (!lsOk && idbOk) {
            updateSaveStatus('仅 IndexedDB 已保存（主存受限，建议导出备份）', '仅 IndexedDB 已保存', 'warn');
          } else {
            updateSaveStatus('本机写入受限，当前仅在内存中，请立即导出 JSON 文件', '写入受限，仅在内存中', 'err');
          }
        })
        .catch(() => {
          if (seq !== saveSeq) return;
          if (lsOk) {
            updateSaveStatus('仅主存已保存（IndexedDB 写入异常，建议定期导出）', '仅主存已保存（备份异常）', 'warn');
          } else {
            updateSaveStatus('本机写入受限，当前仅在内存中，请立即导出 JSON 文件', '写入受限，仅在内存中', 'err');
          }
        });
    };

    clearTimeout(idbSaveTimer);
    if (immediateIdb) {
      runIdb();
    } else {
      idbSaveTimer = setTimeout(runIdb, 350);
    }
  }

  function getActivePage() {
    return state.pages.find((p) => p.id === state.activeId) || state.pages[0];
  }

  // ==================== DOM 引用 ====================
  const el = {
    metaTheme: document.getElementById('meta-theme-color'),
    shell: document.getElementById('app-shell'),
    sidebar: document.getElementById('sidebar'),
    sidebarBackdrop: document.getElementById('sidebar-backdrop'),
    btnCloseSidebarMobile: document.getElementById('btn-close-sidebar-mobile'),
    pageList: document.getElementById('page-list'),
    btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
    btnNewPage: document.getElementById('btn-new-page'),
    btnResetDemos: document.getElementById('btn-reset-demos'),
    pageTitle: document.getElementById('page-title-input'),

    // 手机顶栏专属
    mobileModeSeg: document.getElementById('mobile-mode-seg'),
    btnAbMobile: document.getElementById('btn-ab-mobile'),
    btnSaveMobile: document.getElementById('btn-save-mobile'),
    btnToolsMobile: document.getElementById('btn-tools-mobile'),

    // 桌面顶栏专属
    btnFontDec: document.getElementById('btn-font-dec'),
    btnFontInc: document.getElementById('btn-font-inc'),
    btnCopyMd: document.getElementById('btn-copy-md'),
    btnExportJson: document.getElementById('btn-export-json'),
    btnImportJson: document.getElementById('btn-import-json'),
    fileImport: document.getElementById('file-import-json'),
    btnAbLock: document.getElementById('btn-ab-lock'),
    btnAbLockLabel: document.getElementById('btn-ab-lock-label'),
    btnToggleWidgets: document.getElementById('btn-toggle-widgets'),
    btnLanQr: document.getElementById('btn-lan-qr'),
    btnHelp: document.getElementById('btn-help'),
    btnTheme: document.getElementById('btn-theme'),
    sidebarSaveNote: document.getElementById('sidebar-save-note'),

    // A/B 锁定对照栏
    abCompareBar: document.getElementById('ab-compare-bar'),
    abBarStatus: document.getElementById('ab-bar-status'),
    btnAbRelock: document.getElementById('btn-ab-relock'),
    btnAbRestore: document.getElementById('btn-ab-restore'),
    btnAbExit: document.getElementById('btn-ab-exit'),

    // 手机交互操控页与钉选图表
    mobilePinnedDock: document.getElementById('mobile-pinned-dock'),
    pinnedDockTitle: document.getElementById('pinned-dock-title'),
    btnUnpinChart: document.getElementById('btn-unpin-chart'),
    mobilePinnedBody: document.getElementById('mobile-pinned-body'),
    mobileLiveSheet: document.getElementById('mobile-live-sheet'),
    mobileLiveList: document.getElementById('mobile-live-list'),
    btnLiveAddLine: document.getElementById('btn-live-add-line'),
    btnLiveSnap: document.getElementById('btn-live-snap'),

    // 源码纸面与手机光标实时结果条
    snippetBar: document.getElementById('snippet-bar'),
    paperScroll: document.getElementById('paper-scroll'),
    editorWrap: document.getElementById('editor-wrap'),
    editorHighlight: document.getElementById('editor-highlight'),
    editor: document.getElementById('pad-editor'),
    resultsColumn: document.getElementById('results-column'),
    cursorPreviewLabel: document.getElementById('cursor-preview-label'),
    cursorPreviewVal: document.getElementById('cursor-preview-val'),
    mobileSymBar: document.getElementById('mobile-sym-bar'),
    btnDoneEditing: document.getElementById('btn-done-editing'),

    // 桌面实时视图列与底栏
    widgetsPane: document.getElementById('widgets-pane'),
    widgetsBody: document.getElementById('widgets-body'),
    widgetsEmpty: document.getElementById('widgets-empty'),
    btnInsertDemoPlot: document.getElementById('btn-insert-demo-plot'),
    btnCloseWidgets: document.getElementById('btn-close-widgets'),
    footerSummary: document.getElementById('footer-summary'),
    footerErrorBtn: document.getElementById('footer-error-btn'),

    // 存档、导出与语法抽屉
    helpDrawer: document.getElementById('help-drawer'),
    btnCloseHelp: document.getElementById('btn-close-help'),
    saveStatusLine: document.getElementById('save-status-line'),
    btnSnapNow: document.getElementById('btn-snap-now'),
    btnMCopyMd: document.getElementById('btn-m-copy-md'),
    btnMExport: document.getElementById('btn-m-export'),
    btnMExportMd: document.getElementById('btn-m-export-md'),
    btnMImport: document.getElementById('btn-m-import'),
    btnMTheme: document.getElementById('btn-m-theme'),
    snapshotList: document.getElementById('snapshot-list'),

    // 扫码弹窗与轻提示
    lanModal: document.getElementById('lan-modal'),
    btnCloseLan: document.getElementById('btn-close-lan'),
    lanQrBox: document.getElementById('lan-qr-box'),
    lanUrlInput: document.getElementById('lan-url-input'),
    btnCopyLan: document.getElementById('btn-copy-lan'),
    lanHint: document.getElementById('lan-hint'),
    toast: document.getElementById('toast'),
  };

  // ==================== 轻提示、复制与 iPhone 原生文件保存 ====================
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.remove('is-visible');
    }, 1800);
  }

  function copyText(text, label) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => showToast(label || `已复制 ${text}`),
        () => fallbackCopy(text, label)
      );
    } else {
      fallbackCopy(text, label);
    }
  }

  function fallbackCopy(text, label) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(label || `已复制 ${text}`);
    } catch (_) {
      showToast('复制失败，请手动复制');
    }
    document.body.removeChild(ta);
  }

  async function shareOrDownloadFile(filename, contentStr, mimeType, successMsg) {
    const blob = new Blob([contentStr], { type: mimeType || 'text/plain;charset=utf-8' });
    // iPhone 上优先拉起原生系统分享面板（可直接点「存储到文件」存进 iCloud / 我的 iPhone）
    if (isMobileViewport() && navigator.share && typeof File !== 'undefined') {
      try {
        const file = new File([blob], filename, { type: mimeType || 'text/plain' });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: filename });
          showToast(successMsg || `已保存 ${filename}`);
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    showToast(successMsg || `已导出 ${filename}`);
  }

  // ==================== 主题、字号与 iOS 状态栏联动 ====================
  function applyThemeAndFont() {
    document.documentElement.setAttribute('data-theme', state.theme);
    if (el.metaTheme) {
      el.metaTheme.setAttribute('content', state.theme === 'dark' ? '#0A0E17' : '#EAF0FA');
    }
    const statusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (statusMeta) {
      statusMeta.setAttribute('content', state.theme === 'dark' ? 'black-translucent' : 'default');
    }
    document.documentElement.style.setProperty('--editor-size', `${state.fontSize}px`);
    document.documentElement.style.setProperty('--editor-lh', `${Math.round(state.fontSize * 2.05)}px`);
    el.shell.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
    redrawers.forEach((fn) => fn && fn());
    mobileRedrawers.forEach((fn) => fn && fn());
    requestAnimationFrame(syncLineHeights);
  }

  // ==================== 手机双模式切换与 visualViewport 键盘避让 ====================
  function setMobileMode(mode) {
    mobileMode = mode === 'source' ? 'source' : 'live';
    el.shell.setAttribute('data-mobile-mode', mobileMode);
    if (el.mobileModeSeg) {
      el.mobileModeSeg.querySelectorAll('[data-mmode]').forEach((b) => {
        b.classList.toggle('is-active', b.getAttribute('data-mmode') === mobileMode);
      });
    }
    if (mobileMode === 'live') {
      el.editor.blur();
      if (lastEval) {
        lastMobileDocSig = '';
        renderMobileLiveSheet(lastEval, -1);
        renderPinnedDock(lastEval);
      }
    } else {
      updateCursorPreview();
      requestAnimationFrame(syncSourceHeightOnly);
    }
  }

  function syncVisualViewportHeight() {
    if (!isMobileViewport()) {
      document.documentElement.style.removeProperty('--vvh');
      return;
    }
    const vv = window.visualViewport;
    if (vv && vv.height > 120) {
      document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      window.scrollTo(0, 0);
    }
  }

  function closeMobileSidebar() {
    el.shell.classList.remove('mobile-sidebar-open');
  }

  // ==================== 本机快照保存与列表渲染 ====================
  async function createManualSnapshot() {
    saveState(true);
    if (!Store || !Store.createSnapshot) {
      showToast('已保存到本机');
      return;
    }
    try {
      await Store.createSnapshot(getActivePage());
      await renderSnapshotList();
      showToast(`已保存本机快照（${formatClockTime()}）`);
    } catch (_) {
      showToast('已保存当前演算页至本机');
    }
  }

  async function renderSnapshotList() {
    if (!el.snapshotList || !Store || !Store.listSnapshots) return;
    const list = await Store.listSnapshots();
    el.snapshotList.innerHTML = '';
    if (list.length === 0) {
      el.snapshotList.innerHTML = '<div class="snap-empty">尚未创建手动快照，点上方「立即存为快照」可随时保留版本节点。</div>';
      return;
    }
    list.slice(0, 8).forEach((snap) => {
      const row = document.createElement('div');
      row.className = 'snap-row';
      const timeStr = formatLocalDateTime(snap.savedAt);
      row.innerHTML = `
        <div class="snap-meta">
          <div class="snap-title">${escapeHtml(snap.title || '未命名演算页')}</div>
          <div class="snap-time">${escapeHtml(timeStr)}</div>
        </div>
        <div class="snap-actions">
          <button type="button" class="widget-line-btn snap-restore">恢复</button>
          <button type="button" class="widget-line-btn snap-del">删除</button>
        </div>
      `;
      row.querySelector('.snap-restore').addEventListener('click', () => {
        const page = getActivePage();
        page.title = snap.title || page.title;
        page.content = snap.content || '';
        pinnedWidgetLine = -1;
        saveState(true);
        loadActivePage();
        el.helpDrawer.classList.remove('is-open');
        if (isMobileViewport()) setMobileMode('live');
        showToast(`已恢复快照「${page.title}」`);
      });
      row.querySelector('.snap-del').addEventListener('click', async () => {
        await Store.deleteSnapshot(snap.id);
        renderSnapshotList();
        showToast('已删除该条快照');
      });
      el.snapshotList.appendChild(row);
    });
  }

  // ==================== 左侧笔记本目录 ====================
  function renderPageList() {
    el.pageList.innerHTML = '';
    state.pages.forEach((page) => {
      const li = document.createElement('div');
      li.className = 'page-item' + (page.id === state.activeId ? ' is-active' : '');

      const titleBtn = document.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'page-item-btn';
      titleBtn.textContent = page.title || '未命名演算页';
      titleBtn.addEventListener('click', () => {
        state.activeId = page.id;
        widgetsForcedHidden = false;
        pinnedWidgetLine = -1;
        saveState();
        closeMobileSidebar();
        loadActivePage();
        if (isMobileViewport()) setMobileMode('live');
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'page-del-btn';
      delBtn.title = '删除该页';
      delBtn.setAttribute('aria-label', '删除该页');
      delBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.pages.length <= 1) {
          showToast('至少保留一页演算纸');
          return;
        }
        const idx = state.pages.findIndex((p) => p.id === page.id);
        abBaselines.delete(page.id);
        state.pages.splice(idx, 1);
        if (state.activeId === page.id) {
          state.activeId = state.pages[Math.max(0, idx - 1)].id;
        }
        pinnedWidgetLine = -1;
        saveState(true);
        loadActivePage();
      });

      li.append(titleBtn, delBtn);
      el.pageList.appendChild(li);
    });
  }

  // ==================== 快捷插入条与手机符号条 ====================
  function renderSnippetBar() {
    el.snippetBar.innerHTML = '';
    T.SNIPPETS.forEach((sn) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'snippet-btn';
      btn.textContent = sn.label;
      btn.addEventListener('click', () => insertAtCursor(sn.text));
      el.snippetBar.appendChild(btn);
    });
  }

  function renderMobileSymbolBar() {
    el.mobileSymBar.innerHTML = '';
    MOBILE_SYMBOLS.forEach((sym) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sym-key';
      btn.textContent = sym.label;
      btn.addEventListener('pointerdown', (e) => e.preventDefault());
      btn.addEventListener('click', () => insertAtCursor(sym.insert, sym.cursorBack || 0));
      el.mobileSymBar.appendChild(btn);
    });
  }

  function insertAtCursor(snippet, cursorBack) {
    const ta = el.editor;
    const start = ta.selectionStart != null ? ta.selectionStart : ta.value.length;
    const end = ta.selectionEnd != null ? ta.selectionEnd : ta.value.length;
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    ta.value = before + snippet + after;
    const newPos = Math.max(0, start + snippet.length - (cursorBack || 0));
    ta.focus();
    ta.setSelectionRange(newPos, newPos);
    handleEditorInput(false);
    updateCursorPreview();
  }

  // ==================== 语法高亮镜像层（桌面端） ====================
  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function highlightLine(raw, lineRes) {
    if (!raw) return '&nbsp;';
    const trimmed = raw.trim();

    if (trimmed.startsWith('#')) {
      const lvl = (trimmed.match(/^#+/) || ['#'])[0].length;
      const cls = lvl === 1 ? 'hl-h1' : 'hl-h2';
      return `<span class="${cls}">${escapeHtml(raw)}</span>`;
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('>')) {
      return `<span class="hl-comment">${escapeHtml(raw)}</span>`;
    }

    let code = raw;
    let comment = '';
    const cIdx = raw.indexOf('//');
    if (cIdx !== -1) {
      code = raw.slice(0, cIdx);
      comment = raw.slice(cIdx);
    }

    let html = escapeHtml(code);
    html = html.replace(/(\[[^\]]+\.\.[^\]]+\])/g, '<span class="hl-range">$1</span>');
    html = html.replace(/\b(plot|sweep|bar|bpm_table|diff|integrate|solve|beat|freq|note|pmt|fv|par|dB|dBp|fromdB|sin|cos|tan|sqrt|exp|ln|log10|abs|round|min|max|sum|avg)\b(?=\()/gi, '<span class="hl-fn">$1</span>');
    html = html.replace(/(\s)(to|in|of|转|换算为|换算成)(\s)/gi, '$1<span class="hl-kw">$2</span>$3');

    if (lineRes && lineRes.varName) {
      const assignIdx = html.search(/(:=|=|：)/);
      if (assignIdx > 0) {
        const lhs = html.slice(0, assignIdx);
        const rest = html.slice(assignIdx);
        html = `<span class="hl-var">${lhs}</span>${rest}`;
      }
    }

    if (comment) {
      html += `<span class="hl-comment">${escapeHtml(comment)}</span>`;
    }
    return html;
  }

  function renderHighlightLayer(text, evalRes) {
    const lines = text.split(/\r?\n/);
    const chunks = new Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      chunks[i] = `<div class="hl-line">${highlightLine(lines[i], evalRes.lines[i])}</div>`;
    }
    el.editorHighlight.innerHTML = chunks.join('');
  }

  function syncSourceHeightOnly() {
    if (!isMobileViewport() || mobileMode !== 'source') return;
    el.editor.style.height = 'auto';
    const minH = Math.max(260, el.paperScroll.clientHeight - 6);
    el.editor.style.height = `${Math.max(minH, el.editor.scrollHeight + 24)}px`;
  }

  // ==================== 像素级行高对齐测量（桌面端双栏） ====================
  function syncLineHeights() {
    if (isMobileViewport()) {
      syncSourceHeightOnly();
      return;
    }
    if (el.editor.clientWidth <= 0) return;
    const style = window.getComputedStyle(el.editor);
    const baseLH = parseFloat(style.lineHeight) || Math.round(state.fontSize * 2.05);
    const hlLines = el.editorHighlight.children;
    const rows = el.resultsColumn.children;
    let totalH = 0;

    for (let i = 0; i < hlLines.length; i++) {
      const h = Math.max(baseLH, hlLines[i].getBoundingClientRect().height);
      totalH += h;
      if (rows[i]) {
        rows[i].style.height = `${h}px`;
      }
    }

    const padTop = parseFloat(style.paddingTop) || 0;
    const padBot = parseFloat(style.paddingBottom) || 0;
    const minAreaH = Math.max(360, el.paperScroll.clientHeight - 8);
    const targetH = Math.max(minAreaH, Math.ceil(totalH + padTop + padBot + baseLH));

    el.editor.style.height = `${targetH}px`;
    el.editorHighlight.style.height = `${targetH}px`;
    el.resultsColumn.style.minHeight = `${targetH}px`;
  }

  // ==================== 一键锁定 A/B 实时对照 ====================
  function getActiveBaseline() {
    const page = getActivePage();
    return page ? (abBaselines.get(page.id) || null) : null;
  }

  function updateAbCompareState(pageText, evalRes) {
    const base = getActiveBaseline();
    if (!base || !evalRes) {
      currentAbDiff = { status: 'none', changedCount: 0, deltas: new Map() };
    } else {
      currentAbDiff = E.computeAbDiff(base.text, base.evalRes, pageText, evalRes);
    }

    const isLocked = Boolean(base);
    const isStale = currentAbDiff.status === 'stale';
    el.shell.classList.toggle('has-ab-active', isLocked && !isStale && currentAbDiff.changedCount > 0);

    if (el.btnAbLock) {
      el.btnAbLock.classList.toggle('is-active-toggle', isLocked);
      el.btnAbLock.title = isLocked ? '结束当前方案 A/B 对照' : '锁定当前方案 A，拖动参数实时对照差值';
    }
    if (el.btnAbLockLabel) {
      el.btnAbLockLabel.textContent = isLocked ? '方案对照中' : '锁定方案 A';
    }
    if (el.btnAbMobile) {
      el.btnAbMobile.classList.toggle('is-active-toggle', isLocked);
      el.btnAbMobile.setAttribute('aria-label', isLocked ? '方案对照中，点击结束对比' : '锁定方案 A');
    }

    if (!el.abCompareBar) return;
    el.abCompareBar.hidden = !isLocked;
    if (!isLocked) return;

    el.abCompareBar.classList.toggle('is-stale', isStale);
    if (el.btnAbRelock) el.btnAbRelock.hidden = !isStale;

    if (isStale) {
      el.abBarStatus.textContent = '公式或行结构已变，请重新锁定基准 A';
    } else if (currentAbDiff.changedCount > 0) {
      el.abBarStatus.textContent = `对比基准 A（已有 ${currentAbDiff.changedCount} 项数值变化）`;
    } else {
      el.abBarStatus.textContent = '已锁定基准 A，拖动滑块或调整常数即可实时对照';
    }
  }

  function refreshAbViewsOnly() {
    if (!lastEval) return;
    const page = getActivePage();
    updateAbCompareState(page.content, lastEval);
    if (!isMobileViewport()) {
      renderResultsColumn(lastEval, -1);
      syncLineHeights();
      requestAnimationFrame(syncLineHeights);
    } else if (mobileMode === 'live') {
      lastMobileDocSig = '';
      renderMobileLiveSheet(lastEval, -1);
    }
  }

  function lockCurrentAsBaseline(isRelock) {
    const page = getActivePage();
    const evalRes = lastEval || E.evaluateDocument(page.content);
    abBaselines.set(page.id, {
      text: page.content,
      evalRes,
      lockedAt: formatClockTime(),
    });
    refreshAbViewsOnly();
    showToast(isRelock ? '已按当前公式重新锁定基准 A' : '已锁定当前方案为基准 A，拖动参数即可实时对照');
  }

  function restoreBaselineA() {
    const base = getActiveBaseline();
    if (!base) return;
    el.editor.value = base.text;
    lastMobileDocSig = '';
    handleEditorInput(false);
    showToast('已恢复到基准方案 A');
  }

  function exitAbComparison() {
    const page = getActivePage();
    if (!abBaselines.has(page.id)) return;
    abBaselines.delete(page.id);
    refreshAbViewsOnly();
    showToast('已结束方案 A/B 对照');
  }

  function toggleAbLockAction() {
    const base = getActiveBaseline();
    if (!base) {
      lockCurrentAsBaseline(false);
    } else if (currentAbDiff.status === 'stale') {
      lockCurrentAsBaseline(true);
    } else {
      exitAbComparison();
    }
  }

  function applyDeltaBadge(badgeEl, delta, compact) {
    if (!badgeEl) return;
    if (!delta) {
      badgeEl.hidden = true;
      badgeEl.textContent = '';
      badgeEl.classList.remove('is-up', 'is-down');
      badgeEl.removeAttribute('title');
      return;
    }
    badgeEl.hidden = false;
    badgeEl.textContent = compact ? delta.deltaStr : delta.text;
    badgeEl.classList.toggle('is-up', delta.direction === 'up');
    badgeEl.classList.toggle('is-down', delta.direction === 'down');
    badgeEl.title = `基准 A：${delta.baseFormatted}（变化 ${delta.text}）`;
  }

  // ==================== 桌面右侧结果列与滑块 ====================
  function renderResultsColumn(evalRes, preserveSliderLine) {
    const lines = evalRes.lines;
    const existingRows = el.resultsColumn.children;

    if (preserveSliderLine >= 0 && existingRows.length === lines.length) {
      for (let i = 0; i < lines.length; i++) {
        const r = lines[i];
        const rowEl = existingRows[i];
        if (i === preserveSliderLine) {
          const valSpan = rowEl.querySelector('.slider-val');
          if (valSpan) valSpan.textContent = r.formatted;
          const delta = currentAbDiff.status === 'active' ? currentAbDiff.deltas.get(r.lineIndex) : null;
          const deltaSpan = rowEl.querySelector('.ab-delta');
          applyDeltaBadge(deltaSpan, delta, true);
          continue;
        }
        populateResultRow(rowEl, r);
      }
      return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < lines.length; i++) {
      const rowEl = document.createElement('div');
      rowEl.className = 'result-row';
      rowEl.dataset.line = String(i);
      populateResultRow(rowEl, lines[i]);
      frag.appendChild(rowEl);
    }
    el.resultsColumn.innerHTML = '';
    el.resultsColumn.appendChild(frag);
  }

  function populateResultRow(rowEl, r) {
    rowEl.innerHTML = '';
    rowEl.className = 'result-row';

    if (r.kind === 'blank' || r.kind === 'prose' || r.kind === 'comment') return;
    if (r.kind === 'heading') {
      rowEl.classList.add('is-heading-row');
      return;
    }
    if (r.kind === 'error') {
      rowEl.classList.add('is-error-row');
      const span = document.createElement('span');
      span.className = 'result-err';
      span.textContent = r.error;
      span.title = r.error;
      rowEl.appendChild(span);
      return;
    }
    if (r.kind === 'funcdef' || r.kind === 'widget') {
      const span = document.createElement('span');
      span.className = 'result-muted';
      span.textContent = r.formatted;
      rowEl.appendChild(span);
      return;
    }

    const delta = currentAbDiff.status === 'active' ? currentAbDiff.deltas.get(r.lineIndex) : null;

    if (r.kind === 'slider' && r.slider) {
      rowEl.classList.add('is-slider-row');
      const sl = r.slider;
      const box = document.createElement('div');
      box.className = 'inline-slider';

      const input = document.createElement('input');
      input.type = 'range';
      input.className = 'inline-range';

      const minD = sl.minVal / sl.unitFactor;
      const maxD = sl.maxVal / sl.unitFactor;
      const curD = sl.curVal / sl.unitFactor;
      const stepD = sl.stepVal ? sl.stepVal / sl.unitFactor : computeSmartStep(minD, maxD);

      input.min = String(minD);
      input.max = String(maxD);
      input.step = String(stepD);
      input.value = String(curD);
      input.setAttribute('aria-label', sl.varName || '参数滑块');
      const pct0 = maxD > minD ? Math.max(0, Math.min(100, ((curD - minD) / (maxD - minD)) * 100)) : 50;
      input.style.setProperty('--pct', `${pct0.toFixed(2)}%`);

      input.addEventListener('pointerdown', () => { activeSliderLine = r.lineIndex; });
      input.addEventListener('input', () => {
        activeSliderLine = r.lineIndex;
        const valNum = parseFloat(input.value);
        const pct = maxD > minD ? Math.max(0, Math.min(100, ((valNum - minD) / (maxD - minD)) * 100)) : 50;
        input.style.setProperty('--pct', `${pct.toFixed(2)}%`);
        applySliderChange(r.lineIndex, valNum, sl.unitSuffix);
      });
      const release = () => { activeSliderLine = -1; };
      input.addEventListener('pointerup', release);
      input.addEventListener('pointercancel', release);
      input.addEventListener('change', release);

      const valBtn = document.createElement('button');
      valBtn.type = 'button';
      valBtn.className = 'slider-val';
      valBtn.textContent = r.formatted;
      valBtn.title = '点击复制当前值';
      valBtn.addEventListener('click', () => copyText(valBtn.textContent));

      const deltaSpan = document.createElement('span');
      deltaSpan.className = 'ab-delta';
      applyDeltaBadge(deltaSpan, delta, true);

      box.append(input, valBtn, deltaSpan);
      rowEl.appendChild(box);
      return;
    }

    const wrap = document.createElement('div');
    wrap.className = 'result-val-wrap';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'result-val' + (r.scrubbable ? ' is-scrubbable' : '');
    btn.textContent = r.formatted;
    btn.title = r.scrubbable
      ? '单击复制，按住左右拖拽可无级微调数值'
      : '点击复制计算结果';

    if (r.scrubbable) {
      attachScrubBehavior(btn, r.lineIndex, r.scrubbable, r.formatted);
    } else {
      btn.addEventListener('click', () => copyText(r.formatted));
    }

    wrap.appendChild(btn);
    if (delta) {
      const deltaSpan = document.createElement('span');
      deltaSpan.className = 'ab-delta';
      applyDeltaBadge(deltaSpan, delta, false);
      wrap.appendChild(deltaSpan);
    }
    rowEl.appendChild(wrap);
  }

  // ==================== 手机专属「交互操控页」与同屏钉选图表 ====================
  function buildMobileDocSignature(evalRes) {
    return evalRes.lines.map((l) => `${l.kind}:${l.varName || ''}:${l.slider ? 's' : ''}:${l.scrubbable ? 'c' : ''}`).join('|');
  }

  function extractRowDisplayText(rawLine, lineRes) {
    const clean = String(rawLine || '').replace(/\/\/.*$/, '').trim();
    if (lineRes.varName) {
      const idx = clean.search(/(:=|=|：)/);
      const expr = idx >= 0 ? clean.slice(idx + 1).replace(/\[[^\]]+\.\.[^\]]+\]/, '').trim() : '';
      return { name: lineRes.varName, expr };
    }
    return { name: clean, expr: '' };
  }

  function stepScrubConstant(lineIdx, scrubInfo, dir) {
    const baseVal = scrubInfo.numVal;
    const step = Math.abs(baseVal) >= 1000 ? 10 : (Math.abs(baseVal) >= 100 ? 1 : (Math.abs(baseVal) >= 10 ? 0.5 : 0.1));
    const nextVal = Number((baseVal + dir * step).toPrecision(8));
    const lines = el.editor.value.split(/\r?\n/);
    if (lineIdx >= 0 && lineIdx < lines.length) {
      lines[lineIdx] = E.updateScrubLineText(lines[lineIdx], scrubInfo, nextVal);
      el.editor.value = lines.join('\n');
      handleEditorInput(false);
    }
  }

  function renderPinnedDock(evalRes) {
    if (!el.mobilePinnedDock || !isMobileViewport() || mobileMode !== 'live') {
      if (el.mobilePinnedDock) el.mobilePinnedDock.hidden = true;
      return;
    }
    const w = evalRes && evalRes.widgets ? evalRes.widgets.find((x) => x.lineIndex === pinnedWidgetLine) : null;
    if (!w) {
      pinnedWidgetLine = -1;
      el.mobilePinnedDock.hidden = true;
      el.mobilePinnedBody.innerHTML = '';
      return;
    }
    el.mobilePinnedDock.hidden = false;
    el.pinnedDockTitle.textContent = `已钉选：${w.title || '实时视图'}`;
    const rds = Charts.renderWidgets(el.mobilePinnedBody, [w], evalRes.fxRates, {
      onJumpLine: jumpToLine,
      onCopy: (txt) => copyText(txt),
      onSweepDrag: handleSweepReverseDrag,
    });
    mobileRedrawers.push(...rds);
  }

  function renderMobileLiveSheet(evalRes, preserveSliderLine) {
    if (!el.mobileLiveList || !isMobileViewport() || mobileMode !== 'live') return;
    mobileRedrawers = [];

    const widgetByLine = new Map();
    for (const w of evalRes.widgets) widgetByLine.set(w.lineIndex, w);

    const sig = buildMobileDocSignature(evalRes);
    // 正在拖动某条滑块时，原地刷新全部数值、差值与图表，绝不销毁正在触摸的滑块 DOM
    if (preserveSliderLine >= 0 && sig === lastMobileDocSig && el.mobileLiveList.children.length > 0) {
      evalRes.lines.forEach((r) => {
        const node = el.mobileLiveList.querySelector(`[data-mline="${r.lineIndex}"]`);
        if (!node) return;
        const delta = currentAbDiff.status === 'active' ? currentAbDiff.deltas.get(r.lineIndex) : null;
        if (r.kind === 'slider' && r.slider) {
          const valEl = node.querySelector('.m-big-val');
          if (valEl) valEl.textContent = r.formatted;
          const deltaRow = node.querySelector('.m-slider-delta-row');
          if (deltaRow) {
            deltaRow.hidden = !delta;
            const hintEl = deltaRow.querySelector('.m-base-hint');
            const badgeEl = deltaRow.querySelector('.ab-delta');
            if (hintEl) hintEl.textContent = delta ? `基准 A：${delta.baseFormatted}` : '';
            applyDeltaBadge(badgeEl, delta, false);
          }
          if (r.lineIndex !== preserveSliderLine) {
            const rangeEl = node.querySelector('.m-range');
            if (rangeEl) {
              const minD = r.slider.minVal / r.slider.unitFactor;
              const maxD = r.slider.maxVal / r.slider.unitFactor;
              const curD = r.slider.curVal / r.slider.unitFactor;
              rangeEl.value = String(curD);
              const pct = maxD > minD ? Math.max(0, Math.min(100, ((curD - minD) / (maxD - minD)) * 100)) : 50;
              rangeEl.style.setProperty('--pct', `${pct.toFixed(2)}%`);
            }
          }
        } else if (r.kind === 'value') {
          const valBtn = node.querySelector('.m-result-pill');
          if (valBtn) valBtn.textContent = r.formatted;
          const badgeEl = node.querySelector('.m-val-delta');
          applyDeltaBadge(badgeEl, delta, false);
        } else if (r.kind === 'widget') {
          const w = widgetByLine.get(r.lineIndex);
          const slot = node.querySelector('.m-widget-slot');
          if (w && slot) {
            const rds = Charts.renderWidgets(slot, [w], evalRes.fxRates, {
              onJumpLine: jumpToLine,
              onCopy: (txt) => copyText(txt),
              onSweepDrag: handleSweepReverseDrag,
            });
            mobileRedrawers.push(...rds);
          }
        }
      });
      renderPinnedDock(evalRes);
      return;
    }

    lastMobileDocSig = sig;
    const rawLines = el.editor.value.split(/\r?\n/);
    const frag = document.createDocumentFragment();

    evalRes.lines.forEach((r) => {
      const raw = rawLines[r.lineIndex] || '';
      if (r.kind === 'blank') return;

      if (r.kind === 'heading') {
        const trimmed = raw.trim();
        const lvl = (trimmed.match(/^#+/) || ['#'])[0].length;
        const h = document.createElement('div');
        h.className = 'm-heading' + (lvl >= 2 ? ' is-h2' : '');
        h.dataset.mline = String(r.lineIndex);
        h.textContent = trimmed.replace(/^#+\s*/, '');
        frag.appendChild(h);
        return;
      }

      if (r.kind === 'prose' || r.kind === 'comment') {
        const p = document.createElement('div');
        p.className = 'm-prose';
        p.dataset.mline = String(r.lineIndex);
        p.textContent = raw.trim().replace(/^(\/\/|>)\s*/, '');
        frag.appendChild(p);
        return;
      }

      if (r.kind === 'error') {
        const box = document.createElement('div');
        box.className = 'm-error-row';
        box.dataset.mline = String(r.lineIndex);
        const msg = document.createElement('span');
        msg.textContent = `第 ${r.lineIndex + 1} 行：${r.error}`;
        const fixBtn = document.createElement('button');
        fixBtn.type = 'button';
        fixBtn.className = 'widget-line-btn';
        fixBtn.textContent = '去修改';
        fixBtn.addEventListener('click', () => jumpToLine(r.lineIndex));
        box.append(msg, fixBtn);
        frag.appendChild(box);
        return;
      }

      if (r.kind === 'funcdef') {
        const p = document.createElement('div');
        p.className = 'm-prose';
        p.dataset.mline = String(r.lineIndex);
        p.textContent = `${raw.trim()}（${r.formatted}）`;
        frag.appendChild(p);
        return;
      }

      if (r.kind === 'slider' && r.slider) {
        const sl = r.slider;
        const minD = sl.minVal / sl.unitFactor;
        const maxD = sl.maxVal / sl.unitFactor;
        const curD = sl.curVal / sl.unitFactor;
        const stepD = sl.stepVal ? sl.stepVal / sl.unitFactor : computeSmartStep(minD, maxD);

        const row = document.createElement('div');
        row.className = 'm-slider-row';
        row.dataset.mline = String(r.lineIndex);

        const top = document.createElement('div');
        top.className = 'm-slider-top';

        const labelBtn = document.createElement('button');
        labelBtn.type = 'button';
        labelBtn.className = 'm-value-left';
        labelBtn.innerHTML = `<span class="m-row-label">${escapeHtml(sl.varName || `第 ${r.lineIndex + 1} 行`)}</span>`;
        labelBtn.addEventListener('click', () => jumpToLine(r.lineIndex));

        const right = document.createElement('div');
        right.className = 'm-slider-right';

        const btnDec = document.createElement('button');
        btnDec.type = 'button';
        btnDec.className = 'm-step-btn';
        btnDec.textContent = '−';
        btnDec.setAttribute('aria-label', '减小一步');

        const valBtn = document.createElement('button');
        valBtn.type = 'button';
        valBtn.className = 'm-big-val';
        valBtn.textContent = r.formatted;
        valBtn.addEventListener('click', () => copyText(valBtn.textContent));

        const btnInc = document.createElement('button');
        btnInc.type = 'button';
        btnInc.className = 'm-step-btn';
        btnInc.textContent = '+';
        btnInc.setAttribute('aria-label', '增大一步');

        right.append(btnDec, valBtn, btnInc);
        top.append(labelBtn, right);

        const range = document.createElement('input');
        range.type = 'range';
        range.className = 'm-range';
        range.min = String(minD);
        range.max = String(maxD);
        range.step = String(stepD);
        range.value = String(curD);
        range.setAttribute('aria-label', sl.varName || '参数滑块');
        const setPct = (v) => {
          const pct = maxD > minD ? Math.max(0, Math.min(100, ((v - minD) / (maxD - minD)) * 100)) : 50;
          range.style.setProperty('--pct', `${pct.toFixed(2)}%`);
        };
        setPct(curD);

        range.addEventListener('pointerdown', () => { activeSliderLine = r.lineIndex; });
        range.addEventListener('input', () => {
          activeSliderLine = r.lineIndex;
          const v = parseFloat(range.value);
          setPct(v);
          applySliderChange(r.lineIndex, v, sl.unitSuffix);
        });
        const release = () => { activeSliderLine = -1; };
        range.addEventListener('pointerup', release);
        range.addEventListener('pointercancel', release);
        range.addEventListener('change', release);

        const stepBy = (dir) => {
          const curNow = parseFloat(range.value);
          const nextV = Math.max(minD, Math.min(maxD, Number((curNow + dir * stepD).toPrecision(8))));
          range.value = String(nextV);
          setPct(nextV);
          activeSliderLine = r.lineIndex;
          applySliderChange(r.lineIndex, nextV, sl.unitSuffix);
          activeSliderLine = -1;
        };
        btnDec.addEventListener('click', () => stepBy(-1));
        btnInc.addEventListener('click', () => stepBy(1));

        const bounds = document.createElement('div');
        bounds.className = 'm-slider-bounds';
        const suffix = sl.unitSuffix || '';
        bounds.innerHTML = `<span>${escapeHtml(U.formatNumber(minD, 3))}${escapeHtml(suffix)}</span><span>${escapeHtml(U.formatNumber(maxD, 3))}${escapeHtml(suffix)}</span>`;

        const delta = currentAbDiff.status === 'active' ? currentAbDiff.deltas.get(r.lineIndex) : null;
        const deltaRow = document.createElement('div');
        deltaRow.className = 'm-slider-delta-row';
        deltaRow.hidden = !delta;
        const baseHint = document.createElement('span');
        baseHint.className = 'm-base-hint';
        baseHint.textContent = delta ? `基准 A：${delta.baseFormatted}` : '';
        const deltaBadge = document.createElement('span');
        deltaBadge.className = 'ab-delta';
        applyDeltaBadge(deltaBadge, delta, false);
        deltaRow.append(baseHint, deltaBadge);

        row.append(top, deltaRow, range, bounds);
        frag.appendChild(row);
        return;
      }

      if (r.kind === 'widget') {
        const w = widgetByLine.get(r.lineIndex);
        if (!w) return;
        const row = document.createElement('div');
        row.className = 'm-widget-row';
        row.dataset.mline = String(r.lineIndex);

        const bar = document.createElement('div');
        bar.className = 'm-widget-bar';
        const lbl = document.createElement('span');
        lbl.className = 'm-widget-label';
        lbl.textContent = w.title || '实时图表';

        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'widget-line-btn';
        const isPinned = pinnedWidgetLine === r.lineIndex;
        pinBtn.textContent = isPinned ? '取消钉选' : '钉在顶部';
        pinBtn.addEventListener('click', () => {
          pinnedWidgetLine = pinnedWidgetLine === r.lineIndex ? -1 : r.lineIndex;
          lastMobileDocSig = '';
          renderMobileLiveSheet(lastEval, -1);
          renderPinnedDock(lastEval);
          if (pinnedWidgetLine >= 0) showToast('已钉选到顶部，滑动拖参可实时看图');
        });
        bar.append(lbl, pinBtn);

        const slot = document.createElement('div');
        slot.className = 'm-widget-slot';
        row.append(bar, slot);
        frag.appendChild(row);
        return;
      }

      if (r.kind === 'value') {
        const row = document.createElement('div');
        row.className = 'm-value-row';
        row.dataset.mline = String(r.lineIndex);

        const info = extractRowDisplayText(raw, r);
        const left = document.createElement('button');
        left.type = 'button';
        left.className = 'm-value-left';
        left.innerHTML = `<span class="m-value-name">${escapeHtml(info.name)}</span>${info.expr ? `<span class="m-value-expr">${escapeHtml(info.expr)}</span>` : ''}`;
        left.addEventListener('click', () => jumpToLine(r.lineIndex));

        const right = document.createElement('div');
        right.className = 'm-value-right';

        const controls = document.createElement('div');
        controls.className = 'm-value-controls';

        if (r.scrubbable) {
          const btnDec = document.createElement('button');
          btnDec.type = 'button';
          btnDec.className = 'm-step-btn';
          btnDec.textContent = '−';
          btnDec.setAttribute('aria-label', '减小数值');
          btnDec.addEventListener('click', () => stepScrubConstant(r.lineIndex, r.scrubbable, -1));

          const valBtn = document.createElement('button');
          valBtn.type = 'button';
          valBtn.className = 'm-result-pill';
          valBtn.textContent = r.formatted;
          valBtn.addEventListener('click', () => copyText(valBtn.textContent));

          const btnInc = document.createElement('button');
          btnInc.type = 'button';
          btnInc.className = 'm-step-btn';
          btnInc.textContent = '+';
          btnInc.setAttribute('aria-label', '增大数值');
          btnInc.addEventListener('click', () => stepScrubConstant(r.lineIndex, r.scrubbable, 1));

          controls.append(btnDec, valBtn, btnInc);
        } else {
          const valBtn = document.createElement('button');
          valBtn.type = 'button';
          valBtn.className = 'm-result-pill';
          valBtn.textContent = r.formatted;
          valBtn.addEventListener('click', () => copyText(valBtn.textContent));
          controls.appendChild(valBtn);
        }

        const delta = currentAbDiff.status === 'active' ? currentAbDiff.deltas.get(r.lineIndex) : null;
        const deltaBadge = document.createElement('span');
        deltaBadge.className = 'ab-delta m-val-delta';
        applyDeltaBadge(deltaBadge, delta, false);

        right.append(controls, deltaBadge);
        row.append(left, right);
        frag.appendChild(row);
      }
    });

    el.mobileLiveList.innerHTML = '';
    el.mobileLiveList.appendChild(frag);

    // 挂载完真实 DOM 后再渲染原位 Canvas 图表，确保 clientWidth 测量准确
    evalRes.widgets.forEach((w) => {
      const node = el.mobileLiveList.querySelector(`[data-mline="${w.lineIndex}"]`);
      const slot = node && node.querySelector('.m-widget-slot');
      if (slot) {
        const rds = Charts.renderWidgets(slot, [w], evalRes.fxRates, {
          onJumpLine: jumpToLine,
          onCopy: (txt) => copyText(txt),
          onSweepDrag: handleSweepReverseDrag,
        });
        mobileRedrawers.push(...rds);
      }
    });

    renderPinnedDock(evalRes);
  }

  // ==================== 手机源码模式：当前光标行实时预览 ====================
  function updateCursorPreview() {
    if (!el.cursorPreviewLabel || !el.cursorPreviewVal || !lastEval) return;
    const pos = el.editor.selectionStart != null ? el.editor.selectionStart : 0;
    const before = el.editor.value.slice(0, pos);
    const lineIdx = before.split(/\r?\n/).length - 1;
    const r = lastEval.lines[lineIdx];
    el.cursorPreviewLabel.textContent = `第 ${lineIdx + 1} 行`;
    el.cursorPreviewVal.classList.remove('is-err');

    if (!r || r.kind === 'blank' || r.kind === 'prose' || r.kind === 'comment') {
      el.cursorPreviewVal.textContent = '注释或空白行';
    } else if (r.kind === 'heading') {
      el.cursorPreviewVal.textContent = '章节标题';
    } else if (r.kind === 'error') {
      el.cursorPreviewVal.textContent = r.error;
      el.cursorPreviewVal.classList.add('is-err');
    } else {
      el.cursorPreviewVal.textContent = `= ${r.formatted}`;
    }
  }

  function computeSmartStep(minD, maxD) {
    const span = Math.abs(maxD - minD);
    if (span <= 0) return 1;
    if (span <= 2) return 0.01;
    if (span <= 20) return 0.1;
    if (span <= 200) return 1;
    return Number((span / 100).toPrecision(2));
  }

  function applySliderChange(lineIdx, newDisplayNum, unitSuffix) {
    const lines = el.editor.value.split(/\r?\n/);
    if (lineIdx < 0 || lineIdx >= lines.length) return;
    lines[lineIdx] = E.updateSliderLineText(lines[lineIdx], newDisplayNum, unitSuffix);
    el.editor.value = lines.join('\n');
    handleEditorInput(true);
  }

  function attachScrubBehavior(btn, lineIdx, scrubInfo, formattedText) {
    let startX = 0;
    let moved = false;
    const baseVal = scrubInfo.numVal;
    const baseStep = Math.abs(baseVal) >= 1000 ? 10 : (Math.abs(baseVal) >= 100 ? 1 : (Math.abs(baseVal) >= 10 ? 0.5 : 0.1));

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      startX = e.clientX;
      moved = false;
      btn.setPointerCapture(e.pointerId);
    });

    btn.addEventListener('pointermove', (e) => {
      if (!btn.hasPointerCapture(e.pointerId)) return;
      const dx = e.clientX - startX;
      if (!moved && Math.abs(dx) < 6) return;
      moved = true;
      document.body.classList.add('is-scrubbing');
      const mult = e.shiftKey ? 0.1 : (e.altKey ? 10 : 1);
      const deltaSteps = Math.round(dx / 5);
      const nextVal = baseVal + deltaSteps * baseStep * mult;

      const lines = el.editor.value.split(/\r?\n/);
      if (lineIdx >= 0 && lineIdx < lines.length) {
        lines[lineIdx] = E.updateScrubLineText(lines[lineIdx], scrubInfo, nextVal);
        el.editor.value = lines.join('\n');
        handleEditorInput(false);
      }
    });

    const endScrub = (e) => {
      if (btn.hasPointerCapture(e.pointerId)) btn.releasePointerCapture(e.pointerId);
      document.body.classList.remove('is-scrubbing');
      if (!moved) copyText(formattedText);
    };
    btn.addEventListener('pointerup', endScrub);
    btn.addEventListener('pointercancel', endScrub);
  }

  // ==================== 敏感度曲线反向拖动改滑块 ====================
  function handleSweepReverseDrag(varName, newRawVal) {
    if (!lastEval) return;
    const lineObj = lastEval.lines.find((l) => l.varName === varName && (l.kind === 'slider' || l.scrubbable));
    if (!lineObj) return;

    const lines = el.editor.value.split(/\r?\n/);
    if (lineObj.kind === 'slider' && lineObj.slider) {
      const sl = lineObj.slider;
      const step = sl.stepVal || computeSmartStep(sl.minVal, sl.maxVal);
      const snapped = Math.round(newRawVal / step) * step;
      const clamped = Math.max(sl.minVal, Math.min(sl.maxVal, snapped));
      const disp = clamped / sl.unitFactor;
      lines[lineObj.lineIndex] = E.updateSliderLineText(lines[lineObj.lineIndex], disp, sl.unitSuffix);
    } else if (lineObj.scrubbable) {
      lines[lineObj.lineIndex] = E.updateScrubLineText(lines[lineObj.lineIndex], lineObj.scrubbable, newRawVal);
    }
    el.editor.value = lines.join('\n');
    handleEditorInput(true);
  }

  function jumpToLine(lineIdx) {
    if (isMobileViewport()) setMobileMode('source');
    const lines = el.editor.value.split(/\r?\n/);
    let offset = 0;
    for (let i = 0; i < lineIdx && i < lines.length; i++) {
      offset += lines[i].length + 1;
    }
    el.editor.focus();
    el.editor.setSelectionRange(offset, offset + (lines[lineIdx] || '').length);
    updateCursorPreview();

    if (!isMobileViewport()) {
      const row = el.resultsColumn.children[lineIdx];
      if (row) {
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        row.classList.add('is-flash');
        setTimeout(() => row.classList.remove('is-flash'), 900);
      }
    }
  }

  // ==================== 主求值与刷新入口 ====================
  function handleEditorInput(fromSlider) {
    const page = getActivePage();
    page.content = el.editor.value;
    saveState(false);

    const evalRes = E.evaluateDocument(page.content);
    lastEval = evalRes;
    updateAbCompareState(page.content, evalRes);

    const wCount = evalRes.widgets.length;
    const hasWidgets = wCount > 0 && !widgetsForcedHidden;
    el.shell.classList.toggle('has-widgets', hasWidgets);
    if (el.btnToggleWidgets) {
      el.btnToggleWidgets.hidden = wCount === 0;
      el.btnToggleWidgets.classList.toggle('is-active-toggle', hasWidgets);
    }

    if (!isMobileViewport()) {
      renderHighlightLayer(page.content, evalRes);
      renderResultsColumn(evalRes, fromSlider ? activeSliderLine : -1);
      syncLineHeights();
      requestAnimationFrame(syncLineHeights);

      if (wCount > 0) {
        el.widgetsEmpty.hidden = true;
        redrawers = Charts.renderWidgets(el.widgetsBody, evalRes.widgets, evalRes.fxRates, {
          onJumpLine: jumpToLine,
          onCopy: (txt) => copyText(txt),
          onSweepDrag: handleSweepReverseDrag,
        });
      } else {
        el.widgetsBody.innerHTML = '';
        el.widgetsEmpty.hidden = false;
        redrawers = [];
      }
    } else {
      if (mobileMode === 'live') {
        renderMobileLiveSheet(evalRes, fromSlider ? activeSliderLine : -1);
      } else {
        updateCursorPreview();
        syncSourceHeightOnly();
      }
    }

    const lineCount = evalRes.lines.length;
    const calcCount = evalRes.lines.filter((l) => l.kind === 'value' || l.kind === 'slider').length;
    el.footerSummary.textContent = `${lineCount} 行 / ${calcCount} 项有效计算 / ${evalRes.varCount} 个变量`;

    if (evalRes.errorCount > 0) {
      el.footerErrorBtn.hidden = false;
      el.footerErrorBtn.textContent = `${evalRes.errorCount} 处公式异常，点击定位`;
    } else {
      el.footerErrorBtn.hidden = true;
    }
  }

  function loadActivePage() {
    const page = getActivePage();
    el.pageTitle.value = page.title;
    el.editor.value = page.content;
    lastMobileDocSig = '';
    renderPageList();
    handleEditorInput(false);
  }

  // ==================== 手机扫码直连弹窗 ====================
  function renderLanQr(urlStr) {
    if (!urlStr || !QR) {
      el.lanQrBox.innerHTML = '<span style="font-size:12px;color:#64748B">请输入有效网址生成二维码</span>';
      return;
    }
    try {
      el.lanQrBox.innerHTML = QR.toSvg(urlStr.trim(), 184);
    } catch (err) {
      el.lanQrBox.innerHTML = `<span style="font-size:12px;color:#DC2626">${err.message}</span>`;
    }
  }

  function openLanModal() {
    el.lanModal.hidden = false;
    el.lanHint.textContent = '正在读取局域网直连地址...';
    const isHttp = window.location.protocol === 'http:' || window.location.protocol === 'https:';
    if (!isHttp) {
      el.lanUrlInput.value = '';
      el.lanHint.textContent = '当前以本地文件方式打开。请双击「启动桌面App.bat」开启局域网服务，或在上方粘贴你部署好的 HTTPS 网址。';
      renderLanQr('');
      return;
    }

    fetch('/api/lan-info')
      .then((res) => {
        if (!res.ok) throw new Error('no-api');
        return res.json();
      })
      .then((info) => {
        const target = info.lanUrl || window.location.href;
        el.lanUrlInput.value = target;
        el.lanHint.textContent = info.lanUrl
          ? `已探测到本机局域网 IP（${info.ip}），确保 iPhone 与电脑连接同一 Wi-Fi 后直接扫码。`
          : '未探测到局域网 Wi-Fi 地址，当前显示为页面访问地址。';
        renderLanQr(target);
      })
      .catch(() => {
        const cur = window.location.href;
        el.lanUrlInput.value = cur;
        el.lanHint.textContent = cur.includes('127.0.0.1') || cur.includes('localhost')
          ? '若要手机扫码连接，请双击「启动桌面App.bat」获取局域网地址，或粘贴你部署的 HTTPS 网址。'
          : '请用 iPhone 相机直接扫描上方二维码打开。';
        renderLanQr(cur);
      });
  }

  // ==================== 公共动作 ====================
  function createNewPage() {
    const id = `page-${Date.now()}`;
    const num = state.pages.length + 1;
    state.pages.unshift({
      id,
      title: `未命名演算 ${num}`,
      content: `# 未命名演算 ${num}\n\n数值A = 100 [0..500, 10]\n数值B = 数值A * 1.15\n`,
    });
    state.activeId = id;
    widgetsForcedHidden = false;
    pinnedWidgetLine = -1;
    saveState(true);
    closeMobileSidebar();
    loadActivePage();
    if (isMobileViewport()) {
      setMobileMode('source');
      el.editor.focus();
    } else {
      el.editor.focus();
    }
  }

  function exportMarkdownCopyAction() {
    if (!lastEval) return;
    const page = getActivePage();
    const md = E.exportToMarkdown(page.title, page.content, lastEval);
    copyText(md, '已复制 Markdown 演算单');
  }

  function exportMarkdownFileAction() {
    if (!lastEval) return;
    const page = getActivePage();
    const md = E.exportToMarkdown(page.title, page.content, lastEval);
    const safeTitle = (page.title || '演算单').replace(/[\\/:*?"<>|]/g, '_');
    shareOrDownloadFile(`${safeTitle}.md`, md, 'text/markdown;charset=utf-8', '已生成演算单文件');
  }

  function exportJsonAction() {
    const payload = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), pages: state.pages }, null, 2);
    const filename = `活体演算纸备份_${new Date().toISOString().slice(0, 10)}.json`;
    shareOrDownloadFile(filename, payload, 'application/json', '已导出全部演算页备份');
  }

  function toggleThemeAction() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveState(true);
    applyThemeAndFont();
  }

  // ==================== 事件绑定 ====================
  el.editor.addEventListener('input', () => handleEditorInput(false));
  el.editor.addEventListener('keyup', updateCursorPreview);
  el.editor.addEventListener('click', updateCursorPreview);
  el.editor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      insertAtCursor('  ');
    }
  });

  el.pageTitle.addEventListener('input', () => {
    const page = getActivePage();
    page.title = el.pageTitle.value.trim() || '未命名演算页';
    saveState(false);
    renderPageList();
  });

  el.btnToggleSidebar.addEventListener('click', () => {
    if (isMobileViewport()) {
      el.shell.classList.toggle('mobile-sidebar-open');
    } else {
      state.sidebarOpen = !state.sidebarOpen;
      saveState(false);
      applyThemeAndFont();
    }
  });
  el.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
  el.btnCloseSidebarMobile.addEventListener('click', closeMobileSidebar);

  // 手机顶栏模式开关与快捷保存/工具抽屉
  if (el.mobileModeSeg) {
    el.mobileModeSeg.querySelectorAll('[data-mmode]').forEach((btn) => {
      btn.addEventListener('click', () => setMobileMode(btn.getAttribute('data-mmode')));
    });
  }
  if (el.btnAbLock) el.btnAbLock.addEventListener('click', toggleAbLockAction);
  if (el.btnAbMobile) el.btnAbMobile.addEventListener('click', toggleAbLockAction);
  if (el.btnAbRelock) el.btnAbRelock.addEventListener('click', () => lockCurrentAsBaseline(true));
  if (el.btnAbRestore) el.btnAbRestore.addEventListener('click', restoreBaselineA);
  if (el.btnAbExit) el.btnAbExit.addEventListener('click', exitAbComparison);
  if (el.btnSaveMobile) el.btnSaveMobile.addEventListener('click', createManualSnapshot);
  if (el.btnLiveSnap) el.btnLiveSnap.addEventListener('click', createManualSnapshot);
  if (el.btnSnapNow) el.btnSnapNow.addEventListener('click', createManualSnapshot);
  if (el.btnToolsMobile) {
    el.btnToolsMobile.addEventListener('click', () => {
      el.helpDrawer.classList.toggle('is-open');
      if (el.helpDrawer.classList.contains('is-open')) renderSnapshotList();
    });
  }
  if (el.btnUnpinChart) {
    el.btnUnpinChart.addEventListener('click', () => {
      pinnedWidgetLine = -1;
      lastMobileDocSig = '';
      if (lastEval) {
        renderMobileLiveSheet(lastEval, -1);
        renderPinnedDock(lastEval);
      }
    });
  }
  if (el.btnLiveAddLine) {
    el.btnLiveAddLine.addEventListener('click', () => {
      setMobileMode('source');
      if (el.editor.value && !el.editor.value.endsWith('\n')) {
        el.editor.value += '\n';
      }
      const end = el.editor.value.length;
      el.editor.focus();
      el.editor.setSelectionRange(end, end);
      handleEditorInput(false);
      updateCursorPreview();
    });
  }
  if (el.btnDoneEditing) {
    el.btnDoneEditing.addEventListener('click', () => {
      el.editor.blur();
      setMobileMode('live');
    });
  }

  el.btnNewPage.addEventListener('click', createNewPage);

  el.btnResetDemos.addEventListener('click', () => {
    if (!window.confirm('恢复 5 篇内置示范页？你的自建演算页会被保留，仅重置同名示例页。')) return;
    for (const demo of T.DEFAULT_PAGES) {
      const idx = state.pages.findIndex((p) => p.id === demo.id);
      if (idx !== -1) state.pages[idx] = Object.assign({}, demo);
      else state.pages.push(Object.assign({}, demo));
    }
    state.activeId = T.DEFAULT_PAGES[0].id;
    widgetsForcedHidden = false;
    pinnedWidgetLine = -1;
    abBaselines.clear();
    saveState(true);
    closeMobileSidebar();
    loadActivePage();
    showToast('已恢复内置示范页');
  });

  el.btnFontDec.addEventListener('click', () => {
    state.fontSize = Math.max(12, state.fontSize - 1);
    saveState(false);
    applyThemeAndFont();
  });
  el.btnFontInc.addEventListener('click', () => {
    state.fontSize = Math.min(20, state.fontSize + 1);
    saveState(false);
    applyThemeAndFont();
  });

  el.btnTheme.addEventListener('click', toggleThemeAction);
  el.btnMTheme.addEventListener('click', toggleThemeAction);
  el.btnCopyMd.addEventListener('click', exportMarkdownCopyAction);
  el.btnMCopyMd.addEventListener('click', exportMarkdownCopyAction);
  if (el.btnMExportMd) el.btnMExportMd.addEventListener('click', exportMarkdownFileAction);
  el.btnExportJson.addEventListener('click', exportJsonAction);
  el.btnMExport.addEventListener('click', exportJsonAction);

  el.btnImportJson.addEventListener('click', () => el.fileImport.click());
  el.btnMImport.addEventListener('click', () => el.fileImport.click());
  el.fileImport.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (!data || !Array.isArray(data.pages) || data.pages.length === 0) throw new Error('文件格式无效');
        state.pages = data.pages;
        state.activeId = data.pages[0].id;
        pinnedWidgetLine = -1;
        abBaselines.clear();
        saveState(true);
        loadActivePage();
        el.helpDrawer.classList.remove('is-open');
        showToast(`已导入 ${data.pages.length} 页演算纸并同步双存`);
      } catch (err) {
        showToast(`导入失败：${err.message}`);
      }
      el.fileImport.value = '';
    };
    reader.readAsText(file, 'utf-8');
  });

  el.btnHelp.addEventListener('click', () => {
    el.helpDrawer.classList.toggle('is-open');
    if (el.helpDrawer.classList.contains('is-open')) renderSnapshotList();
  });
  el.btnCloseHelp.addEventListener('click', () => {
    el.helpDrawer.classList.remove('is-open');
  });

  el.btnCloseWidgets.addEventListener('click', () => {
    widgetsForcedHidden = true;
    el.shell.classList.remove('has-widgets');
    if (el.btnToggleWidgets) el.btnToggleWidgets.classList.remove('is-active-toggle');
    requestAnimationFrame(syncLineHeights);
  });

  if (el.btnToggleWidgets) {
    el.btnToggleWidgets.addEventListener('click', () => {
      widgetsForcedHidden = !widgetsForcedHidden;
      handleEditorInput(false);
    });
  }

  el.btnInsertDemoPlot.addEventListener('click', () => {
    insertAtCursor('\nplot(sin(2 * x) * exp(-0.15 * x), 0..10)\n');
    showToast('已添加函数曲线');
  });

  el.footerErrorBtn.addEventListener('click', () => {
    if (!lastEval) return;
    const firstErr = lastEval.lines.find((l) => l.kind === 'error');
    if (firstErr) jumpToLine(firstErr.lineIndex);
  });

  // 手机直连弹窗事件
  el.btnLanQr.addEventListener('click', openLanModal);
  el.btnCloseLan.addEventListener('click', () => { el.lanModal.hidden = true; });
  el.lanModal.addEventListener('click', (e) => {
    if (e.target === el.lanModal) el.lanModal.hidden = true;
  });
  el.lanUrlInput.addEventListener('input', () => renderLanQr(el.lanUrlInput.value));
  el.btnCopyLan.addEventListener('click', () => {
    if (el.lanUrlInput.value.trim()) copyText(el.lanUrlInput.value.trim(), '已复制手机访问地址');
  });

  // 语法速查抽屉内的可点击示例
  document.querySelectorAll('[data-insert-example]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.getAttribute('data-insert-example');
      if (code) {
        el.helpDrawer.classList.remove('is-open');
        insertAtCursor(`\n${code}\n`);
        if (isMobileViewport()) {
          setMobileMode('live');
          showToast('已插入到当前演算页，可直接在交互页拖动');
        } else {
          showToast('已插入到当前行');
        }
      }
    });
  });

  // 窗口变化、视口跨断点切换与编辑区宽度变化自动重同步
  let resizeRaf = 0;
  let lastWasMobile = isMobileViewport();
  function scheduleLayoutSync() {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      syncVisualViewportHeight();
      const nowMobile = isMobileViewport();
      if (nowMobile !== lastWasMobile) {
        lastWasMobile = nowMobile;
        lastMobileDocSig = '';
        handleEditorInput(false);
        return;
      }
      syncLineHeights();
      redrawers.forEach((fn) => fn && fn());
      mobileRedrawers.forEach((fn) => fn && fn());
    });
  }
  window.addEventListener('resize', scheduleLayoutSync);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncVisualViewportHeight);
    window.visualViewport.addEventListener('scroll', syncVisualViewportHeight);
  }
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleLayoutSync);
    ro.observe(el.editor);
  }

  // 注册 Service Worker（HTTPS 或 localhost 下启用离线缓存）
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // 启动初始化：先渲染，若 localStorage 为空则自动尝试从 IndexedDB 恢复双保险存档
  renderSnippetBar();
  renderMobileSymbolBar();
  syncVisualViewportHeight();
  applyThemeAndFont();
  loadActivePage();
  renderSnapshotList();

  if (!hasInitialLocalSave && Store && Store.loadStateBackup) {
    Store.loadStateBackup().then((backup) => {
      if (backup && Array.isArray(backup.pages) && backup.pages.length > 0) {
        state = {
          pages: backup.pages,
          activeId: backup.activeId || backup.pages[0].id,
          theme: backup.theme === 'dark' ? 'dark' : 'light',
          fontSize: backup.fontSize || 15,
          sidebarOpen: backup.sidebarOpen !== false,
        };
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
        applyThemeAndFont();
        loadActivePage();
        showToast('已从本机 IndexedDB 自动恢复存档');
      }
    }).catch(() => {});
  }
})();
