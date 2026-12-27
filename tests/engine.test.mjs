import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const U = require('../js/units.js');
const E = require('../js/engine.js');
const T = require('../js/templates.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error('       ', err.message);
    process.exitCode = 1;
  }
}

console.log('=== 活体演算纸核心引擎测试 ===');

test('1. 物理量纲：一阶 RC 滤波时间常数、截止频率与电阻并联', () => {
  const doc = `
    R = 10kΩ
    C = 10nF
    tau = R * C
    fc = 1 / (2 * pi * R * C)
    Rpar = 20kΩ || 20kΩ
    I = 5V / 10kΩ
    P = 5V * I
  `;
  const res = E.evaluateDocument(doc);
  assert.equal(res.errorCount, 0);
  assert.ok(Math.abs(res.vars.get('tau').value - 1e-4) < 1e-9);
  assert.ok(Math.abs(res.vars.get('fc').value - 1591.5494) < 0.05);
  assert.ok(Math.abs(res.vars.get('Rpar').value - 10000) < 1e-6);
  assert.ok(Math.abs(res.vars.get('I').value - 5e-4) < 1e-9);
  assert.ok(Math.abs(res.vars.get('P').value - 2.5e-3) < 1e-9);
  assert.ok(res.lines.find((l) => l.varName === 'fc').formatted.includes('kHz'));
});

test('2. 电池能量换算与充电宝 Wh 校验', () => {
  const doc = `
    cap = 20000mAh
    v = 3.7V
    energy = cap * v to Wh
  `;
  const res = E.evaluateDocument(doc);
  assert.equal(res.errorCount, 0);
  const line = res.lines.find((l) => l.varName === 'energy');
  assert.equal(line.formatted, '74 Wh');
});

test('3. 商业百分数、小节自动总计与复利/月供函数', () => {
  const doc = `
    # 预算
    基础价 = 1000元
    加税 = 基础价 + 15%
    折后 = 1000元 - 20%
    抽成 = 15% of 800元

    # 本月支出
    房租 = 1800元
    饭钱 = 900元
    合计项 = 总计
    均项 = 平均
    月供 = pmt(0.042 / 12, 120, 100000元)
  `;
  const res = E.evaluateDocument(doc);
  assert.equal(res.errorCount, 0);
  assert.equal(res.vars.get('加税').value, 1150);
  assert.equal(res.vars.get('折后').value, 800);
  assert.equal(res.vars.get('抽成').value, 120);
  assert.equal(res.vars.get('合计项').value, 2700);
  assert.equal(res.vars.get('均项').value, 1350);
  assert.ok(Math.abs(res.vars.get('月供').value - 1021.98) < 0.2);
});

test('4. 复合中文时间、网络带宽耗时与进制转换', () => {
  const doc = `
    t = 2小时35分 + 48分
    t_min = t to min
    dl = 12GB / 100Mbps
    spd = 100Mbps to MB/s
    h = (0x3A | 0b0000_0101) to hex
    b = 0x0F to bin
  `;
  const res = E.evaluateDocument(doc);
  assert.equal(res.errorCount, 0);
  assert.equal(res.vars.get('t').value, (2 * 60 + 35 + 48) * 60);
  assert.equal(res.lines.find((l) => l.varName === 't').formatted, '3小时23分');
  assert.equal(res.lines.find((l) => l.varName === 't_min').formatted, '203 分钟');
  // 12 GiB = 12 * 1024^3 * 8 bits / 1e8 bps ≈ 1030.79 s
  assert.ok(Math.abs(res.vars.get('dl').value - 1030.79215) < 0.1);
  assert.ok(Math.abs(res.vars.get('spd').value / (1024 ** 2) - 11.9209) < 0.01);
  assert.equal(res.lines.find((l) => l.varName === 'h').formatted, '0x3F');
  assert.equal(res.lines.find((l) => l.varName === 'b').formatted, '0b0000_1111');
});

test('5. 滑块语法解析、源码精准回写与拖拽微调回写', () => {
  const doc = `
    R = 10kΩ [1kΩ..100kΩ, 1kΩ] // 滤波电阻
    增益 = [0%..50%]
  `;
  const res = E.evaluateDocument(doc);
  assert.equal(res.errorCount, 0);
  const rLine = res.lines.find((l) => l.varName === 'R');
  assert.equal(rLine.kind, 'slider');
  assert.equal(rLine.slider.unitSuffix, 'kΩ');
  assert.equal(rLine.slider.minVal, 1000);
  assert.equal(rLine.slider.maxVal, 100000);

  const updated = E.updateSliderLineText('R = 10kΩ [1kΩ..100kΩ, 1kΩ] // 滤波电阻', 25, 'kΩ');
  assert.equal(updated, 'R = 25kΩ [1kΩ..100kΩ, 1kΩ] // 滤波电阻');

  const gLine = res.lines.find((l) => l.varName === '增益');
  assert.equal(gLine.kind, 'slider');
  assert.ok(Math.abs(gLine.qty.value - 0.25) < 1e-9);

  const scrubbed = E.updateScrubLineText('房租 = 1800元 // 每月', { prefix: '', numVal: 1800, suffix: '元', decimals: 0 }, 2150);
  assert.equal(scrubbed, '房租 = 2150元 // 每月');
});

test('6. 自定义函数、数值微积分(diff/integrate/solve)与活体图表生成', () => {
  const doc = `
    k = 2 [1..5]
    f(x) = x^3 - k * x
    d = diff(f(x), 2)
    area = integrate(sin(x), 0, pi)
    root = solve(x^2 - 2, 0, 2)
    plot(f(x), -2..2)
    y = k^2 + 1
    sweep(y, k)
  `;
  const res = E.evaluateDocument(doc);
  assert.equal(res.errorCount, 0);
  // f'(2) = 3*4 - 2 = 10
  assert.ok(Math.abs(res.vars.get('d').value - 10) < 1e-4);
  // ∫0..π sin(x)dx = 2
  assert.ok(Math.abs(res.vars.get('area').value - 2) < 1e-6);
  // sqrt(2)
  assert.ok(Math.abs(res.vars.get('root').value - Math.SQRT2) < 1e-6);
  assert.equal(res.widgets.length, 2);
  assert.equal(res.widgets[0].type, 'plot');
  assert.equal(res.widgets[1].type, 'sweep');
  assert.equal(res.widgets[1].currentPoint.x, 2);
  assert.equal(res.widgets[1].currentPoint.y, 5);
});

test('7. 音乐节拍与音高函数 + 汇率动态覆盖', () => {
  const doc = `
    q = beat(120, 4)
    a4 = freq("A4")
    nm = note(440)
    bpm_table(128)
    USD = 7.0 CNY
    cost = 10 USD to CNY
  `;
  const res = E.evaluateDocument(doc);
  assert.equal(res.errorCount, 0);
  assert.equal(res.lines.find((l) => l.varName === 'q').formatted, '500 ms');
  assert.equal(res.lines.find((l) => l.varName === 'a4').formatted, '440 Hz');
  assert.equal(res.lines.find((l) => l.varName === 'nm').formatted, 'A4');
  assert.equal(res.vars.get('cost').value, 70);
  assert.equal(res.widgets[0].type, 'bpm_table');
  assert.equal(res.widgets[0].rows.length, 6);
});

test('8. 全部 5 篇内置示范模板零报错且正确生成预期活体组件', () => {
  for (const page of T.DEFAULT_PAGES) {
    const res = E.evaluateDocument(page.content);
    assert.equal(res.errorCount, 0, `模板 "${page.title}" 存在计算报错`);
    assert.ok(res.widgets.length >= 1, `模板 "${page.title}" 应至少包含 1 个活体图表`);
  }
  // 专门回归：RC 滤波模板含双滑块 R/C，sweep(截止频率, R) 必须严格保留频率量纲 D.FREQ
  const rcRes = E.evaluateDocument(T.DEFAULT_PAGES[1].content);
  const rcSweep = rcRes.widgets.find((w) => w.type === 'sweep');
  assert.ok(rcSweep, 'RC 滤波模板应生成 sweep 图表');
  assert.ok(U.sameDim(rcSweep.yDim, U.D.FREQ), 'sweep(截止频率, R) 必须保持频率量纲 Hz');
  assert.ok(Math.abs(rcSweep.currentPoint.y - 1591.5494) < 0.05);
});

test('9. 错误边界与纯自然语言笔记行静默跳过', () => {
  const doc = `
    今天记一笔日常想法，不应该报错
    a = 10V + 5A
    b = 10 / 0
  `;
  const res = E.evaluateDocument(doc);
  const proseLine = res.lines[1];
  assert.equal(proseLine.kind, 'prose');
  assert.equal(res.errorCount, 2);
  assert.ok(res.lines[2].error.includes('量纲不兼容'));
  assert.ok(res.lines[3].error.includes('除数不能为零'));
});

test('10. 统一试算回归：sweep 与整篇重算逐点对齐（小节总计 / prev / 除零断点）', () => {
  // 10a. 月度开销模板：sweep(月结余, 咖啡与零食) 必须随咖啡预算同步变化，与直接改原文完全一致
  const budgetSweepDoc = T.DEFAULT_PAGES[0].content.replace('sweep(三年本息, 月收入)', 'sweep(月结余, 咖啡与零食)');
  const budgetRes = E.evaluateDocument(budgetSweepDoc);
  assert.equal(budgetRes.errorCount, 0);
  const sweepW = budgetRes.widgets.find((w) => w.type === 'sweep');
  assert.ok(sweepW, '应生成 sweep 图表');

  for (const coffeeVal of [0, 400, 800]) {
    const manualDoc = budgetSweepDoc.replace('咖啡与零食 = 280元 [0元..800元, 20元]', `咖啡与零食 = ${coffeeVal}元 [0元..800元, 20元]`);
    const manualRes = E.evaluateDocument(manualDoc);
    const expectedBalance = manualRes.vars.get('月结余').value;
    const pt = sweepW.pts.find((p) => Math.abs(p.x - coffeeVal) < 1e-6);
    assert.ok(pt && pt.y !== null, `采样点 咖啡=${coffeeVal} 应存在`);
    assert.ok(Math.abs(pt.y - expectedBalance) < 1e-6, `咖啡=${coffeeVal} 期望 ${expectedBalance}，实际 ${pt.y}`);
  }

  // 10b. 除零断点：甲 = 0 时 sweep 必须断开为 null，绝不能残留旧值 1
  const divDoc = `
    甲 = 1 [-1..1, 1]
    乙 = 1 / 甲
    sweep(乙, 甲)
  `;
  const divRes = E.evaluateDocument(divDoc);
  assert.equal(divRes.errorCount, 0);
  const divW = divRes.widgets.find((w) => w.type === 'sweep');
  const zeroPt = divW.pts.find((p) => Math.abs(p.x) < 1e-9);
  assert.ok(zeroPt, '应在 x=0 处采样');
  assert.equal(zeroPt.y, null, '甲=0 处除零必须断开为 null');

  // 10c. prev 链式引用：sweep 与整篇重算逐点一致
  const prevDoc = `
    基础 = 10 [0..20, 1]
    prev * 2
    结果 = prev + 5
    sweep(结果, 基础)
  `;
  const prevRes = E.evaluateDocument(prevDoc);
  assert.equal(prevRes.errorCount, 0);
  const prevW = prevRes.widgets.find((w) => w.type === 'sweep');
  const p0 = prevW.pts.find((p) => Math.abs(p.x - 0) < 1e-6);
  const p20 = prevW.pts.find((p) => Math.abs(p.x - 20) < 1e-6);
  assert.ok(Math.abs(p0.y - 5) < 1e-6);
  assert.ok(Math.abs(p20.y - 45) < 1e-6);
});

test('11. 数值边界回归：solve 拒绝奇点误判、相切诚实提示，plot 在渐近线处断开', () => {
  const poleRes = E.evaluateDocument('r = solve(1 / (x - 0.123), 0, 1)');
  assert.equal(poleRes.errorCount, 1);
  assert.equal(poleRes.lines[0].kind, 'error');
  assert.ok(poleRes.lines[0].error.includes('断点或奇点'));

  // 含奇点又含真根的区间：应跳过奇点找到真根（1/(x-0.2) - 2 = 0 => x = 0.7）
  const mixedRes = E.evaluateDocument('r = solve(1 / (x - 0.2) - 2, 0, 1)');
  assert.equal(mixedRes.errorCount, 0);
  assert.ok(Math.abs(mixedRes.vars.get('r').value - 0.7) < 1e-6);

  // 相切零点：保持诚实提示（未发现变号实根）
  const tangentRes = E.evaluateDocument('r = solve((x - 0.123)^2, 0, 1)');
  assert.equal(tangentRes.errorCount, 1);
  assert.ok(tangentRes.lines[0].error.includes('未发现变号实根'));

  // plot(1/(x-0.123), 0..1) 必须在 x=0.123 左右插入 null 断点，避免假穿越连线
  const plotRes = E.evaluateDocument('plot(1 / (x - 0.123), 0..1)');
  assert.equal(plotRes.errorCount, 0);
  const pts = plotRes.widgets[0].series[0].pts;
  const breakIdx = pts.findIndex((p) => p.y === null && p.x > 0.11 && p.x < 0.14);
  assert.ok(breakIdx > 0, '垂直渐近线处应插入 null 断点');
});

test('12. A/B 锁定对照核心：参数改动产出精确带量纲差值，公式或行结构变化触发重锁提示', () => {
  const baseText = T.DEFAULT_PAGES[0].content;
  const baseEval = E.evaluateDocument(baseText);

  // 仅调大咖啡预算 280 -> 480：结构指纹一致，准确输出变化项差值
  const modText = baseText.replace('咖啡与零食 = 280元 [0元..800元, 20元]', '咖啡与零食 = 480元 [0元..800元, 20元]');
  const modEval = E.evaluateDocument(modText);
  const diff = E.computeAbDiff(baseText, baseEval, modText, modEval);
  assert.equal(diff.status, 'active');
  assert.ok(diff.changedCount >= 4, '咖啡/月总支出/月结余/储蓄率/三年本息均应检测到变化');

  const rentLineIdx = baseEval.lines.findIndex((l) => l.varName === '房租');
  assert.equal(diff.deltas.has(rentLineIdx), false, '未变化行不应输出差值');

  const balanceLineIdx = baseEval.lines.findIndex((l) => l.varName === '月结余');
  const balanceDelta = diff.deltas.get(balanceLineIdx);
  assert.ok(balanceDelta, '月结余应有差值');
  assert.equal(balanceDelta.direction, 'down');
  assert.ok(Math.abs(balanceDelta.rawDelta - (-200)) < 1e-6);
  assert.equal(balanceDelta.deltaStr, '-¥ 200');
  assert.equal(balanceDelta.pctText, '(-6.4%)');

  // RC 电路模板：调整 R 10kΩ -> 20kΩ，截止频率应正确输出跨量级差值与 -50%
  const rcBase = T.DEFAULT_PAGES[1].content;
  const rcMod = rcBase.replace('R = 10kΩ [1kΩ..100kΩ, 1kΩ]', 'R = 20kΩ [1kΩ..100kΩ, 1kΩ]');
  const rcBaseEval = E.evaluateDocument(rcBase);
  const rcDiff = E.computeAbDiff(rcBase, rcBaseEval, rcMod, E.evaluateDocument(rcMod));
  assert.equal(rcDiff.status, 'active');
  const fcIdx = rcBaseEval.lines.findIndex((l) => l.varName === '截止频率');
  const fcDelta = rcDiff.deltas.get(fcIdx);
  assert.ok(fcDelta && fcDelta.deltaStr.includes('Hz') && fcDelta.pctText === '(-50%)');

  // 改动公式表达式 -> 必须判定为 stale，绝不按行号错配
  const formulaChanged = baseText.replace('月结余 = 月收入 - 月总支出', '月结余 = 月收入 - 月总支出 * 0.9');
  const fcEval = E.evaluateDocument(formulaChanged);
  const staleDiff = E.computeAbDiff(baseText, baseEval, formulaChanged, fcEval);
  assert.equal(staleDiff.status, 'stale');

  // 插入新行 -> 必须判定为 stale
  const lineInserted = '\n' + baseText;
  const liEval = E.evaluateDocument(lineInserted);
  const staleInsert = E.computeAbDiff(baseText, baseEval, lineInserted, liEval);
  assert.equal(staleInsert.status, 'stale');
});

console.log(`=== 完成：${passed}/12 项测试通过 ===`);
