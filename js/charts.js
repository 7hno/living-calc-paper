/**
 * 活体演算纸：高清活体图形渲染模块
 * 支持：plot 函数曲线（悬停十字准星）、sweep 参数敏感度（支持鼠标直接反拖改滑块）、
 *       bar 占比水平条形图、bpm_table 音乐节拍延时速查表（点击毫秒即复制）
 */
(function (root) {
  'use strict';

  const U = root.LivingPadUnits;

  function getThemeColors() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return isDark
      ? {
          bg: 'rgba(18, 24, 38, 0.56)',
          grid: 'rgba(255,255,255,0.08)',
          axis: 'rgba(255,255,255,0.24)',
          text: '#A9B5C9',
          ink: '#EFF4FB',
          accent: '#4DA3FF',
          series: ['#4DA3FF', '#2DD4BF', '#FBBF24', '#F472B6'],
          fillArea: 'rgba(77,163,255,0.16)',
          crosshair: 'rgba(255,255,255,0.34)',
          tooltipBg: '#0E131F',
          tooltipBorder: '#374151',
        }
      : {
          bg: 'rgba(255, 255, 255, 0.62)',
          grid: 'rgba(15,23,42,0.065)',
          axis: 'rgba(15,23,42,0.22)',
          text: '#64748B',
          ink: '#0F172A',
          accent: '#007AFF',
          series: ['#007AFF', '#0D9488', '#D97706', '#DC2626'],
          fillArea: 'rgba(0,122,255,0.10)',
          crosshair: 'rgba(15,23,42,0.28)',
          tooltipBg: '#0F172A',
          tooltipBorder: '#0F172A',
        };
  }

  function setupHiDPICanvas(canvas, cssW, cssH) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function computeYBounds(allPts) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of allPts) {
      if (p.y !== null && Number.isFinite(p.y)) {
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
    if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
      return [-1, 1];
    }
    if (Math.abs(maxY - minY) < 1e-9) {
      const pad = Math.abs(maxY) > 1e-6 ? Math.abs(maxY) * 0.2 : 1;
      return [minY - pad, maxY + pad];
    }
    const pad = (maxY - minY) * 0.12;
    let lo = minY - pad;
    const hi = maxY + pad;
    // 若数据全程非负（如频率、耗时），下界不越过 0，避免出现负频率/负耗时刻度
    if (minY >= 0 && lo < 0) lo = 0;
    return [lo, hi];
  }

  function fmtValWithDim(val, dim, displayUnit, fxRates) {
    return U.formatQuantity({
      kind: 'qty',
      value: val,
      dim: dim || U.ZERO_DIM,
      displayUnit: displayUnit || null,
    }, fxRates);
  }

  /**
   * 坐标轴紧凑刻度格式化（防止大额货币或复合中文时间撑爆 Y 轴边距）
   */
  function fmtAxisTick(val, dim, displayUnit, fxRates) {
    if (!Number.isFinite(val)) return '0';
    if (dim && U.sameDim(dim, U.D.CURRENCY)) {
      const abs = Math.abs(val);
      const sign = val < 0 ? '-' : '';
      if (abs >= 1e8) return `${sign}¥${U.formatNumber(abs / 1e8, 2)}亿`;
      if (abs >= 1e4) return `${sign}¥${U.formatNumber(abs / 1e4, 1)}万`;
      return `${sign}¥${U.formatNumber(abs, 0)}`;
    }
    if (dim && U.sameDim(dim, U.D.TIME)) {
      const abs = Math.abs(val);
      const sign = val < 0 ? '-' : '';
      if (abs >= 86400) return `${sign}${U.formatNumber(abs / 86400, 1)}天`;
      if (abs >= 3600) return `${sign}${U.formatNumber(abs / 3600, 1)}时`;
      if (abs >= 60) return `${sign}${U.formatNumber(abs / 60, 1)}分`;
      if (abs >= 1) return `${sign}${U.formatNumber(abs, 1)}s`;
      if (abs >= 1e-3) return `${sign}${U.formatNumber(abs * 1e3, 1)}ms`;
      return `${sign}${U.formatNumber(abs * 1e6, 1)}μs`;
    }
    return fmtValWithDim(val, dim, displayUnit, fxRates);
  }

  /**
   * 渲染单个 plot 函数曲线面板
   */
  function renderPlotWidget(container, widget, callbacks) {
    const wrap = document.createElement('section');
    wrap.className = 'widget-block';

    const header = document.createElement('div');
    header.className = 'widget-head';
    const title = document.createElement('div');
    title.className = 'widget-title';
    title.textContent = widget.title;
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'widget-line-btn';
    badge.textContent = `第 ${widget.lineIndex + 1} 行`;
    badge.title = '跳转到对应公式行';
    badge.addEventListener('click', () => callbacks.onJumpLine && callbacks.onJumpLine(widget.lineIndex));
    header.append(title, badge);
    wrap.appendChild(header);

    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'widget-canvas-wrap';
    const canvas = document.createElement('canvas');
    canvas.className = 'widget-canvas';
    canvasWrap.appendChild(canvas);
    wrap.appendChild(canvasWrap);

    const meta = document.createElement('div');
    meta.className = 'widget-meta';
    const first = widget.series[0];
    if (first && Number.isFinite(first.maxY)) {
      meta.textContent = `峰值 ${U.formatNumber(first.maxY, 3)} (x=${U.formatNumber(first.maxX, 2)}) / 谷值 ${U.formatNumber(first.minY, 3)}`;
    }
    wrap.appendChild(meta);
    container.appendChild(wrap);

    const allPts = [];
    for (const s of widget.series) {
      for (const p of s.pts) allPts.push(p);
    }
    const [xMin, xMax] = widget.xRange;
    const [yMin, yMax] = computeYBounds(allPts);

    let hoverX = null;

    function draw() {
      const cssW = Math.max(260, canvasWrap.clientWidth || 320);
      const cssH = 196;
      const ctx = setupHiDPICanvas(canvas, cssW, cssH);
      const C = getThemeColors();

      const pad = { l: 44, r: 14, t: 16, b: 26 };
      const plotW = cssW - pad.l - pad.r;
      const plotH = cssH - pad.t - pad.b;

      ctx.clearRect(0, 0, cssW, cssH);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, cssW, cssH);

      const toX = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * plotW;
      const toY = (y) => pad.t + ((yMax - y) / (yMax - yMin)) * plotH;

      // 淡网格
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const gy = pad.t + (plotH * i) / 4;
        ctx.beginPath();
        ctx.moveTo(pad.l, gy);
        ctx.lineTo(pad.l + plotW, gy);
        ctx.stroke();

        const val = yMax - ((yMax - yMin) * i) / 4;
        ctx.fillStyle = C.text;
        ctx.font = '10px ui-monospace, SFMono-Regular, Consolas, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(U.formatNumber(val, 2), pad.l - 6, gy);
      }
      for (let i = 0; i <= 4; i++) {
        const gx = pad.l + (plotW * i) / 4;
        ctx.beginPath();
        ctx.moveTo(gx, pad.t);
        ctx.lineTo(gx, pad.t + plotH);
        ctx.stroke();

        const xv = xMin + ((xMax - xMin) * i) / 4;
        ctx.fillStyle = C.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(U.formatNumber(xv, 2), gx, pad.t + plotH + 6);
      }

      // 坐标零轴
      ctx.strokeStyle = C.axis;
      ctx.lineWidth = 1;
      if (yMin <= 0 && yMax >= 0) {
        const zy = toY(0);
        ctx.beginPath();
        ctx.moveTo(pad.l, zy);
        ctx.lineTo(pad.l + plotW, zy);
        ctx.stroke();
      }
      if (xMin <= 0 && xMax >= 0) {
        const zx = toX(0);
        ctx.beginPath();
        ctx.moveTo(zx, pad.t);
        ctx.lineTo(zx, pad.t + plotH);
        ctx.stroke();
      }

      // 曲线
      widget.series.forEach((s, si) => {
        ctx.strokeStyle = C.series[si % C.series.length];
        ctx.lineWidth = si === 0 ? 2 : 1.5;
        ctx.beginPath();
        let started = false;
        for (const p of s.pts) {
          if (p.y === null || !Number.isFinite(p.y)) {
            started = false;
            continue;
          }
          const px = toX(p.x);
          const py = toY(p.y);
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
      });

      // 悬停十字准星与读数
      if (hoverX !== null && hoverX >= pad.l && hoverX <= pad.l + plotW) {
        const t = (hoverX - pad.l) / plotW;
        const xVal = xMin + t * (xMax - xMin);
        ctx.strokeStyle = C.crosshair;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hoverX, pad.t);
        ctx.lineTo(hoverX, pad.t + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        const readoutParts = [`x = ${U.formatNumber(xVal, 3)}`];
        widget.series.forEach((s, si) => {
          const idx = Math.round(t * (s.pts.length - 1));
          const pt = s.pts[Math.max(0, Math.min(s.pts.length - 1, idx))];
          if (pt && pt.y !== null) {
            const py = toY(pt.y);
            ctx.fillStyle = C.series[si % C.series.length];
            ctx.beginPath();
            ctx.arc(toX(pt.x), py, 3.8, 0, Math.PI * 2);
            ctx.fill();
            readoutParts.push(`${widget.series.length > 1 ? `y${si + 1}` : 'y'} = ${U.formatNumber(pt.y, 3)}`);
          }
        });
        meta.textContent = readoutParts.join('  /  ');
      }
    }

    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      hoverX = e.clientX - rect.left;
      draw();
    });
    canvas.addEventListener('pointerleave', () => {
      hoverX = null;
      if (first && Number.isFinite(first.maxY)) {
        meta.textContent = `峰值 ${U.formatNumber(first.maxY, 3)} (x=${U.formatNumber(first.maxX, 2)}) / 谷值 ${U.formatNumber(first.minY, 3)}`;
      }
      draw();
    });

    requestAnimationFrame(draw);
    return draw;
  }

  /**
   * 渲染参数敏感度曲线 sweep（最神奇交互：可在曲线上直接拖动反推文档中的滑块值！）
   */
  function renderSweepWidget(container, widget, fxRates, callbacks) {
    const wrap = document.createElement('section');
    wrap.className = 'widget-block';

    const header = document.createElement('div');
    header.className = 'widget-head';
    const title = document.createElement('div');
    title.className = 'widget-title';
    title.textContent = widget.title;
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'widget-line-btn';
    badge.textContent = `第 ${widget.lineIndex + 1} 行`;
    badge.addEventListener('click', () => callbacks.onJumpLine && callbacks.onJumpLine(widget.lineIndex));
    header.append(title, badge);
    wrap.appendChild(header);

    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'widget-canvas-wrap is-interactive';
    const canvas = document.createElement('canvas');
    canvas.className = 'widget-canvas';
    canvasWrap.appendChild(canvas);
    wrap.appendChild(canvasWrap);

    const meta = document.createElement('div');
    meta.className = 'widget-meta';
    const curXStr = fmtValWithDim(widget.currentPoint.x, widget.xDim, widget.xDisplayUnit, fxRates);
    const curYStr = widget.currentPoint.y !== null
      ? fmtValWithDim(widget.currentPoint.y, widget.yDim, widget.yDisplayUnit, fxRates)
      : '--';
    meta.textContent = `当前 ${widget.scanVar} = ${curXStr}  →  ${curYStr}（可在图上横向拖动）`;
    wrap.appendChild(meta);
    container.appendChild(wrap);

    const [xMin, xMax] = widget.xRange;
    const [yMin, yMax] = computeYBounds(widget.pts);
    const pad = { l: 64, r: 14, t: 16, b: 26 };

    function draw() {
      const cssW = Math.max(260, canvasWrap.clientWidth || 320);
      const cssH = 192;
      const ctx = setupHiDPICanvas(canvas, cssW, cssH);
      const C = getThemeColors();

      // 动态测量 Y 轴刻度实际像素宽度，确保任何单位与量级均不被裁切
      ctx.font = '10px ui-monospace, SFMono-Regular, Consolas, monospace';
      const yTicks = [];
      let maxTickW = 0;
      for (let i = 0; i <= 3; i++) {
        const yv = yMax - ((yMax - yMin) * i) / 3;
        const label = fmtAxisTick(yv, widget.yDim, widget.yDisplayUnit, fxRates);
        yTicks.push({ i, label });
        const w = ctx.measureText(label).width;
        if (w > maxTickW) maxTickW = w;
      }
      pad.l = Math.max(52, Math.min(96, Math.ceil(maxTickW) + 14));

      const plotW = cssW - pad.l - pad.r;
      const plotH = cssH - pad.t - pad.b;

      ctx.clearRect(0, 0, cssW, cssH);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, cssW, cssH);

      const toX = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * plotW;
      const toY = (y) => pad.t + ((yMax - y) / (yMax - yMin)) * plotH;

      // 网格与刻度
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      for (const tk of yTicks) {
        const gy = pad.t + (plotH * tk.i) / 3;
        ctx.beginPath();
        ctx.moveTo(pad.l, gy);
        ctx.lineTo(pad.l + plotW, gy);
        ctx.stroke();

        ctx.fillStyle = C.text;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(tk.label, pad.l - 6, gy);
      }

      // X 轴首尾标签
      ctx.fillStyle = C.text;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(fmtAxisTick(xMin, widget.xDim, widget.xDisplayUnit, fxRates), pad.l, pad.t + plotH + 6);
      ctx.textAlign = 'right';
      ctx.fillText(fmtAxisTick(xMax, widget.xDim, widget.xDisplayUnit, fxRates), pad.l + plotW, pad.t + plotH + 6);

      // 曲线下方淡面积填充（按连续有效段分别闭合，避免跨断点错误填充）
      ctx.fillStyle = C.fillArea;
      let seg = [];
      const flushFillSeg = () => {
        if (seg.length < 2) {
          seg = [];
          return;
        }
        ctx.beginPath();
        ctx.moveTo(seg[0].px, pad.t + plotH);
        for (const pt of seg) ctx.lineTo(pt.px, pt.py);
        ctx.lineTo(seg[seg.length - 1].px, pad.t + plotH);
        ctx.closePath();
        ctx.fill();
        seg = [];
      };
      for (const p of widget.pts) {
        if (p.y === null || !Number.isFinite(p.y)) {
          flushFillSeg();
          continue;
        }
        seg.push({ px: toX(p.x), py: toY(p.y) });
      }
      flushFillSeg();

      // 主敏感度曲线
      ctx.strokeStyle = C.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      let started = false;
      for (const p of widget.pts) {
        if (p.y === null || !Number.isFinite(p.y)) {
          started = false;
          continue;
        }
        const px = toX(p.x);
        const py = toY(p.y);
        if (!started) { ctx.moveTo(px, py); started = true; } else { ctx.lineTo(px, py); }
      }
      ctx.stroke();

      // 当前滑块点垂线 + 高亮圆点
      const cx = widget.currentPoint.x;
      const cy = widget.currentPoint.y;
      if (Number.isFinite(cx) && cy !== null && Number.isFinite(cy)) {
        const px = Math.max(pad.l, Math.min(pad.l + plotW, toX(cx)));
        const py = Math.max(pad.t, Math.min(pad.t + plotH, toY(cy)));
        ctx.strokeStyle = C.accent;
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, pad.t);
        ctx.lineTo(px, pad.t + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = C.bg;
        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = C.accent;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
    }

    // 反向联动：在曲线上按住拖动直接修改文档中的对应变量滑块！
    let dragging = false;
    function applyPointer(e) {
      const rect = canvas.getBoundingClientRect();
      const plotW = Math.max(10, rect.width - pad.l - pad.r);
      const t = Math.max(0, Math.min(1, (e.clientX - rect.left - pad.l) / plotW));
      const newXVal = xMin + t * (xMax - xMin);
      if (callbacks.onSweepDrag) {
        callbacks.onSweepDrag(widget.scanVar, newXVal);
      }
    }

    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      canvas.setPointerCapture(e.pointerId);
      applyPointer(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (dragging) applyPointer(e);
    });
    canvas.addEventListener('pointerup', () => { dragging = false; });
    canvas.addEventListener('pointercancel', () => { dragging = false; });

    requestAnimationFrame(draw);
    return draw;
  }

  /**
   * 渲染占比条形对比图 bar(...)
   */
  function renderBarWidget(container, widget, callbacks) {
    const wrap = document.createElement('section');
    wrap.className = 'widget-block';

    const header = document.createElement('div');
    header.className = 'widget-head';
    const title = document.createElement('div');
    title.className = 'widget-title';
    title.textContent = widget.title;
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'widget-line-btn';
    badge.textContent = `第 ${widget.lineIndex + 1} 行`;
    badge.addEventListener('click', () => callbacks.onJumpLine && callbacks.onJumpLine(widget.lineIndex));
    header.append(title, badge);
    wrap.appendChild(header);

    const list = document.createElement('div');
    list.className = 'bar-list';
    const maxVal = Math.max(1e-9, ...widget.items.map((it) => Math.abs(it.value)));

    widget.items.forEach((it) => {
      const row = document.createElement('div');
      row.className = 'bar-item';

      const top = document.createElement('div');
      top.className = 'bar-item-head';
      const lbl = document.createElement('span');
      lbl.className = 'bar-item-label';
      lbl.textContent = it.label;

      const pct = widget.total > 0 && it.value >= 0
        ? ` (${((it.value / widget.total) * 100).toFixed(1)}%)`
        : '';
      const val = document.createElement('span');
      val.className = 'bar-item-val';
      val.textContent = `${it.formatted}${pct}`;
      top.append(lbl, val);

      const track = document.createElement('div');
      track.className = 'bar-track';
      const fill = document.createElement('div');
      fill.className = 'bar-fill' + (it.value < 0 ? ' is-negative' : '');
      fill.style.width = `${Math.max(1.5, (Math.abs(it.value) / maxVal) * 100).toFixed(1)}%`;
      track.appendChild(fill);

      row.append(top, track);
      list.appendChild(row);
    });

    wrap.appendChild(list);
    container.appendChild(wrap);
  }

  /**
   * 渲染音乐 BPM 节拍与 LFO 速查表 bpm_table(...)
   */
  function renderBpmWidget(container, widget, callbacks) {
    const wrap = document.createElement('section');
    wrap.className = 'widget-block';

    const header = document.createElement('div');
    header.className = 'widget-head';
    const title = document.createElement('div');
    title.className = 'widget-title';
    title.textContent = widget.title;
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'widget-line-btn';
    badge.textContent = `第 ${widget.lineIndex + 1} 行`;
    badge.addEventListener('click', () => callbacks.onJumpLine && callbacks.onJumpLine(widget.lineIndex));
    header.append(title, badge);
    wrap.appendChild(header);

    const table = document.createElement('table');
    table.className = 'bpm-table';
    table.innerHTML = `
      <thead>
        <tr>
          <th>时值</th>
          <th>直拍 (ms)</th>
          <th>附点 (ms)</th>
          <th>三连音</th>
          <th>LFO (Hz)</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;
    const tbody = table.querySelector('tbody');

    widget.rows.forEach((r) => {
      const tr = document.createElement('tr');
      const cells = [
        { text: r.name, copy: null },
        { text: U.formatNumber(r.straightMs, 1), copy: `${U.formatNumber(r.straightMs, 2)} ms` },
        { text: U.formatNumber(r.dottedMs, 1), copy: `${U.formatNumber(r.dottedMs, 2)} ms` },
        { text: U.formatNumber(r.tripletMs, 1), copy: `${U.formatNumber(r.tripletMs, 2)} ms` },
        { text: U.formatNumber(r.straightHz, 2), copy: `${U.formatNumber(r.straightHz, 3)} Hz` },
      ];
      cells.forEach((c) => {
        const td = document.createElement('td');
        td.textContent = c.text;
        if (c.copy) {
          td.className = 'is-copyable';
          td.title = `点击复制 ${c.copy}`;
          td.addEventListener('click', () => callbacks.onCopy && callbacks.onCopy(c.copy));
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });

    wrap.appendChild(table);
    container.appendChild(wrap);
  }

  function renderWidgets(container, widgets, fxRates, callbacks) {
    container.innerHTML = '';
    const redrawers = [];
    for (const w of widgets) {
      if (w.type === 'plot') {
        redrawers.push(renderPlotWidget(container, w, callbacks));
      } else if (w.type === 'sweep') {
        redrawers.push(renderSweepWidget(container, w, fxRates, callbacks));
      } else if (w.type === 'bar') {
        renderBarWidget(container, w, callbacks);
      } else if (w.type === 'bpm_table') {
        renderBpmWidget(container, w, callbacks);
      }
    }
    return redrawers;
  }

  root.LivingPadCharts = {
    renderWidgets,
  };
})(window);
