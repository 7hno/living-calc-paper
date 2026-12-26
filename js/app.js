/**
 * 活体演算纸：主交互控制器（桌面独立 App + iPhone 触控 PWA 双端统一）
 */
(function () {
  'use strict';

  const U = window.LivingPadUnits;
  const E = window.LivingPadEngine;
  const T = window.LivingPadTemplates;
  const Charts = window.LivingPadCharts;
  const QR = window.LivingPadQR;

  const STORAGE_KEY = 'living_scratchpad_state_v1';

  // iPhone / 触屏快捷算式符号键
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
  ];

  // ==================== 状态初始化 ====================
  let state = loadState();
  let lastEval = null;
  let activeSliderLine = -1;
  let redrawers = [];
  let toastTimer = null;
  let widgetsForcedHidden = false;

  function isMobileViewport() {
    return window.matchMedia('(max-width: 820px)').matches;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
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

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // 静默忽略配额限制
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
    btnNewPageMobile: document.getElementById('btn-new-page-mobile'),
    btnResetDemos: document.getElementById('btn-reset-demos'),
    pageTitle: document.getElementById('page-title-input'),
    btnFontDec: document.getElementById('btn-font-dec'),
    btnFontInc: document.getElementById('btn-font-inc'),
    btnCopyMd: document.getElementById('btn-copy-md'),
    btnExportJson: document.getElementById('btn-export-json'),
    btnImportJson: document.getElementById('btn-import-json'),
    fileImport: document.getElementById('file-import-json'),
    btnToggleWidgets: document.getElementById('btn-toggle-widgets'),
    btnLanQr: document.getElementById('btn-lan-qr'),
    btnHelp: document.getElementById('btn-help'),
    btnTheme: document.getElementById('btn-theme'),
    snippetBar: document.getElementById('snippet-bar'),
    paperScroll: document.getElementById('paper-scroll'),
    editorWrap: document.getElementById('editor-wrap'),
    editorHighlight: document.getElementById('editor-highlight'),
    editor: document.getElementById('pad-editor'),
    resultsColumn: document.getElementById('results-column'),
    mobileSymBar: document.getElementById('mobile-sym-bar'),
    mobileTabbar: document.getElementById('mobile-tabbar'),
    mobileWidgetCount: document.getElementById('mobile-widget-count'),
    widgetsPane: document.getElementById('widgets-pane'),
    widgetsBody: document.getElementById('widgets-body'),
    widgetsEmpty: document.getElementById('widgets-empty'),
    btnInsertDemoPlot: document.getElementById('btn-insert-demo-plot'),
    btnCloseWidgets: document.getElementById('btn-close-widgets'),
    footerSummary: document.getElementById('footer-summary'),
    footerErrorBtn: document.getElementById('footer-error-btn'),
    helpDrawer: document.getElementById('help-drawer'),
    btnCloseHelp: document.getElementById('btn-close-help'),
    btnMCopyMd: document.getElementById('btn-m-copy-md'),
    btnMExport: document.getElementById('btn-m-export'),
    btnMImport: document.getElementById('btn-m-import'),
    btnMTheme: document.getElementById('btn-m-theme'),
    lanModal: document.getElementById('lan-modal'),
    btnCloseLan: document.getElementById('btn-close-lan'),
    lanQrBox: document.getElementById('lan-qr-box'),
    lanUrlInput: document.getElementById('lan-url-input'),
    btnCopyLan: document.getElementById('btn-copy-lan'),
    lanHint: document.getElementById('lan-hint'),
    toast: document.getElementById('toast'),
  };

  // ==================== 轻提示与复制 ====================
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.remove('is-visible');
    }, 1500);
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
    requestAnimationFrame(syncLineHeights);
  }

  // ==================== 移动端 Tab 与抽屉控制 ====================
  function setMobileTab(tab) {
    el.shell.setAttribute('data-mobile-tab', tab);
    el.mobileTabbar.querySelectorAll('.mobile-tab').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-tab') === tab);
    });
    if (tab === 'tools') {
      el.helpDrawer.classList.add('is-open');
    } else {
      el.helpDrawer.classList.remove('is-open');
    }
    if (tab === 'widgets') {
      requestAnimationFrame(() => redrawers.forEach((fn) => fn && fn()));
    } else if (tab === 'paper') {
      requestAnimationFrame(syncLineHeights);
    }
  }

  function closeMobileSidebar() {
    el.shell.classList.remove('mobile-sidebar-open');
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
        saveState();
        closeMobileSidebar();
        if (isMobileViewport()) setMobileTab('paper');
        loadActivePage();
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
        state.pages.splice(idx, 1);
        if (state.activeId === page.id) {
          state.activeId = state.pages[Math.max(0, idx - 1)].id;
        }
        saveState();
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
      // 阻止抢走输入框焦点，点击即刻丝滑插入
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
  }

  // ==================== 语法高亮镜像层 ====================
  function escapeHtml(str) {
    return str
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

  // ==================== 像素级行高对齐测量（直接读取真实 .hl-line 渲染高度，零漂移） ====================
  function syncLineHeights() {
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

  // ==================== 右侧结果与行内滑块渲染 ====================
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
      valBtn.addEventListener('click', () => copyText(r.formatted));

      box.append(input, valBtn);
      rowEl.appendChild(box);
      return;
    }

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

    rowEl.appendChild(btn);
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
    handleEditorInput(false);
  }

  function jumpToLine(lineIdx) {
    if (isMobileViewport()) setMobileTab('paper');
    const lines = el.editor.value.split(/\r?\n/);
    let offset = 0;
    for (let i = 0; i < lineIdx && i < lines.length; i++) {
      offset += lines[i].length + 1;
    }
    el.editor.focus();
    el.editor.setSelectionRange(offset, offset + (lines[lineIdx] || '').length);

    const row = el.resultsColumn.children[lineIdx];
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row.classList.add('is-flash');
      setTimeout(() => row.classList.remove('is-flash'), 900);
    }
  }

  // ==================== 主求值与刷新入口 ====================
  function handleEditorInput(fromSlider) {
    const page = getActivePage();
    page.content = el.editor.value;
    saveState();

    const evalRes = E.evaluateDocument(page.content);
    lastEval = evalRes;

    const wCount = evalRes.widgets.length;
    const hasWidgets = wCount > 0 && !widgetsForcedHidden;
    el.shell.classList.toggle('has-widgets', hasWidgets);
    if (el.btnToggleWidgets) {
      el.btnToggleWidgets.hidden = wCount === 0;
      el.btnToggleWidgets.classList.toggle('is-active-toggle', hasWidgets);
    }

    renderHighlightLayer(page.content, evalRes);
    renderResultsColumn(evalRes, fromSlider ? activeSliderLine : -1);
    syncLineHeights();
    requestAnimationFrame(syncLineHeights);

    if (wCount > 0) {
      el.mobileWidgetCount.hidden = false;
      el.mobileWidgetCount.textContent = String(wCount);
      el.widgetsEmpty.hidden = true;
      redrawers = Charts.renderWidgets(el.widgetsBody, evalRes.widgets, evalRes.fxRates, {
        onJumpLine: jumpToLine,
        onCopy: (txt) => copyText(txt),
        onSweepDrag: handleSweepReverseDrag,
      });
    } else {
      el.mobileWidgetCount.hidden = true;
      el.widgetsBody.innerHTML = '';
      el.widgetsEmpty.hidden = false;
      redrawers = [];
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
    saveState();
    closeMobileSidebar();
    if (isMobileViewport()) setMobileTab('paper');
    loadActivePage();
    el.editor.focus();
  }

  function exportMarkdownAction() {
    if (!lastEval) return;
    const page = getActivePage();
    const md = E.exportToMarkdown(page.title, page.content, lastEval);
    copyText(md, '已复制 Markdown 演算单');
  }

  function exportJsonAction() {
    const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), pages: state.pages }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `活体演算纸备份_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出备份文件');
  }

  function toggleThemeAction() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveState();
    applyThemeAndFont();
  }

  // ==================== 事件绑定 ====================
  el.editor.addEventListener('input', () => handleEditorInput(false));
  el.editor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      insertAtCursor('  ');
    }
  });

  el.pageTitle.addEventListener('input', () => {
    const page = getActivePage();
    page.title = el.pageTitle.value.trim() || '未命名演算页';
    saveState();
    renderPageList();
  });

  el.btnToggleSidebar.addEventListener('click', () => {
    if (isMobileViewport()) {
      el.shell.classList.toggle('mobile-sidebar-open');
    } else {
      state.sidebarOpen = !state.sidebarOpen;
      saveState();
      applyThemeAndFont();
    }
  });
  el.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
  el.btnCloseSidebarMobile.addEventListener('click', closeMobileSidebar);

  el.btnNewPage.addEventListener('click', createNewPage);
  el.btnNewPageMobile.addEventListener('click', createNewPage);

  el.btnResetDemos.addEventListener('click', () => {
    if (!window.confirm('恢复 5 篇内置示范页？你的自建演算页会被保留，仅重置同名示例页。')) return;
    for (const demo of T.DEFAULT_PAGES) {
      const idx = state.pages.findIndex((p) => p.id === demo.id);
      if (idx !== -1) state.pages[idx] = Object.assign({}, demo);
      else state.pages.push(Object.assign({}, demo));
    }
    state.activeId = T.DEFAULT_PAGES[0].id;
    widgetsForcedHidden = false;
    saveState();
    closeMobileSidebar();
    loadActivePage();
    showToast('已恢复内置示范页');
  });

  el.btnFontDec.addEventListener('click', () => {
    state.fontSize = Math.max(12, state.fontSize - 1);
    saveState();
    applyThemeAndFont();
  });
  el.btnFontInc.addEventListener('click', () => {
    state.fontSize = Math.min(20, state.fontSize + 1);
    saveState();
    applyThemeAndFont();
  });

  el.btnTheme.addEventListener('click', toggleThemeAction);
  el.btnMTheme.addEventListener('click', toggleThemeAction);
  el.btnCopyMd.addEventListener('click', exportMarkdownAction);
  el.btnMCopyMd.addEventListener('click', exportMarkdownAction);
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
        saveState();
        loadActivePage();
        showToast(`已导入 ${data.pages.length} 页演算纸`);
      } catch (err) {
        showToast(`导入失败：${err.message}`);
      }
      el.fileImport.value = '';
    };
    reader.readAsText(file, 'utf-8');
  });

  el.btnHelp.addEventListener('click', () => el.helpDrawer.classList.toggle('is-open'));
  el.btnCloseHelp.addEventListener('click', () => {
    el.helpDrawer.classList.remove('is-open');
    if (isMobileViewport() && el.shell.getAttribute('data-mobile-tab') === 'tools') {
      setMobileTab('paper');
    }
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

  // 底部移动端 Tab 切换
  el.mobileTabbar.querySelectorAll('.mobile-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-tab');
      if (tab) setMobileTab(tab);
    });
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
        if (isMobileViewport()) setMobileTab('paper');
        insertAtCursor(`\n${code}\n`);
        showToast('已插入到当前行');
      }
    });
  });

  // 窗口变化与编辑区宽度变化（侧栏/视图列展开收起过渡）自动重对齐
  let resizeRaf = 0;
  function scheduleLayoutSync() {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      syncLineHeights();
      redrawers.forEach((fn) => fn && fn());
    });
  }
  window.addEventListener('resize', scheduleLayoutSync);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleLayoutSync);
    ro.observe(el.editor);
  }

  // 注册 Service Worker（仅在 HTTPS 或 localhost 环境下静默启用离线缓存）
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // 启动初始化
  renderSnippetBar();
  renderMobileSymbolBar();
  applyThemeAndFont();
  loadActivePage();
})();
