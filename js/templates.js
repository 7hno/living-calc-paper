/**
 * 活体演算纸：内置实用示范笔记本与快捷插入片段
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LivingPadTemplates = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_PAGES = [
    {
      id: 'page-budget',
      title: '月度开销与省钱推演',
      content: `# 月度生活费与存钱推演
// 拖动右侧滑块或直接按住数字左右拖动，整篇数字与右侧图表实时联动

月收入 = 6500元 [3000元..15000元, 100元]

## 每月固定与弹性开销
房租 = 1800元 [1000元..3500元, 50元]
伙食 = 35元 * 30
通勤与话费 = 180元 + 59元
咖啡与零食 = 280元 [0元..800元, 20元]
月总支出 = 总计

## 结余与 3 年复利推演
月结余 = 月收入 - 月总支出
储蓄率 = 月结余 / 月收入 to 百分比
年化收益 = 3.5% [1%..10%, 0.5%]
三年本息 = fv(年化收益 / 12, 36, 月结余, 5000元)

## 活体视图
bar(房租, 伙食, 通勤与话费, 咖啡与零食, 月结余)
sweep(三年本息, 月收入)
`,
    },
    {
      id: 'page-circuit',
      title: 'RC 滤波与电路速算',
      content: `# 一阶 RC 低通与 RLC 谐振速算
// 支持 Ω/kΩ/μF/nF/mH 自动量纲推演，以及电阻并联运算符 ||

## 一阶 RC 滤波参数
R = 10kΩ [1kΩ..100kΩ, 1kΩ]
C = 10nF [1nF..100nF, 1nF]
时间常数 = R * C
截止频率 = 1 / (2 * pi * R * C)

## 串联分压与并联等效
供电电压 = 5V
R上 = 10kΩ
R下 = 20kΩ || 20kΩ
分压输出 = 供电电压 * R下 / (R上 + R下)
支路电流 = 供电电压 / (R上 + R下)
电阻功耗 = 供电电压 * 支路电流

## 充电宝容量合规校验（民航限 100Wh）
电芯容量 = 20000mAh
标称电压 = 3.7V
总能量 = 电芯容量 * 标称电压 to Wh

## 参数敏感度曲线
sweep(截止频率, R)
`,
    },
    {
      id: 'page-music',
      title: 'BPM 节拍延时与音高',
      content: `# 编曲混音：BPM 节拍延时与音高速算
// 拖动 BPM 滑块，右侧完整节拍表（直拍 / 附点 / 三连音）与 LFO 速率实时同步

BPM = 128 [60..200, 1]

## 常用混响 Pre-Delay 与侧链释放参考
四分音符 = beat(BPM, 4)
八分音符 = beat(BPM, 8)
十六分音符 = beat(BPM, 16)
附点八分 = 八分音符 * 1.5
三连音八分 = 八分音符 * 2 / 3

## 音高与频率互查
标准A4 = freq("A4")
中央C4 = freq("C4")
低音E2 = freq("E2")
查音名 = note(523.25)

## 完整延时速查表
bpm_table(BPM)
`,
    },
    {
      id: 'page-dev-daily',
      title: '进制、时间与下载耗时',
      content: `# 日常工具：进制、时间、网速与汇率
// 支持 0x / 0b / 复合中文时间 / 数据速率 / 外币参考换算

## 嵌入式位掩码与进制转换
寄存器原值 = 0x3A
置位掩码 = 0b0000_0101
结果十六进制 = (寄存器原值 | 置位掩码) to hex
结果二进制 = (寄存器原值 | 置位掩码) to bin
十进制对照 = 0xFF to dec

## 时间账本
上午专注 = 2小时35分
下午复盘 = 1小时48分 + 25分
今日有效总时长 = 上午专注 + 下午复盘
折合分钟 = 今日有效总时长 to min

## 宽带下载测算
安装包大小 = 24GB [1GB..100GB, 1GB]
宽带速率 = 300Mbps [50Mbps..1000Mbps, 50Mbps]
理论峰值速度 = 宽带速率 to MB/s
预计下载耗时 = 安装包大小 / 宽带速率
sweep(预计下载耗时, 宽带速率)

## 海淘参考汇率（支持文档内直接改汇率）
日区插件 = 4800 JPY to CNY
美区订阅 = 20 USD to CNY
`,
    },
    {
      id: 'page-calculus',
      title: '函数曲线与数值微积分',
      content: `# 函数探索：导数、积分与求根
// 拖动阻尼系数或角频率滑块，右侧函数曲线实时形变

频率w = 2.5 [0.5..8, 0.1]
阻尼a = 0.25 [0..1.2, 0.05]

## 定义函数（后续可直接调用与求微积分）
f(x) = sin(频率w * x) * exp(-阻尼a * x)
g(x) = exp(-阻尼a * x)

## 单点求值、导数与定积分
起点值 = f(0.5)
斜率导数 = diff(f(x), 0.5)
区间积分 = integrate(f(x), 0, 6)
首个正零点 = solve(f(x), 0.2, 3.5)

## 双曲线同图叠加
plot(f(x), g(x), 0..10)
`,
    },
  ];

  const SNIPPETS = [
    {
      id: 'slider',
      label: '+ 交互滑块',
      text: '\n参数A = 50 [0..100, 1]\n',
    },
    {
      id: 'plot',
      label: '+ 函数曲线',
      text: '\nplot(sin(2 * x) * exp(-0.15 * x), 0..12)\n',
    },
    {
      id: 'sweep',
      label: '+ 敏感度曲线',
      text: '\nsweep(目标变量, 参数A)\n',
    },
    {
      id: 'bar',
      label: '+ 占比条形图',
      text: '\nbar(项目1, 项目2, 项目3)\n',
    },
    {
      id: 'bpm',
      label: '+ BPM 延时表',
      text: '\nBPM = 120 [60..200, 1]\nbpm_table(BPM)\n',
    },
  ];

  return {
    DEFAULT_PAGES,
    SNIPPETS,
  };
});
