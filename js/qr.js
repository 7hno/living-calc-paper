/**
 * 轻量纯本地 QR 码生成器（支持 Byte 模式 Version 1~6, 纠错级别 L，足以覆盖所有局域网 URL）
 * 输出高清 SVG 字符串，零外部网络请求
 */
(function (root) {
  'use strict';

  // GF(256) 对数与反对数表（本原多项式 0x11D）
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const buf = data.concat(new Array(ecLen).fill(0));
    for (let i = 0; i < data.length; i++) {
      const coef = buf[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          buf[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return buf.slice(data.length);
  }

  // Version 1..6 (ECC-L): [totalDataBytes, ecBytesPerBlock, alignmentCenters]
  // 注：Version 1..5 均为单块 (1 block)，Version 6 为 2 块，此处覆盖 Version 1..5（最多 106 字节 UTF-8 URL）完全足够
  const VERSIONS = [
    null,
    { size: 21, dataBytes: 19, ecBytes: 7, align: [] },
    { size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] },
    { size: 29, dataBytes: 55, ecBytes: 15, align: [6, 22] },
    { size: 33, dataBytes: 80, ecBytes: 20, align: [6, 26] },
    { size: 37, dataBytes: 108, ecBytes: 26, align: [6, 30] },
  ];

  function encodeQrMatrix(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let ver = 1;
    while (ver < VERSIONS.length && bytes.length + 2 > VERSIONS[ver].dataBytes) {
      ver++;
    }
    if (ver >= VERSIONS.length) {
      throw new Error('URL 过长，超出轻量二维码容量');
    }

    const spec = VERSIONS[ver];
    const size = spec.size;

    // 构造比特流：Mode 0100 (Byte) + 8-bit 长度 + 数据 + 终止符 0000 + 补齐字节
    const bits = [];
    const pushBits = (val, n) => {
      for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = spec.dataBytes * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      dataCodewords.push(v);
    }
    const pads = [0xec, 0x11];
    let pi = 0;
    while (dataCodewords.length < spec.dataBytes) {
      dataCodewords.push(pads[pi++ % 2]);
    }

    const ecCodewords = rsEncode(dataCodewords, spec.ecBytes);
    const allBytes = dataCodewords.concat(ecCodewords);
    const allBits = [];
    for (const b of allBytes) {
      for (let i = 7; i >= 0; i--) allBits.push((b >> i) & 1);
    }

    // 矩阵初始化：-1 未填，0 白，1 黑；func 标记功能图形
    const mat = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const func = Array.from({ length: size }, () => new Uint8Array(size));

    function setMod(r, c, val, isFunc) {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mat[r][c] = val ? 1 : 0;
      if (isFunc) func[r][c] = 1;
    }

    function drawFinder(tr, tc) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = tr + dr;
          const c = tc + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setMod(r, c, inOuter && (onBorder || inCore), true);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // 定时图形
    for (let i = 8; i < size - 8; i++) {
      setMod(6, i, i % 2 === 0, true);
      setMod(i, 6, i % 2 === 0, true);
    }

    // 对齐图形（Version >= 2）
    if (spec.align.length >= 2) {
      const ar = spec.align[1];
      const ac = spec.align[1];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setMod(ar + dr, ac + dc, dark, true);
        }
      }
    }

    // 暗模块 + 预留格式信息区
    setMod(size - 8, 8, 1, true);
    for (let i = 0; i < 9; i++) {
      if (!func[8][i]) setMod(8, i, 0, true);
      if (!func[i][8]) setMod(i, 8, 0, true);
    }
    for (let i = 0; i < 8; i++) {
      setMod(8, size - 1 - i, 0, true);
      setMod(size - 1 - i, 8, 0, true);
    }

    // 蛇形填充数据位 + 选用 Mask 0 ((r + c) % 2 === 0)
    let bitIdx = 0;
    let upward = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!func[r][c]) {
            const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
            const masked = ((r + c) % 2 === 0) ? (bit ^ 1) : bit;
            mat[r][c] = masked;
          }
        }
      }
      upward = !upward;
    }

    // 写入格式信息：ECC Level L (01) + Mask 0 (000) -> 5位数据 01000 -> BCH + 掩码 0x5412 = 0x77C4 (111011111000100)
    const fmt = 0x77c4;
    const fmtBits = [];
    for (let i = 14; i >= 0; i--) fmtBits.push((fmt >> i) & 1);

    const coords1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    for (let i = 0; i < 15; i++) {
      mat[coords1[i][0]][coords1[i][1]] = fmtBits[i];
    }
    for (let i = 0; i < 7; i++) {
      mat[size - 1 - i][8] = fmtBits[i];
    }
    for (let i = 7; i < 15; i++) {
      mat[8][size - 15 + i] = fmtBits[i];
    }

    return mat;
  }

  function toSvg(text, pxSize) {
    const mat = encodeQrMatrix(text);
    const n = mat.length;
    const margin = 3;
    const total = n + margin * 2;
    const sz = pxSize || 184;
    let d = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (mat[r][c] === 1) {
          d += `M${c + margin},${r + margin}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${sz}" height="${sz}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#FFFFFF"/><path d="${d}" fill="#0F172A"/></svg>`;
  }

  root.LivingPadQR = { encodeQrMatrix, toSvg };
})(typeof globalThis !== 'undefined' ? globalThis : this);
