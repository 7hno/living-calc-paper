/**
 * 活体演算纸：零 eval 表达式解析器与全篇联动演算引擎
 * 支持：中文变量、物理量纲、并联运算符(||)、商业百分数、进制/单位转换(to/in)、
 *       行内滑块([min..max])、用户函数 f(x)、数值微积分(diff/integrate/solve)、
 *       金融函数(pmt/fv)、音乐节拍(beat/freq/note)、活体图表指令(plot/sweep/bar/bpm_table)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./units.js'));
  } else {
    root.LivingPadEngine = factory(root.LivingPadUnits);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (U) {
  'use strict';

  // 标准音名表（用于 freq("A4") / note(440)）
  const NOTE_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const SEMITONE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  function makeQty(value, dim, opts) {
    return Object.assign({
      kind: 'qty',
      value: value,
      dim: dim ? U.cloneDim(dim) : U.cloneDim(U.ZERO_DIM),
      displayUnit: null,
      isPercent: false,
      suffixTag: null,
    }, opts || {});
  }

  function makeText(text) {
    return { kind: 'text', text: String(text), value: NaN, dim: U.cloneDim(U.ZERO_DIM) };
  }

  function parseNoteToFreq(noteStr) {
    const m = /^([A-Ga-g])([#b♯♭]?)(-?\d)$/.exec(String(noteStr).trim());
    if (!m) throw new Error(`无效音名: ${noteStr}`);
    let semi = NOTE_SEMITONES[m[1].toUpperCase()];
    if (m[2] === '#' || m[2] === '♯') semi += 1;
    if (m[2] === 'b' || m[2] === '♭') semi -= 1;
    const oct = parseInt(m[3], 10);
    const midi = (oct + 1) * 12 + semi;
    const hz = 440 * Math.pow(2, (midi - 69) / 12);
    return { midi, hz };
  }

  function freqToNoteInfo(hz) {
    if (hz <= 0 || !Number.isFinite(hz)) throw new Error('频率必须大于 0');
    const midiFloat = 69 + 12 * Math.log2(hz / 440);
    const midi = Math.round(midiFloat);
    const cents = Math.round((midiFloat - midi) * 100);
    const name = SEMITONE_NAMES[((midi % 12) + 12) % 12];
    const oct = Math.floor(midi / 12) - 1;
    const centText = cents === 0 ? '' : (cents > 0 ? ` +${cents}¢` : ` ${cents}¢`);
    return `${name}${oct}${centText}`;
  }

  // ==================== 词法分析器 ====================
  const IDENT_START = /[A-Za-z_\u4E00-\u9FFF\u3400-\u4DBFμΩ°¥￥$€£]/;
  const IDENT_PART = /[A-Za-z0-9_\u4E00-\u9FFF\u3400-\u4DBFμΩ°]/;

  function tokenize(src) {
    const tokens = [];
    const len = src.length;
    let i = 0;

    while (i < len) {
      const ch = src[i];

      // 跳过空白
      if (/\s/.test(ch)) {
        i++;
        continue;
      }

      // 行尾注释 //
      if (ch === '/' && src[i + 1] === '/') {
        break;
      }

      // 范围符号 ..
      if (ch === '.' && src[i + 1] === '.') {
        tokens.push({ type: 'DOTDOT', text: '..', pos: i });
        i += 2;
        continue;
      }

      // 并联运算符 ||
      if (ch === '|' && src[i + 1] === '|') {
        tokens.push({ type: 'PAR', text: '||', pos: i });
        i += 2;
        continue;
      }

      // 双字符运算符
      if ((ch === '<' && src[i + 1] === '<') || (ch === '>' && src[i + 1] === '>')) {
        tokens.push({ type: 'OP', text: src.slice(i, i + 2), pos: i });
        i += 2;
        continue;
      }

      // 字符串字面量（如 freq("A4")）
      if (ch === '"' || ch === "'") {
        const quote = ch;
        let j = i + 1;
        let buf = '';
        while (j < len && src[j] !== quote) {
          buf += src[j++];
        }
        if (j >= len) throw new Error('字符串缺少闭合引号');
        tokens.push({ type: 'STR', text: buf, pos: i });
        i = j + 1;
        continue;
      }

      // 十六进制 / 二进制 / 八进制字面量
      if (ch === '0' && i + 2 < len && (src[i + 1] === 'x' || src[i + 1] === 'X' || src[i + 1] === 'b' || src[i + 1] === 'B' || src[i + 1] === 'o' || src[i + 1] === 'O')) {
        const prefix = src[i + 1].toLowerCase();
        let j = i + 2;
        const re = prefix === 'x' ? /[0-9a-fA-F_]/ : (prefix === 'b' ? /[01_]/ : /[0-7_]/);
        while (j < len && re.test(src[j])) j++;
        const raw = src.slice(i + 2, j).replace(/_/g, '');
        if (raw.length > 0) {
          const radix = prefix === 'x' ? 16 : (prefix === 'b' ? 2 : 8);
          tokens.push({ type: 'NUM', value: parseInt(raw, radix), radix, text: src.slice(i, j), pos: i });
          i = j;
          continue;
        }
      }

      // 普通数字（含小数与科学计数法，注意不吞掉 ".."）
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
        let j = i;
        while (j < len && /[0-9_]/.test(src[j])) j++;
        if (src[j] === '.' && src[j + 1] !== '.') {
          j++;
          while (j < len && /[0-9_]/.test(src[j])) j++;
        }
        // 科学计数法 1e-6 / 2.5E3（防止把 10e 当成单位，仅当 e 后跟数字或正负号+数字）
        if ((src[j] === 'e' || src[j] === 'E') && (/[0-9]/.test(src[j + 1] || '') || ((src[j + 1] === '+' || src[j + 1] === '-') && /[0-9]/.test(src[j + 2] || '')))) {
          j++;
          if (src[j] === '+' || src[j] === '-') j++;
          while (j < len && /[0-9]/.test(src[j])) j++;
        }
        const raw = src.slice(i, j);
        const val = parseFloat(raw.replace(/_/g, ''));
        tokens.push({ type: 'NUM', value: val, radix: 10, text: raw, pos: i, end: j });
        i = j;
        continue;
      }

      // 优先匹配斜杠复合单位（如 MB/s, km/h, m/s）
      let matchedSlash = null;
      for (const su of U.SLASH_UNITS) {
        if (src.startsWith(su, i)) {
          const next = src[i + su.length] || '';
          if (!IDENT_PART.test(next)) {
            matchedSlash = su;
            break;
          }
        }
      }
      if (matchedSlash) {
        tokens.push({ type: 'IDENT', text: matchedSlash, pos: i, end: i + matchedSlash.length });
        i += matchedSlash.length;
        continue;
      }

      // 单字符货币前缀符号（¥ $ € £）
      if ('¥￥$€£'.includes(ch)) {
        tokens.push({ type: 'CURR_PREFIX', text: ch, pos: i, end: i + 1 });
        i++;
        continue;
      }

      // 百分号 %
      if (ch === '%') {
        tokens.push({ type: 'PERCENT', text: '%', pos: i, end: i + 1 });
        i++;
        continue;
      }

      // 标点与运算符（兼容中文全角符号）
      if (ch === '×' || ch === '\u00b7' || ch === '⋅') {
        tokens.push({ type: 'OP', text: '*', pos: i });
        i++;
        continue;
      }
      if (ch === '÷') {
        tokens.push({ type: 'OP', text: '/', pos: i });
        i++;
        continue;
      }
      if (ch === '（') {
        tokens.push({ type: 'LP', text: '(', pos: i });
        i++;
        continue;
      }
      if (ch === '）') {
        tokens.push({ type: 'RP', text: ')', pos: i });
        i++;
        continue;
      }
      if (ch === '，') {
        tokens.push({ type: 'COMMA', text: ',', pos: i });
        i++;
        continue;
      }
      if ('+-*/^&|'.includes(ch)) {
        tokens.push({ type: 'OP', text: ch, pos: i });
        i++;
        continue;
      }
      if (ch === '(') { tokens.push({ type: 'LP', text: '(', pos: i }); i++; continue; }
      if (ch === ')') { tokens.push({ type: 'RP', text: ')', pos: i }); i++; continue; }
      if (ch === ',') { tokens.push({ type: 'COMMA', text: ',', pos: i }); i++; continue; }

      // 标识符 / 单位 / 关键字（支持中英文）
      if (IDENT_START.test(ch)) {
        const prevTok = tokens.length > 0 ? tokens[tokens.length - 1] : null;
        const afterNumber = prevTok && prevTok.type === 'NUM' && prevTok.end === i;
        let j = i + 1;
        while (j < len && IDENT_PART.test(src[j])) {
          // 若紧跟在数字后（如 2小时35分），当前段已构成已知单位且下一字符是数字，则在此截断
          if (afterNumber && /[0-9]/.test(src[j]) && U.lookupUnit(src.slice(i, j))) {
            break;
          }
          j++;
        }
        const word = src.slice(i, j);
        tokens.push({ type: 'IDENT', text: word, pos: i, end: j });
        i = j;
        continue;
      }

      throw new Error(`无法识别的字符 "${ch}"`);
    }

    return tokens;
  }

  // ==================== 递归下降解析器 ====================
  function parseExpression(src, knownVars, fxRates) {
    const tokens = tokenize(src);
    if (tokens.length === 0) return null;
    let pos = 0;

    function peek(offset) {
      return tokens[pos + (offset || 0)] || null;
    }

    function consume() {
      return tokens[pos++];
    }

    function isConvertKeyword(tok) {
      if (!tok || tok.type !== 'IDENT') return false;
      const lo = tok.text.toLowerCase();
      return lo === 'to' || lo === 'in' || tok.text === '转' || tok.text === '换算为' || tok.text === '换算成';
    }

    function isOfKeyword(tok) {
      if (!tok || tok.type !== 'IDENT') return false;
      return tok.text.toLowerCase() === 'of' || tok.text === '的';
    }

    function isUnitToken(tok) {
      if (!tok || tok.type !== 'IDENT') return false;
      // 若已作为用户变量定义，优先按变量处理（除非紧贴在数字之后无空格）
      return U.lookupUnit(tok.text, fxRates) !== null;
    }

    // 顶层：支持尾部 "to/in 目标单位或进制"
    function parseConvert() {
      let node = parseBitwise();
      while (isConvertKeyword(peek())) {
        consume();
        const target = consume();
        if (!target || (target.type !== 'IDENT' && target.type !== 'CURR_PREFIX')) {
          throw new Error('转换关键字后缺少目标单位或进制');
        }
        node = { type: 'CONVERT', expr: node, target: target.text };
      }
      return node;
    }

    function parseBitwise() {
      let left = parseParallel();
      while (peek() && peek().type === 'OP' && (peek().text === '&' || peek().text === '|' || peek().text === '<<' || peek().text === '>>')) {
        const op = consume().text;
        const right = parseParallel();
        left = { type: 'BIN', op, left, right };
      }
      return left;
    }

    // 电阻并联 ||（优先级低于加减还是高于加减？电路里习惯 R1 + R2 || R3 = R1 + (R2||R3)，所以高于加减、低于乘除）
    function parseParallel() {
      return parseAddSub();
    }

    function parseAddSub() {
      let left = parseParOp();
      while (peek() && peek().type === 'OP' && (peek().text === '+' || peek().text === '-')) {
        const op = consume().text;
        const right = parseParOp();
        left = { type: 'BIN', op, left, right };
      }
      return left;
    }

    function parseParOp() {
      let left = parseMulDiv();
      while (peek() && peek().type === 'PAR') {
        consume();
        const right = parseMulDiv();
        left = { type: 'PAR', left, right };
      }
      return left;
    }

    function parseMulDiv() {
      let left = parseOf();
      while (true) {
        const t = peek();
        if (!t) break;
        if (t.type === 'OP' && (t.text === '*' || t.text === '/')) {
          const op = consume().text;
          const right = parseOf();
          left = { type: 'BIN', op, left, right };
        } else if (
          // 隐式乘法：如 2pi、3(x+1)、(a+b)(c+d)，但排除转换词与 of
          (t.type === 'LP' || (t.type === 'IDENT' && !isConvertKeyword(t) && !isOfKeyword(t))) &&
          (left.type === 'NUM' || left.type === 'UNIT_LIT' || left.type === 'GROUP' || left.type === 'IDENT' || left.type === 'PERCENT_VAL')
        ) {
          const right = parseOf();
          left = { type: 'BIN', op: '*', left, right };
        } else {
          break;
        }
      }
      return left;
    }

    // 支持 "20% of 500" 或 "15% 的 800"
    function parseOf() {
      let left = parseUnary();
      if (isOfKeyword(peek())) {
        consume();
        const right = parseUnary();
        return { type: 'BIN', op: '*', left, right };
      }
      return left;
    }

    function parseUnary() {
      const t = peek();
      if (t && t.type === 'OP' && (t.text === '+' || t.text === '-')) {
        consume();
        return { type: 'UNARY', op: t.text, expr: parseUnary() };
      }
      // 货币前缀如 ¥299 / $19.9
      if (t && t.type === 'CURR_PREFIX') {
        const sym = consume().text;
        const inner = parsePow();
        return { type: 'UNIT_APPLY', expr: inner, unit: sym };
      }
      return parsePow();
    }

    function parsePow() {
      let base = parsePostfix();
      if (peek() && peek().type === 'OP' && peek().text === '^') {
        consume();
        const exp = parseUnary();
        return { type: 'BIN', op: '^', left: base, right: exp };
      }
      return base;
    }

    function parsePostfix() {
      let node = parsePrimary();

      // 支持紧跟在数字/表达式后的百分号或单位，以及复合时间 (如 2小时35分20秒)
      while (peek()) {
        const t = peek();
        if (t.type === 'PERCENT') {
          consume();
          node = { type: 'PERCENT_VAL', expr: node };
          continue;
        }
        if (t.type === 'IDENT' && !isConvertKeyword(t) && !isOfKeyword(t)) {
          const isKnownUserVar = knownVars && knownVars.has(t.text);
          // 紧贴在数字后面（或者不是已知用户变量且是已知单位）时，视为附加单位
          const adjacentToPrev = node.end !== undefined && t.pos === node.end;
          if (isUnitToken(t) && (adjacentToPrev || !isKnownUserVar)) {
            const unitTok = consume();
            node = { type: 'UNIT_APPLY', expr: node, unit: unitTok.text, end: unitTok.end };

            // 检查复合时间链：例如 2小时 35分 20秒
            if (U.isTimeUnitName(unitTok.text)) {
              while (peek() && peek().type === 'NUM' && peek(1) && peek(1).type === 'IDENT' && U.isTimeUnitName(peek(1).text)) {
                const nTok = consume();
                const uTok = consume();
                const part = { type: 'UNIT_APPLY', expr: { type: 'NUM', value: nTok.value, radix: nTok.radix }, unit: uTok.text, end: uTok.end };
                node = { type: 'BIN', op: '+', left: node, right: part, end: uTok.end };
              }
            }
            continue;
          }
        }
        break;
      }

      return node;
    }

    function parsePrimary() {
      const t = peek();
      if (!t) throw new Error('表达式意外结束');

      if (t.type === 'NUM') {
        consume();
        return { type: 'NUM', value: t.value, radix: t.radix, end: t.end };
      }

      if (t.type === 'STR') {
        consume();
        return { type: 'STR', value: t.text };
      }

      if (t.type === 'LP') {
        consume();
        const inner = parseConvert();
        if (!peek() || peek().type !== 'RP') throw new Error('缺少闭合右括号 ")"');
        const rp = consume();
        return { type: 'GROUP', expr: inner, end: rp.pos + 1 };
      }

      if (t.type === 'IDENT') {
        const tok = consume();
        // 函数调用 name(arg1, arg2, ...)
        if (peek() && peek().type === 'LP') {
          consume();
          const args = [];
          if (peek() && peek().type !== 'RP') {
            while (true) {
              let arg = parseConvert();
              // 支持范围参数 min..max（用于 plot / sweep）
              if (peek() && peek().type === 'DOTDOT') {
                consume();
                const hi = parseConvert();
                arg = { type: 'RANGE', lo: arg, hi };
              }
              args.push(arg);
              if (peek() && peek().type === 'COMMA') {
                consume();
              } else {
                break;
              }
            }
          }
          if (!peek() || peek().type !== 'RP') throw new Error(`函数 ${tok.text} 缺少闭合 ")"`);
          const rp = consume();
          return { type: 'CALL', name: tok.text, args, end: rp.pos + 1 };
        }
        return { type: 'IDENT', name: tok.text, end: tok.end };
      }

      throw new Error(`意外的符号 "${t.text}"`);
    }

    const ast = parseConvert();
    if (pos < tokens.length) {
      throw new Error(`多余的符号 "${tokens[pos].text}"`);
    }
    return ast;
  }

  // ==================== AST 求值器 ====================
  const BUILTIN_CONSTS = {
    pi: Math.PI,
    PI: Math.PI,
    π: Math.PI,
    e: Math.E,
    tau: Math.PI * 2,
    c: 299792458, // m/s（保留仅在显式 c_light 时带量纲，此处普通常数或速度？）
  };

  function evalAst(node, env) {
    if (!node) return null;

    switch (node.type) {
      case 'NUM':
        return makeQty(node.value, U.ZERO_DIM, { inputRadix: node.radix });

      case 'QTY_LIT':
        return node.qty;

      case 'STR':
        return makeText(node.value);

      case 'GROUP':
        return evalAst(node.expr, env);

      case 'PERCENT_VAL': {
        const inner = evalAst(node.expr, env);
        return makeQty(inner.value / 100, inner.dim, { isPercent: true, rawPercent: true });
      }

      case 'UNIT_APPLY': {
        const inner = evalAst(node.expr, env);
        const u = U.lookupUnit(node.unit, env.fxRates);
        if (!u) throw new Error(`未知单位 "${node.unit}"`);
        const newDim = U.addDim(inner.dim, u.dim);
        return makeQty(inner.value * u.factor, newDim, {
          displayUnit: U.isZeroDim(inner.dim) ? node.unit : null,
        });
      }

      case 'IDENT': {
        const name = node.name;
        const lo = name.toLowerCase();

        // 局部绑定（函数形参 / plot 的 x）最优先
        if (env.locals && env.locals.has(name)) {
          return env.locals.get(name);
        }

        // 上一行结果
        if (lo === 'prev' || lo === 'ans' || name === '上行' || name === '上一行') {
          if (!env.lastQty) throw new Error('上方暂无可引用的计算结果');
          return env.lastQty;
        }

        // 当前小节自动求和 / 平均
        if (lo === 'sum' || name === '总计' || name === '小计' || name === '合计') {
          return computeSectionAgg(env.sectionValues, 'sum');
        }
        if (lo === 'avg' || lo === 'mean' || name === '平均' || name === '均值') {
          return computeSectionAgg(env.sectionValues, 'avg');
        }

        // 用户已定义变量
        if (env.vars.has(name)) {
          return env.vars.get(name);
        }

        // 内置数学常数
        if (Object.prototype.hasOwnProperty.call(BUILTIN_CONSTS, name)) {
          if (name === 'c') {
            return makeQty(299792458, U.D.SPEED, { displayUnit: 'm/s' });
          }
          return makeQty(BUILTIN_CONSTS[name], U.ZERO_DIM);
        }

        // 独立货币/单位（用于如 "USD" 查看默认汇率）
        const u = U.lookupUnit(name, env.fxRates);
        if (u) {
          return makeQty(u.factor, u.dim, { displayUnit: name });
        }

        throw new Error(`未定义变量 "${name}"`);
      }

      case 'UNARY': {
        const inner = evalAst(node.expr, env);
        const v = node.op === '-' ? -inner.value : inner.value;
        return makeQty(v, inner.dim, { displayUnit: inner.displayUnit, isPercent: inner.isPercent });
      }

      case 'PAR': {
        // 电阻/阻抗并联：a || b = (a * b) / (a + b)
        const a = evalAst(node.left, env);
        const b = evalAst(node.right, env);
        if (!U.sameDim(a.dim, b.dim)) {
          throw new Error('并联运算两侧单位量纲必须一致');
        }
        const denom = a.value + b.value;
        if (Math.abs(denom) < 1e-18) throw new Error('并联分母为零');
        return makeQty((a.value * b.value) / denom, a.dim, { displayUnit: null });
      }

      case 'BIN': {
        const a = evalAst(node.left, env);
        const b = evalAst(node.right, env);
        const op = node.op;

        if (op === '+' || op === '-') {
          // Soulver 商业百分数直觉：1000 + 20% = 1200，500元 - 15% = 425元
          if (b.rawPercent && U.isZeroDim(b.dim) && !a.rawPercent) {
            const factor = op === '+' ? (1 + b.value) : (1 - b.value);
            return makeQty(a.value * factor, a.dim, { displayUnit: a.displayUnit });
          }
          if (!U.sameDim(a.dim, b.dim)) {
            throw new Error(`量纲不兼容，无法进行 "${op}" 运算`);
          }
          const v = op === '+' ? a.value + b.value : a.value - b.value;
          // 若同为货币，优先保留前一项货币符号（除非不同货币相加则默认人民币）
          let du = null;
          if (a.displayUnit && b.displayUnit && a.displayUnit === b.displayUnit) {
            du = a.displayUnit;
          } else if (U.sameDim(a.dim, U.D.CURRENCY)) {
            du = a.displayUnit && (!b.displayUnit || a.displayUnit === b.displayUnit) ? a.displayUnit : 'CNY';
          }
          return makeQty(v, a.dim, { displayUnit: du, isPercent: a.isPercent && b.isPercent });
        }

        if (op === '*') {
          const newDim = U.addDim(a.dim, b.dim);
          let du = null;
          if (U.isZeroDim(a.dim) && b.displayUnit) du = b.displayUnit;
          else if (U.isZeroDim(b.dim) && a.displayUnit) du = a.displayUnit;
          return makeQty(a.value * b.value, newDim, { displayUnit: du });
        }

        if (op === '/') {
          if (Math.abs(b.value) === 0) throw new Error('除数不能为零');
          const newDim = U.subDim(a.dim, b.dim);
          let du = null;
          if (U.isZeroDim(b.dim) && a.displayUnit) du = a.displayUnit;
          return makeQty(a.value / b.value, newDim, { displayUnit: du });
        }

        if (op === '^') {
          if (!U.isZeroDim(b.dim)) throw new Error('指数必须为无量纲纯数字');
          const newDim = U.scaleDim(a.dim, b.value);
          return makeQty(Math.pow(a.value, b.value), newDim);
        }

        // 位运算
        if (op === '&' || op === '|' || op === '<<' || op === '>>') {
          const ia = Math.trunc(a.value);
          const ib = Math.trunc(b.value);
          let r = 0;
          if (op === '&') r = ia & ib;
          else if (op === '|') r = ia | ib;
          else if (op === '<<') r = ia << ib;
          else if (op === '>>') r = ia >> ib;
          return makeQty(r, U.ZERO_DIM);
        }

        throw new Error(`不支持的运算符 "${op}"`);
      }

      case 'CONVERT': {
        const val = evalAst(node.expr, env);
        const targetRaw = node.target;
        const lo = targetRaw.toLowerCase();

        // 进制转换
        if (lo === 'hex' || targetRaw === '十六进制') {
          return { kind: 'radix', value: val.value, radix: 16, dim: U.cloneDim(U.ZERO_DIM) };
        }
        if (lo === 'bin' || targetRaw === '二进制') {
          return { kind: 'radix', value: val.value, radix: 2, dim: U.cloneDim(U.ZERO_DIM) };
        }
        if (lo === 'oct' || targetRaw === '八进制') {
          return { kind: 'radix', value: val.value, radix: 8, dim: U.cloneDim(U.ZERO_DIM) };
        }
        if (lo === 'dec' || targetRaw === '十进制') {
          return { kind: 'radix', value: val.value, radix: 10, dim: U.cloneDim(U.ZERO_DIM) };
        }
        if (lo === 'percent' || targetRaw === '百分比' || targetRaw === '%') {
          return makeQty(val.value, val.dim, { isPercent: true });
        }

        // 物理/货币单位转换
        const targetUnit = U.lookupUnit(targetRaw, env.fxRates);
        if (!targetUnit) throw new Error(`无法识别转换目标 "${targetRaw}"`);
        if (!U.sameDim(val.dim, targetUnit.dim)) {
          // 特殊照顾：无量纲纯弧度允许转角度 deg
          if (U.isZeroDim(val.dim) && U.sameDim(targetUnit.dim, U.D.ANGLE)) {
            return makeQty(val.value, U.D.ANGLE, { displayUnit: targetRaw });
          }
          throw new Error(`量纲不同，无法转换为 "${targetRaw}"`);
        }
        return makeQty(val.value, val.dim, { displayUnit: targetRaw });
      }

      case 'CALL':
        return evalCall(node, env);

      default:
        throw new Error(`未知节点类型: ${node.type}`);
    }
  }

  function computeSectionAgg(list, mode) {
    if (!list || list.length === 0) throw new Error('当前小节尚无可汇总数值');
    const baseDim = list[0].dim;
    const matched = list.filter((q) => U.sameDim(q.dim, baseDim));
    let acc = 0;
    for (const q of matched) acc += q.value;
    const v = mode === 'avg' ? acc / matched.length : acc;
    return makeQty(v, baseDim, { displayUnit: matched[0].displayUnit || null });
  }

  function evalWithLocal(ast, env, varName, qty) {
    const locals = new Map(env.locals || []);
    locals.set(varName, qty);
    return evalAst(ast, Object.assign({}, env, { locals }));
  }

  function evalCall(node, env) {
    const name = node.name;
    const lo = name.toLowerCase();
    const args = node.args;

    // ===== 活体图形指令（延迟求值） =====
    if (lo === 'plot') {
      if (env.skipWidgets) return makeText('');
      if (args.length < 1) throw new Error('plot 至少需要 1 个表达式，如 plot(sin(x), 0..6.28)');
      let rangeLo = -10;
      let rangeHi = 10;
      const exprNodes = [];
      for (const a of args) {
        if (a.type === 'RANGE') {
          rangeLo = evalAst(a.lo, env).value;
          rangeHi = evalAst(a.hi, env).value;
        } else {
          exprNodes.push(a);
        }
      }
      if (exprNodes.length === 0) throw new Error('plot 缺少函数表达式');
      if (rangeHi <= rangeLo) throw new Error('绘图区间上限必须大于下限');

      const N = 220;
      const series = exprNodes.map((exprAst, idx) => {
        const rawPts = [];
        let minY = Infinity;
        let maxY = -Infinity;
        let minX = rangeLo;
        let maxX = rangeLo;
        const evalPlotY = (xv) => {
          try {
            const q = evalWithLocal(exprAst, env, 'x', makeQty(xv, U.ZERO_DIM));
            const y = q.value;
            return (Number.isFinite(y) && Math.abs(y) < 1e12) ? y : null;
          } catch (_) {
            return null;
          }
        };
        for (let i = 0; i <= N; i++) {
          const x = rangeLo + (rangeHi - rangeLo) * (i / N);
          const y = evalPlotY(x);
          if (y !== null) {
            rawPts.push({ x, y });
            if (y < minY) { minY = y; minX = x; }
            if (y > maxY) { maxY = y; maxX = x; }
          } else {
            rawPts.push({ x, y: null });
          }
        }

        // 检测垂直渐近线或断点跳变，插入 null 断开连线，避免跨奇点画出伪穿越线段
        const diffs = [];
        for (let i = 1; i < rawPts.length; i++) {
          if (rawPts[i - 1].y !== null && rawPts[i].y !== null) {
            diffs.push(Math.abs(rawPts[i].y - rawPts[i - 1].y));
          }
        }
        diffs.sort((a, b) => a - b);
        const medDiff = diffs.length > 0 ? diffs[Math.floor(diffs.length * 0.5)] : 0;
        const jumpThresh = Math.max(1e-6, medDiff * 25);

        const pts = [];
        for (let i = 0; i < rawPts.length; i++) {
          if (i > 0 && rawPts[i - 1].y !== null && rawPts[i].y !== null) {
            const p1 = rawPts[i - 1];
            const p2 = rawPts[i];
            const dy = Math.abs(p2.y - p1.y);
            if (dy > jumpThresh) {
              const loVal = Math.min(p1.y, p2.y);
              const hiVal = Math.max(p1.y, p2.y);
              const margin = dy * 0.1;
              let broken = false;
              for (const frac of [0.25, 0.5, 0.75]) {
                const probeY = evalPlotY(p1.x + (p2.x - p1.x) * frac);
                if (probeY === null || probeY < loVal - margin || probeY > hiVal + margin) {
                  broken = true;
                  break;
                }
              }
              if (broken) {
                pts.push({ x: (p1.x + p2.x) * 0.5, y: null });
              }
            }
          }
          pts.push(rawPts[i]);
        }

        return { label: `y${idx + 1}(x)`, pts, minY, maxY, minX, maxX };
      });

      env.widgets.push({
        type: 'plot',
        lineIndex: env.lineIndex,
        title: env.lineSource.trim(),
        xRange: [rangeLo, rangeHi],
        series,
      });

      const first = series[0];
      const summary = Number.isFinite(first.maxY)
        ? `曲线 [${U.formatNumber(first.minY, 2)} .. ${U.formatNumber(first.maxY, 2)}]`
        : '已生成函数曲线';
      return makeText(summary);
    }

    // 参数敏感度扫描 sweep(目标变量, 扫描变量, [可选范围 min..max])
    if (lo === 'sweep') {
      if (env.skipWidgets) return makeText('');
      if (args.length < 2) throw new Error('用法: sweep(目标表达式, 自变量名, 最小值..最大值)');
      const targetAst = args[0];
      const varArg = args[1];
      if (varArg.type !== 'IDENT') throw new Error('sweep 第 2 个参数必须是变量名');
      const scanVar = varArg.name;

      let loQty = null;
      let hiQty = null;
      if (args[2] && args[2].type === 'RANGE') {
        loQty = evalAst(args[2].lo, env);
        hiQty = evalAst(args[2].hi, env);
      } else if (env.sliderMeta.has(scanVar)) {
        const sm = env.sliderMeta.get(scanVar);
        loQty = sm.minQty;
        hiQty = sm.maxQty;
      } else {
        throw new Error(`请为 ${scanVar} 指定扫描范围（如 1..100）或先定义滑块`);
      }

      if (!U.sameDim(loQty.dim, hiQty.dim)) throw new Error('sweep 扫描范围上下限单位不一致');
      const curXQty = env.vars.get(scanVar);
      const curXVal = curXQty ? curXQty.value : (loQty.value + hiQty.value) / 2;

      const N = 120;
      const rawPts = [];
      let ySampleQty = null;
      let curYVal = null;

      const evalSweepAt = (xv) => {
        const xq = makeQty(xv, loQty.dim, {
          displayUnit: loQty.displayUnit,
          isPercent: loQty.isPercent,
        });
        return env.replayForSweep(scanVar, xq, targetAst, env.lineIndex);
      };

      for (let i = 0; i <= N; i++) {
        const xv = loQty.value + (hiQty.value - loQty.value) * (i / N);
        const resQ = evalSweepAt(xv);
        if (resQ && resQ.kind === 'qty' && Number.isFinite(resQ.value) && Math.abs(resQ.value) < 1e12) {
          if (!ySampleQty) ySampleQty = resQ;
          rawPts.push({ x: xv, y: resQ.value });
        } else {
          rawPts.push({ x: xv, y: null });
        }
      }

      // 检测扫描曲线在采样格点间的非网格奇点/断点，插入 null 断开
      const sDiffs = [];
      for (let i = 1; i < rawPts.length; i++) {
        if (rawPts[i - 1].y !== null && rawPts[i].y !== null) {
          sDiffs.push(Math.abs(rawPts[i].y - rawPts[i - 1].y));
        }
      }
      sDiffs.sort((a, b) => a - b);
      const sMedDiff = sDiffs.length > 0 ? sDiffs[Math.floor(sDiffs.length * 0.5)] : 0;
      const sJumpThresh = Math.max(1e-6, sMedDiff * 25);

      const pts = [];
      for (let i = 0; i < rawPts.length; i++) {
        if (i > 0 && rawPts[i - 1].y !== null && rawPts[i].y !== null) {
          const p1 = rawPts[i - 1];
          const p2 = rawPts[i];
          const dy = Math.abs(p2.y - p1.y);
          if (dy > sJumpThresh) {
            const loVal = Math.min(p1.y, p2.y);
            const hiVal = Math.max(p1.y, p2.y);
            const margin = dy * 0.1;
            let broken = false;
            for (const frac of [0.25, 0.5, 0.75]) {
              const probeQ = evalSweepAt(p1.x + (p2.x - p1.x) * frac);
              const py = probeQ && probeQ.kind === 'qty' && Number.isFinite(probeQ.value) ? probeQ.value : null;
              if (py === null || py < loVal - margin || py > hiVal + margin) {
                broken = true;
                break;
              }
            }
            if (broken) {
              pts.push({ x: (p1.x + p2.x) * 0.5, y: null });
            }
          }
        }
        pts.push(rawPts[i]);
      }

      // 计算当前点
      const curRes = evalSweepAt(curXVal);
      if (curRes && curRes.kind === 'qty' && Number.isFinite(curRes.value)) {
        curYVal = curRes.value;
        ySampleQty = curRes;
      }

      env.widgets.push({
        type: 'sweep',
        lineIndex: env.lineIndex,
        title: `${astLabel(targetAst)} 随 ${scanVar} 变化`,
        scanVar,
        xRange: [loQty.value, hiQty.value],
        xDim: loQty.dim,
        xDisplayUnit: loQty.displayUnit,
        yDim: ySampleQty ? ySampleQty.dim : U.ZERO_DIM,
        yDisplayUnit: ySampleQty ? ySampleQty.displayUnit : null,
        currentPoint: { x: curXVal, y: curYVal },
        pts,
      });

      return makeText(curRes ? `当前 ${U.formatQuantity(curRes, env.fxRates)}` : '已生成敏感度曲线');
    }

    // 占比条形对比图 bar(变量1, 变量2, ...)
    if (lo === 'bar') {
      if (env.skipWidgets) return makeText('');
      if (args.length < 2) throw new Error('bar 至少需要 2 个项目，如 bar(房租, 伙食, 交通)');
      const items = args.map((a) => {
        const q = evalAst(a, env);
        return {
          label: astLabel(a),
          value: q.value,
          formatted: U.formatQuantity(q, env.fxRates),
          dim: q.dim,
        };
      });
      const total = items.reduce((s, it) => s + Math.max(0, it.value), 0);
      env.widgets.push({
        type: 'bar',
        lineIndex: env.lineIndex,
        title: '构成占比对比',
        items,
        total,
      });
      return makeText(`${items.length} 项对比图`);
    }

    // 音乐 BPM 节拍与 LFO 延时速查表
    if (lo === 'bpm_table' || lo === 'bpmtable') {
      if (env.skipWidgets) return makeText('');
      if (args.length < 1) throw new Error('用法: bpm_table(128)');
      const bpm = evalAst(args[0], env).value;
      if (bpm <= 0 || bpm > 600) throw new Error('BPM 应在 1 ~ 600 之间');
      const quarterMs = 60000 / bpm;
      const divs = [
        { name: '1/1 全音符', mult: 4 },
        { name: '1/2 二分', mult: 2 },
        { name: '1/4 四分', mult: 1 },
        { name: '1/8 八分', mult: 0.5 },
        { name: '1/16 十六分', mult: 0.25 },
        { name: '1/32 三十二分', mult: 0.125 },
      ];
      const rows = divs.map((d) => {
        const straight = quarterMs * d.mult;
        const dotted = straight * 1.5;
        const triplet = straight * (2 / 3);
        return {
          name: d.name,
          straightMs: straight,
          dottedMs: dotted,
          tripletMs: triplet,
          straightHz: 1000 / straight,
        };
      });
      env.widgets.push({
        type: 'bpm_table',
        lineIndex: env.lineIndex,
        title: `${U.formatNumber(bpm, 1)} BPM 延时与 LFO 速查`,
        bpm,
        rows,
      });
      return makeText(`1/4 = ${U.formatNumber(quarterMs, 2)} ms`);
    }

    // ===== 数值微积分高阶函数 =====
    if (lo === 'diff') {
      if (args.length !== 2) throw new Error('用法: diff(含x表达式, x0)');
      const x0 = evalAst(args[1], env).value;
      const h = Math.max(1e-6, Math.abs(x0) * 1e-6);
      const fp = evalWithLocal(args[0], env, 'x', makeQty(x0 + h, U.ZERO_DIM)).value;
      const fm = evalWithLocal(args[0], env, 'x', makeQty(x0 - h, U.ZERO_DIM)).value;
      return makeQty((fp - fm) / (2 * h), U.ZERO_DIM);
    }

    if (lo === 'integrate' || lo === 'int') {
      if (args.length !== 3) throw new Error('用法: integrate(含x表达式, 下限, 上限)');
      const a = evalAst(args[1], env).value;
      const b = evalAst(args[2], env).value;
      const n = 200; // 复合辛普森法（200 子区间，高精度）
      const h = (b - a) / n;
      let sum = evalWithLocal(args[0], env, 'x', makeQty(a, U.ZERO_DIM)).value
              + evalWithLocal(args[0], env, 'x', makeQty(b, U.ZERO_DIM)).value;
      for (let i = 1; i < n; i++) {
        const x = a + i * h;
        const y = evalWithLocal(args[0], env, 'x', makeQty(x, U.ZERO_DIM)).value;
        sum += (i % 2 === 0 ? 2 : 4) * y;
      }
      return makeQty((sum * h) / 3, U.ZERO_DIM);
    }

    if (lo === 'solve') {
      if (args.length !== 3) throw new Error('用法: solve(含x表达式, 下限, 上限)');
      const a0 = evalAst(args[1], env).value;
      const b0 = evalAst(args[2], env).value;
      if (!Number.isFinite(a0) || !Number.isFinite(b0) || a0 === b0) {
        throw new Error('solve 求根区间无效');
      }
      const loBound = Math.min(a0, b0);
      const hiBound = Math.max(a0, b0);
      const safeF = (x) => {
        try {
          const v = evalWithLocal(args[0], env, 'x', makeQty(x, U.ZERO_DIM)).value;
          return Number.isFinite(v) ? v : NaN;
        } catch (_) {
          return NaN;
        }
      };

      const fa0 = safeF(loBound);
      const fb0 = safeF(hiBound);
      if (Number.isFinite(fa0) && Math.abs(fa0) < 1e-12) return makeQty(loBound, U.ZERO_DIM);
      if (Number.isFinite(fb0) && Math.abs(fb0) < 1e-12) return makeQty(hiBound, U.ZERO_DIM);

      // 始终分段扫描全部变号子区间，并做连续实根残差校验，避免把极点/垂直渐近线误报成零点
      const steps = 120;
      let rejectedDiscontinuity = false;
      let px = loBound;
      let pf = fa0;

      for (let i = 1; i <= steps; i++) {
        const cx = loBound + (hiBound - loBound) * (i / steps);
        const cf = safeF(cx);
        if (Number.isFinite(cf) && Math.abs(cf) < 1e-12) {
          return makeQty(cx, U.ZERO_DIM);
        }
        if (Number.isFinite(pf) && Number.isFinite(cf) && pf * cf < 0) {
          let a = px;
          let fa = pf;
          let b = cx;
          let fb = cf;
          const initScale = Math.max(1, Math.abs(pf), Math.abs(cf));
          let hitInvalid = false;

          for (let iter = 0; iter < 80; iter++) {
            const m = 0.5 * (a + b);
            const fm = safeF(m);
            if (!Number.isFinite(fm)) {
              hitInvalid = true;
              break;
            }
            if (Math.abs(fm) < 1e-12) {
              return makeQty(m, U.ZERO_DIM);
            }
            if (fa * fm <= 0) {
              b = m;
              fb = fm;
            } else {
              a = m;
              fa = fm;
            }
            if (Math.abs(b - a) <= Math.max(1e-13, Math.abs(m) * 1e-13)) {
              break;
            }
          }

          if (!hitInvalid) {
            const m = 0.5 * (a + b);
            const fm = safeF(m);
            const continuousResidualOk =
              Number.isFinite(fm) &&
              Number.isFinite(fa) &&
              Number.isFinite(fb) &&
              Math.abs(fm) <= 1e-6 * initScale &&
              Math.abs(fm) <= 1e-4 &&
              Math.abs(fa) <= 0.05 * initScale &&
              Math.abs(fb) <= 0.05 * initScale;
            if (continuousResidualOk) {
              return makeQty(m, U.ZERO_DIM);
            }
          }
          rejectedDiscontinuity = true;
        }
        px = cx;
        pf = cf;
      }

      if (rejectedDiscontinuity) {
        throw new Error('区间内未发现连续实根（存在断点或奇点）');
      }
      throw new Error('区间内未发现变号实根');
    }

    // ===== 用户自定义函数调用 f(arg) =====
    if (env.userFuncs.has(name)) {
      const fn = env.userFuncs.get(name);
      if (args.length !== fn.params.length) {
        throw new Error(`函数 ${name} 需要 ${fn.params.length} 个参数`);
      }
      const locals = new Map(env.locals || []);
      for (let i = 0; i < fn.params.length; i++) {
        locals.set(fn.params[i], evalAst(args[i], env));
      }
      return evalAst(fn.bodyAst, Object.assign({}, env, { locals }));
    }

    // ===== 常规及工程/音乐/金融内置函数 =====
    const vals = args.map((a) => evalAst(a, env));
    const v0 = vals[0];

    switch (lo) {
      case 'sqrt':
        if (v0.value < 0) throw new Error('负数无法开平方');
        return makeQty(Math.sqrt(v0.value), U.scaleDim(v0.dim, 0.5));
      case 'cbrt':
        return makeQty(Math.cbrt(v0.value), U.scaleDim(v0.dim, 1 / 3));
      case 'abs':
        return makeQty(Math.abs(v0.value), v0.dim, { displayUnit: v0.displayUnit });
      case 'round': {
        const digits = vals[1] ? Math.trunc(vals[1].value) : 0;
        const p = Math.pow(10, digits);
        return makeQty(Math.round(v0.value * p) / p, v0.dim, { displayUnit: v0.displayUnit });
      }
      case 'floor':
        return makeQty(Math.floor(v0.value), v0.dim);
      case 'ceil':
        return makeQty(Math.ceil(v0.value), v0.dim);
      case 'sin': return makeQty(Math.sin(v0.value), U.ZERO_DIM);
      case 'cos': return makeQty(Math.cos(v0.value), U.ZERO_DIM);
      case 'tan': return makeQty(Math.tan(v0.value), U.ZERO_DIM);
      case 'asin': return makeQty(Math.asin(v0.value), U.D.ANGLE, { displayUnit: 'deg' });
      case 'acos': return makeQty(Math.acos(v0.value), U.D.ANGLE, { displayUnit: 'deg' });
      case 'atan': return makeQty(Math.atan(v0.value), U.D.ANGLE, { displayUnit: 'deg' });
      case 'atan2': return makeQty(Math.atan2(vals[0].value, vals[1].value), U.D.ANGLE, { displayUnit: 'deg' });
      case 'sinh': return makeQty(Math.sinh(v0.value), U.ZERO_DIM);
      case 'cosh': return makeQty(Math.cosh(v0.value), U.ZERO_DIM);
      case 'tanh': return makeQty(Math.tanh(v0.value), U.ZERO_DIM);
      case 'exp': return makeQty(Math.exp(v0.value), U.ZERO_DIM);
      case 'ln':
      case 'log':
        if (v0.value <= 0) throw new Error('对数参数必须大于 0');
        return makeQty(Math.log(v0.value), U.ZERO_DIM);
      case 'log10':
        if (v0.value <= 0) throw new Error('对数参数必须大于 0');
        return makeQty(Math.log10(v0.value), U.ZERO_DIM);
      case 'log2':
        if (v0.value <= 0) throw new Error('对数参数必须大于 0');
        return makeQty(Math.log2(v0.value), U.ZERO_DIM);
      case 'pow':
        return makeQty(Math.pow(vals[0].value, vals[1].value), U.scaleDim(vals[0].dim, vals[1].value));
      case 'hypot':
        return makeQty(Math.hypot(...vals.map((q) => q.value)), vals[0].dim, { displayUnit: vals[0].displayUnit });
      case 'min': {
        let best = vals[0];
        for (const q of vals) if (q.value < best.value) best = q;
        return best;
      }
      case 'max': {
        let best = vals[0];
        for (const q of vals) if (q.value > best.value) best = q;
        return best;
      }
      case 'sum': {
        let acc = 0;
        for (const q of vals) acc += q.value;
        return makeQty(acc, vals[0].dim, { displayUnit: vals[0].displayUnit });
      }
      case 'avg':
      case 'mean': {
        let acc = 0;
        for (const q of vals) acc += q.value;
        return makeQty(acc / vals.length, vals[0].dim, { displayUnit: vals[0].displayUnit });
      }
      case 'par': {
        // 多电阻并联 par(R1, R2, R3...)
        if (vals.length < 2) throw new Error('par 至少需要 2 个值');
        let invSum = 0;
        for (const q of vals) {
          if (!U.sameDim(q.dim, vals[0].dim)) throw new Error('par 参数单位必须一致');
          if (Math.abs(q.value) < 1e-18) return makeQty(0, vals[0].dim);
          invSum += 1 / q.value;
        }
        return makeQty(1 / invSum, vals[0].dim);
      }
      case 'db':
        if (v0.value <= 0) throw new Error('dB 幅值比必须大于 0');
        return makeQty(20 * Math.log10(v0.value), U.ZERO_DIM, { suffixTag: 'dB' });
      case 'dbp':
        if (v0.value <= 0) throw new Error('dBp 功率比必须大于 0');
        return makeQty(10 * Math.log10(v0.value), U.ZERO_DIM, { suffixTag: 'dB' });
      case 'fromdb':
        return makeQty(Math.pow(10, v0.value / 20), U.ZERO_DIM);
      case 'beat': {
        // beat(bpm, div=4) -> 毫秒时间量纲
        const bpm = vals[0].value;
        const div = vals[1] ? vals[1].value : 4;
        if (bpm <= 0 || div <= 0) throw new Error('BPM 与音符分母必须大于 0');
        const sec = (60 / bpm) * (4 / div);
        return makeQty(sec, U.D.TIME, { displayUnit: 'ms' });
      }
      case 'freq': {
        if (v0.kind === 'text') {
          const info = parseNoteToFreq(v0.text);
          return makeQty(info.hz, U.D.FREQ, { displayUnit: 'Hz' });
        }
        // 传入 MIDI 编号如 freq(69) = 440 Hz
        const hz = 440 * Math.pow(2, (v0.value - 69) / 12);
        return makeQty(hz, U.D.FREQ, { displayUnit: 'Hz' });
      }
      case 'note':
        return makeText(freqToNoteInfo(v0.value));
      case 'pmt': {
        // 等额本息月供 pmt(年利率或月利率, 期数, 本金)
        if (vals.length < 3) throw new Error('用法: pmt(每期利率, 期数, 本金)');
        const r = vals[0].value;
        const n = vals[1].value;
        const pv = vals[2];
        const payment = Math.abs(r) < 1e-12 ? pv.value / n : (pv.value * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
        return makeQty(payment, pv.dim, { displayUnit: pv.displayUnit });
      }
      case 'fv': {
        // 复利终值 fv(每期利率, 期数, 每期定投, [初始本金])
        if (vals.length < 3) throw new Error('用法: fv(每期利率, 期数, 每期定投, 初始本金)');
        const r = vals[0].value;
        const n = vals[1].value;
        const pmt = vals[2];
        const pv = vals[3] ? vals[3].value : 0;
        const future = Math.abs(r) < 1e-12
          ? pv + pmt.value * n
          : pv * Math.pow(1 + r, n) + pmt.value * ((Math.pow(1 + r, n) - 1) / r);
        return makeQty(future, pmt.dim, { displayUnit: pmt.displayUnit });
      }
      default:
        throw new Error(`未知函数 "${name}"`);
    }
  }

  function astLabel(node) {
    if (!node) return '';
    if (node.type === 'IDENT') return node.name;
    if (node.type === 'BIN') return `${astLabel(node.left)}${node.op}${astLabel(node.right)}`;
    if (node.type === 'CALL') return `${node.name}(...)`;
    return '表达式';
  }

  // ==================== 行解析与文档联动求值 ====================

  // 滑块语法匹配：
  // 1) "变量 = 10kΩ [1kΩ..100kΩ]" 或 "变量 = 2.5 [0.5..8, 0.1]"
  // 2) "变量 = [1kΩ..100kΩ]"（默认中点）
  const SLIDER_REGEX = /^(.*?)\[\s*([^\]]+?)\s*\.\.\s*([^,\]]+?)(?:\s*,\s*([^\]]+))?\s*\]\s*(?:\/\/.*)?$/;

  // 用户函数定义：f(x) = expr 或 g(x, y) = expr
  const FUNC_DEF_REGEX = /^([A-Za-z_\u4E00-\u9FFF][A-Za-z0-9_\u4E00-\u9FFF]*)\s*\(\s*([^)]+)\s*\)\s*=\s*(.+)$/;

  // 赋值行：变量名 = 表达式 （兼容中文冒号 ： 与 :=）
  const ASSIGN_REGEX = /^([A-Za-z_\u4E00-\u9FFF][A-Za-z0-9_\u4E00-\u9FFF\s]{0,22}?)\s*(?::=|=|：)\s*(.+)$/;

  // 判断是否为“纯自然语言笔记行”（不含任何数学/赋值/单位/函数意图，则安静留白不报错）
  function looksLikeProse(trimmed) {
    if (!trimmed) return true;
    if (trimmed.startsWith('#') || trimmed.startsWith('//') || trimmed.startsWith('>') || trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      return true;
    }
    // 包含等号、算术符、函数括号、区间括号或数字的，尝试计算
    if (/[=：+\-*/^%()[\]0-9]/.test(trimmed)) return false;
    // 关键字汇总行
    const lo = trimmed.toLowerCase();
    if (['sum', 'avg', 'mean', 'prev', 'ans', '总计', '小计', '合计', '平均', '均值', '上行', '上一行'].includes(lo)) {
      return false;
    }
    return true;
  }

  /**
   * 评估整篇文档，返回每行求值结果、变量表、滑块元数据与活体图形清单。
   * 支持 options（overrides / skipWidgets / stopBeforeLine），让普通求值、sweep 扫描与后续反推共用同一套按文档顺序求值核心。
   */
  function evaluateDocument(textOrLines, options) {
    const opts = options || {};
    const rawLines = Array.isArray(textOrLines) ? textOrLines : String(textOrLines || '').split(/\r?\n/);
    const skipWidgets = Boolean(opts.skipWidgets);
    const stopBeforeLine = typeof opts.stopBeforeLine === 'number' ? Math.min(rawLines.length, opts.stopBeforeLine) : rawLines.length;
    let overrides = null;
    if (opts.overrides instanceof Map) {
      overrides = opts.overrides;
    } else if (opts.overrides && typeof opts.overrides === 'object') {
      overrides = new Map(Object.entries(opts.overrides));
    }

    const vars = new Map();
    const userFuncs = new Map();
    const sliderMeta = new Map();
    const fxRates = Object.assign({}, U.DEFAULT_FX);
    const widgets = [];
    const results = [];
    const overriddenVars = new Set();

    let lastQty = null;
    let sectionValues = [];

    function replayForSweep(scanVar, newXQty, targetAst, sweepLineIdx) {
      const simOverrides = new Map();
      simOverrides.set(scanVar, newXQty);
      const sim = evaluateDocument(rawLines, {
        overrides: simOverrides,
        skipWidgets: true,
        stopBeforeLine: typeof sweepLineIdx === 'number' ? sweepLineIdx : rawLines.length,
      });
      if (!sim.overriddenVars.has(scanVar)) {
        sim.vars.set(scanVar, newXQty);
      }
      const simEnv = {
        vars: sim.vars,
        userFuncs: sim.userFuncs,
        sliderMeta: sim.sliderMeta,
        fxRates: sim.fxRates,
        widgets: [],
        lastQty: sim.lastQty,
        sectionValues: sim.sectionValues,
        lineIndex: typeof sweepLineIdx === 'number' ? sweepLineIdx : -1,
        lineSource: '',
        skipWidgets: true,
        replayForSweep: () => null,
      };
      try {
        const q = evalAst(targetAst, simEnv);
        if (!q || q.kind !== 'qty' || !Number.isFinite(q.value)) return null;
        return q;
      } catch (_) {
        return null;
      }
    }

    for (let idx = 0; idx < stopBeforeLine; idx++) {
      const raw = rawLines[idx];
      const trimmed = raw.trim();

      // 空行或标题行重置当前小节求和统计
      if (!trimmed) {
        sectionValues = [];
        results.push({ lineIndex: idx, kind: 'blank', formatted: '' });
        continue;
      }
      if (trimmed.startsWith('#')) {
        sectionValues = [];
        results.push({ lineIndex: idx, kind: 'heading', level: (trimmed.match(/^#+/) || ['#'])[0].length, formatted: '' });
        continue;
      }
      if (trimmed.startsWith('//') || trimmed.startsWith('>')) {
        results.push({ lineIndex: idx, kind: 'comment', formatted: '' });
        continue;
      }

      // 若是纯说明文字，安静跳过
      if (looksLikeProse(trimmed) && !vars.has(trimmed)) {
        results.push({ lineIndex: idx, kind: 'prose', formatted: '' });
        continue;
      }

      const env = {
        vars,
        userFuncs,
        sliderMeta,
        fxRates,
        widgets,
        lastQty,
        sectionValues,
        lineIndex: idx,
        lineSource: raw,
        skipWidgets,
        replayForSweep,
      };

      let isAssign = false;
      let varName = null;

      try {
        // 1. 检查函数定义 f(x) = ...
        const fnMatch = FUNC_DEF_REGEX.exec(trimmed);
        if (fnMatch) {
          const fnName = fnMatch[1].trim();
          const params = fnMatch[2].split(',').map((s) => s.trim()).filter(Boolean);
          const bodyStr = fnMatch[3].trim();
          const tempVars = new Set(vars.keys());
          params.forEach((p) => tempVars.add(p));
          const bodyAst = parseExpression(bodyStr, tempVars, fxRates);
          userFuncs.set(fnName, { params, bodyAst, bodyStr });
          results.push({
            lineIndex: idx,
            kind: 'funcdef',
            formatted: `fn(${params.join(', ')})`,
            varName: fnName,
          });
          continue;
        }

        // 2. 检查赋值行（含可能的滑块语法）
        const assignMatch = ASSIGN_REGEX.exec(trimmed);
        let rhs = trimmed;

        if (assignMatch) {
          const candidateName = assignMatch[1].trim();
          // 排除类似 "a + b = ..." 的非法左侧
          if (/^[A-Za-z_\u4E00-\u9FFF][A-Za-z0-9_\u4E00-\u9FFF]*$/.test(candidateName)) {
            varName = candidateName;
            rhs = assignMatch[2].trim();
            isAssign = true;
          }
        }

        // 2.5 检查滑块语法 [min..max]
        let sliderInfo = null;
        const sliderMatch = SLIDER_REGEX.exec(rhs);
        if (sliderMatch) {
          const prefixExpr = sliderMatch[1].trim();
          const minStr = sliderMatch[2].trim();
          const maxStr = sliderMatch[3].trim();
          const stepStr = sliderMatch[4] ? sliderMatch[4].trim() : null;

          const minQty = evalAst(parseExpression(minStr, vars, fxRates), env);
          const maxQty = evalAst(parseExpression(maxStr, vars, fxRates), env);
          if (!U.sameDim(minQty.dim, maxQty.dim)) {
            throw new Error('滑块最小值与最大值单位不一致');
          }
          let stepVal = null;
          if (stepStr) {
            const sq = evalAst(parseExpression(stepStr, vars, fxRates), env);
            stepVal = sq.value;
          }

          let curQty;
          if (varName && overrides && overrides.has(varName)) {
            const ov = overrides.get(varName);
            if (!U.sameDim(ov.dim, minQty.dim)) {
              throw new Error('试算覆写值与滑块单位不一致');
            }
            curQty = makeQty(ov.value, ov.dim, {
              displayUnit: ov.displayUnit || minQty.displayUnit || maxQty.displayUnit || null,
              isPercent: ov.isPercent || minQty.isPercent,
              suffixTag: ov.suffixTag || minQty.suffixTag,
            });
            overriddenVars.add(varName);
          } else if (prefixExpr) {
            curQty = evalAst(parseExpression(prefixExpr, vars, fxRates), env);
            if (!U.sameDim(curQty.dim, minQty.dim)) {
              throw new Error('滑块当前值与范围单位不一致');
            }
          } else {
            const mid = (minQty.value + maxQty.value) / 2;
            curQty = makeQty(mid, minQty.dim, { displayUnit: minQty.displayUnit, isPercent: minQty.isPercent });
          }

          // 确定在原始行内显示缩放因子，确保拖动回写时沿用用户偏好的单位
          const displayUnit = curQty.displayUnit || minQty.displayUnit || maxQty.displayUnit || null;
          const unitDef = displayUnit ? U.lookupUnit(displayUnit, fxRates) : null;
          const unitFactor = unitDef ? unitDef.factor : (curQty.isPercent || minQty.isPercent ? 0.01 : 1);
          const unitSuffix = unitDef ? displayUnit : (curQty.isPercent || minQty.isPercent ? '%' : '');

          sliderInfo = {
            varName,
            minVal: minQty.value,
            maxVal: maxQty.value,
            curVal: curQty.value,
            stepVal: stepVal,
            minQty,
            maxQty,
            unitFactor,
            unitSuffix,
            dim: minQty.dim,
          };

          if (varName) {
            if (Object.prototype.hasOwnProperty.call(fxRates, varName.toUpperCase()) && U.sameDim(curQty.dim, U.D.CURRENCY)) {
              fxRates[varName.toUpperCase()] = curQty.value;
            }
            vars.set(varName, curQty);
            sliderMeta.set(varName, sliderInfo);
          }

          lastQty = curQty;
          sectionValues.push(curQty);
          results.push({
            lineIndex: idx,
            kind: 'slider',
            varName,
            qty: curQty,
            formatted: U.formatQuantity(curQty, fxRates),
            slider: sliderInfo,
          });
          continue;
        }

        // 3. 普通表达式或赋值求值
        let q;
        if (isAssign && varName && overrides && overrides.has(varName)) {
          q = overrides.get(varName);
          overriddenVars.add(varName);
        } else {
          const ast = parseExpression(rhs, vars, fxRates);
          if (!ast) {
            results.push({ lineIndex: idx, kind: 'blank', formatted: '' });
            continue;
          }
          q = evalAst(ast, env);
        }

        // 检查是否动态覆盖汇率（例如 USD = 7.15 CNY）
        if (isAssign && varName && Object.prototype.hasOwnProperty.call(fxRates, varName.toUpperCase()) && q.kind === 'qty' && U.sameDim(q.dim, U.D.CURRENCY)) {
          fxRates[varName.toUpperCase()] = q.value;
        }

        if (isAssign && varName && q.kind === 'qty') {
          vars.set(varName, q);
        }

        if (q.kind === 'qty') {
          lastQty = q;
          // 仅把非汇总命令的常规数值加入小节汇总池
          const isAggSelf = /^(sum|avg|mean|总计|小计|合计|平均|均值)$/i.test(rhs);
          if (!isAggSelf) {
            sectionValues.push(q);
          }
        }

        // 判断此行是否支持“无滑块直接左右拖拽微调（Scrubbing）”
        const scrubbable = detectScrubbable(raw, isAssign, rhs, q, fxRates);

        results.push({
          lineIndex: idx,
          kind: q.kind === 'text' ? 'widget' : 'value',
          varName,
          qty: q,
          formatted: U.formatQuantity(q, fxRates),
          scrubbable,
        });
      } catch (err) {
        // 如果这行没有等号、也没有常见算术符/函数括号，很可能是自然语言备忘，安静降级为文本
        if (!/[=：+\-*/^%()[\]]/.test(trimmed)) {
          results.push({ lineIndex: idx, kind: 'prose', formatted: '' });
        } else {
          if (isAssign && varName) {
            vars.delete(varName);
          }
          lastQty = null;
          results.push({
            lineIndex: idx,
            kind: 'error',
            error: err.message || '计算出错',
            formatted: err.message || '计算出错',
          });
        }
      }
    }

    return {
      lines: results,
      vars,
      userFuncs,
      sliderMeta,
      widgets,
      fxRates,
      lastQty,
      sectionValues,
      overriddenVars,
      errorCount: results.filter((r) => r.kind === 'error').length,
      varCount: vars.size,
    };
  }

  /**
   * 无副作用试算入口：基于同一套文档顺序求值核心覆写指定变量并跳过图表渲染
   */
  function simulateDocument(text, overrides, options) {
    return evaluateDocument(text, Object.assign({}, options || {}, {
      overrides,
      skipWidgets: true,
    }));
  }

  /**
   * 为 A/B 锁定对照生成「参数无关」的文档结构指纹：
   * 拖动滑块或微调纯常数赋值行时指纹保持不变；一旦改动公式表达式、滑块区间或增删行，指纹立即变化。
   */
  function buildAbStructureSignature(text, evalRes) {
    const rawLines = String(text || '').split(/\r?\n/);
    if (!evalRes || !Array.isArray(evalRes.lines)) return '';
    const tokens = [];
    for (let i = 0; i < rawLines.length; i++) {
      const r = evalRes.lines[i];
      const raw = rawLines[i] || '';
      const code = raw.replace(/\/\/.*$/, '').trim();
      if (!r) {
        tokens.push(`raw:${code}`);
        continue;
      }
      if (r.kind === 'blank' || r.kind === 'comment' || r.kind === 'prose') {
        tokens.push(r.kind);
        continue;
      }
      if (r.kind === 'heading') {
        tokens.push(`heading:${code}`);
        continue;
      }
      if (r.kind === 'slider') {
        const brIdx = code.indexOf('[');
        const rangePart = brIdx >= 0 ? code.slice(brIdx).replace(/\s+/g, '') : '';
        tokens.push(`slider:${r.varName || ''}:${rangePart}`);
        continue;
      }
      if (r.kind === 'value' && r.scrubbable) {
        tokens.push(`const:${r.varName || ''}:${r.scrubbable.prefix || ''}:${r.scrubbable.suffix || ''}`);
        continue;
      }
      tokens.push(`${r.kind}:${code.replace(/\s+/g, ' ')}`);
    }
    return tokens.join('\n');
  }

  /**
   * 计算当前文档与基准 A 的带量纲逐行差值。
   * 公式或行结构变更时返回 status: 'stale'，避免按行号错配。
   */
  function computeAbDiff(baseText, baseEval, curText, curEval) {
    if (!baseEval || !curEval) {
      return { status: 'none', changedCount: 0, deltas: new Map() };
    }
    const baseSig = buildAbStructureSignature(baseText, baseEval);
    const curSig = buildAbStructureSignature(curText, curEval);
    if (baseSig !== curSig) {
      return { status: 'stale', changedCount: 0, deltas: new Map() };
    }

    const deltas = new Map();
    const len = Math.min(baseEval.lines.length, curEval.lines.length);
    for (let i = 0; i < len; i++) {
      const bLine = baseEval.lines[i];
      const cLine = curEval.lines[i];
      if (!bLine || !cLine) continue;
      const bOk = (bLine.kind === 'value' || bLine.kind === 'slider') && bLine.qty && bLine.qty.kind === 'qty' && Number.isFinite(bLine.qty.value);
      const cOk = (cLine.kind === 'value' || cLine.kind === 'slider') && cLine.qty && cLine.qty.kind === 'qty' && Number.isFinite(cLine.qty.value);
      if (!bOk || !cOk) continue;
      if (!U.sameDim(bLine.qty.dim, cLine.qty.dim)) continue;

      const rawDelta = cLine.qty.value - bLine.qty.value;
      const eps = Math.max(1e-12, Math.abs(bLine.qty.value) * 1e-9);
      if (Math.abs(rawDelta) <= eps) continue;

      const isPctLine = Boolean(cLine.qty.isPercent || bLine.qty.isPercent);
      const absQty = makeQty(Math.abs(rawDelta), cLine.qty.dim, {
        displayUnit: cLine.qty.displayUnit || bLine.qty.displayUnit || null,
        isPercent: isPctLine,
        suffixTag: cLine.qty.suffixTag || bLine.qty.suffixTag || null,
      });
      const sign = rawDelta > 0 ? '+' : '-';
      const deltaStr = `${sign}${U.formatQuantity(absQty, curEval.fxRates)}`;

      let pctText = '';
      if (!isPctLine && Math.abs(bLine.qty.value) > 1e-12) {
        const pct = (rawDelta / Math.abs(bLine.qty.value)) * 100;
        const absPct = Math.abs(pct);
        if (absPct >= 0.05) {
          const decimals = absPct >= 100 ? 0 : 1;
          pctText = `(${sign}${U.formatNumber(absPct, decimals)}%)`;
        }
      }

      deltas.set(i, {
        lineIndex: i,
        direction: rawDelta > 0 ? 'up' : 'down',
        rawDelta,
        deltaStr,
        pctText,
        text: pctText ? `${deltaStr} ${pctText}` : deltaStr,
        baseFormatted: bLine.formatted,
        curFormatted: cLine.formatted,
      });
    }

    return {
      status: 'active',
      changedCount: deltas.size,
      deltas,
    };
  }

  /**
   * 检测某赋值行右侧是否是一个简单常量（例如 "房租 = 2200元" 或 "BPM = 128"），
   * 允许用户直接按住右侧数字左右拖拽微调！
   */
  function detectScrubbable(rawLine, isAssign, rhs, qty, fxRates) {
    if (!isAssign || !qty || qty.kind !== 'qty') return null;
    // 剥离行尾注释
    const codePart = rhs.replace(/\/\/.*$/, '').trim();
    // 匹配纯数字（可选前置货币符、可选后置单位或%）
    const m = /^([¥￥$€£]?)(-?\d+(?:\.\d+)?)([A-Za-z\u4E00-\u9FFFμΩ°%]*)$/.exec(codePart);
    if (!m) return null;
    const prefix = m[1];
    const numVal = parseFloat(m[2]);
    const suffix = m[3];
    if (!Number.isFinite(numVal)) return null;
    return {
      prefix,
      numVal,
      suffix,
      decimals: (m[2].split('.')[1] || '').length,
    };
  }

  /**
   * 拖动滑块后精准回写对应行的文本，保留变量名、区间与行尾注释
   */
  function updateSliderLineText(rawLine, newDisplayNum, unitSuffix) {
    const formattedNum = U.formatNumber(newDisplayNum, 4).replace(/,/g, '');
    const valToken = unitSuffix ? `${formattedNum}${unitSuffix}` : formattedNum;

    // 分离左侧赋值符与右侧滑块区间
    const eqMatch = /^(\s*[A-Za-z_\u4E00-\u9FFF][A-Za-z0-9_\u4E00-\u9FFF\s]*?\s*(?::=|=|：)\s*)(.*)$/.exec(rawLine);
    if (eqMatch) {
      const lhs = eqMatch[1];
      const rhs = eqMatch[2];
      const brIdx = rhs.indexOf('[');
      if (brIdx !== -1) {
        return `${lhs}${valToken} ${rhs.slice(brIdx)}`;
      }
    }
    const brIdx = rawLine.indexOf('[');
    if (brIdx !== -1) {
      return `${valToken} ${rawLine.slice(brIdx)}`;
    }
    return rawLine;
  }

  /**
   * 拖拽微调普通赋值常数行后精准回写文本
   */
  function updateScrubLineText(rawLine, scrubInfo, newNum) {
    const dec = Math.max(scrubInfo.decimals, Math.abs(newNum) < 10 ? 2 : 0);
    const numStr = String(Number(newNum.toFixed(dec)));
    const eqMatch = /^(\s*[A-Za-z_\u4E00-\u9FFF][A-Za-z0-9_\u4E00-\u9FFF\s]*?\s*(?::=|=|：)\s*)(.*?)(\s*\/\/.*)?$/.exec(rawLine);
    if (!eqMatch) return rawLine;
    return `${eqMatch[1]}${scrubInfo.prefix}${numStr}${scrubInfo.suffix}${eqMatch[3] || ''}`;
  }

  /**
   * 将当前文档导出为干净对齐的 Markdown 演算报告
   */
  function exportToMarkdown(title, text, evalRes) {
    const lines = String(text || '').split(/\r?\n/);
    const out = [`# ${title}`, ''];
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const r = evalRes.lines[i];
      if (!raw.trim()) {
        out.push('');
      } else if (raw.trim().startsWith('#')) {
        out.push(raw.trim());
      } else if (r && (r.kind === 'value' || r.kind === 'slider')) {
        out.push(`- \`${raw.trim()}\`  →  **${r.formatted}**`);
      } else if (r && r.kind === 'funcdef') {
        out.push(`- 定义函数：\`${raw.trim()}\``);
      } else {
        out.push(raw);
      }
    }
    return out.join('\n');
  }

  return {
    tokenize,
    parseExpression,
    evaluateDocument,
    simulateDocument,
    buildAbStructureSignature,
    computeAbDiff,
    updateSliderLineText,
    updateScrubLineText,
    exportToMarkdown,
    parseNoteToFreq,
    freqToNoteInfo,
  };
});
