/**
 * 活体演算纸：物理量纲与工程单位核心库
 * 维度向量顺序: [L(米), M(千克), T(秒), I(安培), D(字节), C(人民币元), A(弧度)]
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LivingPadUnits = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DIM_LEN = 7;
  const ZERO_DIM = [0, 0, 0, 0, 0, 0, 0];

  function cloneDim(d) {
    return [d[0], d[1], d[2], d[3], d[4], d[5], d[6]];
  }

  function isZeroDim(d) {
    for (let i = 0; i < DIM_LEN; i++) {
      if (Math.abs(d[i]) > 1e-9) return false;
    }
    return true;
  }

  function sameDim(a, b) {
    for (let i = 0; i < DIM_LEN; i++) {
      if (Math.abs(a[i] - b[i]) > 1e-9) return false;
    }
    return true;
  }

  function addDim(a, b) {
    const out = new Array(DIM_LEN);
    for (let i = 0; i < DIM_LEN; i++) out[i] = a[i] + b[i];
    return out;
  }

  function subDim(a, b) {
    const out = new Array(DIM_LEN);
    for (let i = 0; i < DIM_LEN; i++) out[i] = a[i] - b[i];
    return out;
  }

  function scaleDim(a, k) {
    const out = new Array(DIM_LEN);
    for (let i = 0; i < DIM_LEN; i++) out[i] = a[i] * k;
    return out;
  }

  function dimKey(d) {
    return d.map((v) => {
      const r = Math.round(v * 1000) / 1000;
      return Object.is(r, -0) ? '0' : String(r);
    }).join(',');
  }

  // 基础量纲常量
  const D = {
    NONE:      [0, 0, 0, 0, 0, 0, 0],
    LENGTH:    [1, 0, 0, 0, 0, 0, 0],
    AREA:      [2, 0, 0, 0, 0, 0, 0],
    VOLUME:    [3, 0, 0, 0, 0, 0, 0],
    MASS:      [0, 1, 0, 0, 0, 0, 0],
    TIME:      [0, 0, 1, 0, 0, 0, 0],
    FREQ:      [0, 0, -1, 0, 0, 0, 0],
    SPEED:     [1, 0, -1, 0, 0, 0, 0],
    CURRENT:   [0, 0, 0, 1, 0, 0, 0],
    CHARGE:    [0, 0, 1, 1, 0, 0, 0],
    VOLTAGE:   [2, 1, -3, -1, 0, 0, 0],
    RESIST:    [2, 1, -3, -2, 0, 0, 0],
    CAPACIT:   [-2, -1, 4, 2, 0, 0, 0],
    INDUCT:    [2, 1, -2, -2, 0, 0, 0],
    POWER:     [2, 1, -3, 0, 0, 0, 0],
    ENERGY:    [2, 1, -2, 0, 0, 0, 0],
    DATA:      [0, 0, 0, 0, 1, 0, 0],
    DATARATE:  [0, 0, -1, 0, 1, 0, 0],
    CURRENCY:  [0, 0, 0, 0, 0, 1, 0],
    ANGLE:     [0, 0, 0, 0, 0, 0, 1],
  };

  // 默认汇率（以人民币元 CNY 为基准，可在文档内通过如 "USD = 7.2 CNY" 动态覆盖）
  const DEFAULT_FX = {
    CNY: 1,
    USD: 7.25,
    EUR: 7.85,
    JPY: 0.048,
    GBP: 9.15,
    HKD: 0.93,
    KRW: 0.0052,
    TWD: 0.225,
  };

  /**
   * 单位定义表：
   * factor: 1 该单位等于多少 SI/标准基准单位
   * dim: 7维量纲向量
   * symbol: 规范输出符号
   * group: 分类（用于格式化与智能自动缩进）
   * currency: 若为货币则填币种代码，便于动态汇率覆盖
   */
  const UNIT_DEFS = [
    // 电阻
    { aliases: ['mΩ', 'mohm', '毫欧'], factor: 1e-3, dim: D.RESIST, symbol: 'mΩ', group: 'resist' },
    { aliases: ['Ω', 'ohm', '欧', '欧姆'], factor: 1, dim: D.RESIST, symbol: 'Ω', group: 'resist' },
    { aliases: ['kΩ', 'KΩ', 'kohm', 'Kohm', '千欧'], factor: 1e3, dim: D.RESIST, symbol: 'kΩ', group: 'resist' },
    { aliases: ['MΩ', 'Mohm', '兆欧'], factor: 1e6, dim: D.RESIST, symbol: 'MΩ', group: 'resist' },

    // 电容
    { aliases: ['pF', 'pf', '皮法'], factor: 1e-12, dim: D.CAPACIT, symbol: 'pF', group: 'capacit' },
    { aliases: ['nF', 'nf', '纳法'], factor: 1e-9, dim: D.CAPACIT, symbol: 'nF', group: 'capacit' },
    { aliases: ['uF', 'μF', 'uf', '微法'], factor: 1e-6, dim: D.CAPACIT, symbol: 'μF', group: 'capacit' },
    { aliases: ['mF', 'mf', '毫法'], factor: 1e-3, dim: D.CAPACIT, symbol: 'mF', group: 'capacit' },
    { aliases: ['F', '法拉'], factor: 1, dim: D.CAPACIT, symbol: 'F', group: 'capacit' },

    // 电感
    { aliases: ['nH', '纳亨'], factor: 1e-9, dim: D.INDUCT, symbol: 'nH', group: 'induct' },
    { aliases: ['uH', 'μH', '微亨'], factor: 1e-6, dim: D.INDUCT, symbol: 'μH', group: 'induct' },
    { aliases: ['mH', '毫亨'], factor: 1e-3, dim: D.INDUCT, symbol: 'mH', group: 'induct' },
    { aliases: ['H', '亨', '亨利'], factor: 1, dim: D.INDUCT, symbol: 'H', group: 'induct' },

    // 频率
    { aliases: ['Hz', 'hz', '赫兹'], factor: 1, dim: D.FREQ, symbol: 'Hz', group: 'freq' },
    { aliases: ['kHz', 'khz', 'KHz', '千赫'], factor: 1e3, dim: D.FREQ, symbol: 'kHz', group: 'freq' },
    { aliases: ['MHz', 'mhz', '兆赫'], factor: 1e6, dim: D.FREQ, symbol: 'MHz', group: 'freq' },
    { aliases: ['GHz', 'ghz', '吉赫'], factor: 1e9, dim: D.FREQ, symbol: 'GHz', group: 'freq' },

    // 电压
    { aliases: ['uV', 'μV', '微伏'], factor: 1e-6, dim: D.VOLTAGE, symbol: 'μV', group: 'voltage' },
    { aliases: ['mV', 'mv', '毫伏'], factor: 1e-3, dim: D.VOLTAGE, symbol: 'mV', group: 'voltage' },
    { aliases: ['V', 'v', '伏', '伏特'], factor: 1, dim: D.VOLTAGE, symbol: 'V', group: 'voltage' },
    { aliases: ['kV', 'kv', '千伏'], factor: 1e3, dim: D.VOLTAGE, symbol: 'kV', group: 'voltage' },

    // 电流
    { aliases: ['uA', 'μA', '微安'], factor: 1e-6, dim: D.CURRENT, symbol: 'μA', group: 'current' },
    { aliases: ['mA', 'ma', '毫安'], factor: 1e-3, dim: D.CURRENT, symbol: 'mA', group: 'current' },
    { aliases: ['A', '安', '安培'], factor: 1, dim: D.CURRENT, symbol: 'A', group: 'current' },

    // 电荷 / 电池容量
    { aliases: ['mAh', 'mah', '毫安时'], factor: 3.6, dim: D.CHARGE, symbol: 'mAh', group: 'charge' },
    { aliases: ['Ah', 'ah', '安时'], factor: 3600, dim: D.CHARGE, symbol: 'Ah', group: 'charge' },
    { aliases: ['C', '库仑'], factor: 1, dim: D.CHARGE, symbol: 'C', group: 'charge' },

    // 功率
    { aliases: ['uW', 'μW', '微瓦'], factor: 1e-6, dim: D.POWER, symbol: 'μW', group: 'power' },
    { aliases: ['mW', 'mw', '毫瓦'], factor: 1e-3, dim: D.POWER, symbol: 'mW', group: 'power' },
    { aliases: ['W', '瓦', '瓦特'], factor: 1, dim: D.POWER, symbol: 'W', group: 'power' },
    { aliases: ['kW', 'kw', '千瓦'], factor: 1e3, dim: D.POWER, symbol: 'kW', group: 'power' },
    { aliases: ['MW', '兆瓦'], factor: 1e6, dim: D.POWER, symbol: 'MW', group: 'power' },

    // 能量 / 电费
    { aliases: ['J', '焦', '焦耳'], factor: 1, dim: D.ENERGY, symbol: 'J', group: 'energy' },
    { aliases: ['kJ', '千焦'], factor: 1e3, dim: D.ENERGY, symbol: 'kJ', group: 'energy' },
    { aliases: ['Wh', 'wh', '瓦时'], factor: 3600, dim: D.ENERGY, symbol: 'Wh', group: 'energy' },
    { aliases: ['kWh', 'kwh', '度', '千瓦时'], factor: 3.6e6, dim: D.ENERGY, symbol: 'kWh', group: 'energy' },
    { aliases: ['kcal', '大卡', '千卡'], factor: 4184, dim: D.ENERGY, symbol: 'kcal', group: 'energy' },

    // 时间
    { aliases: ['ns', '纳秒'], factor: 1e-9, dim: D.TIME, symbol: 'ns', group: 'time' },
    { aliases: ['us', 'μs', '微秒'], factor: 1e-6, dim: D.TIME, symbol: 'μs', group: 'time' },
    { aliases: ['ms', '毫秒'], factor: 1e-3, dim: D.TIME, symbol: 'ms', group: 'time' },
    { aliases: ['s', 'sec', '秒'], factor: 1, dim: D.TIME, symbol: 's', group: 'time' },
    { aliases: ['min', 'mins', '分', '分钟'], factor: 60, dim: D.TIME, symbol: '分钟', group: 'time' },
    { aliases: ['h', 'hr', 'hrs', '小时', '时'], factor: 3600, dim: D.TIME, symbol: '小时', group: 'time' },
    { aliases: ['day', 'days', '天', '日'], factor: 86400, dim: D.TIME, symbol: '天', group: 'time' },
    { aliases: ['week', 'weeks', '周'], factor: 604800, dim: D.TIME, symbol: '周', group: 'time' },

    // 数据存储（二进制 1024 进制）
    { aliases: ['bit', 'bits'], factor: 1 / 8, dim: D.DATA, symbol: 'bit', group: 'data' },
    { aliases: ['B', 'byte', 'bytes', '字节'], factor: 1, dim: D.DATA, symbol: 'B', group: 'data' },
    { aliases: ['KB', 'KiB'], factor: 1024, dim: D.DATA, symbol: 'KB', group: 'data' },
    { aliases: ['MB', 'MiB'], factor: 1024 ** 2, dim: D.DATA, symbol: 'MB', group: 'data' },
    { aliases: ['GB', 'GiB'], factor: 1024 ** 3, dim: D.DATA, symbol: 'GB', group: 'data' },
    { aliases: ['TB', 'TiB'], factor: 1024 ** 4, dim: D.DATA, symbol: 'TB', group: 'data' },

    // 网络与磁盘速率（注意复合单位必须在词法器里先匹配）
    { aliases: ['bps'], factor: 1 / 8, dim: D.DATARATE, symbol: 'bps', group: 'datarate' },
    { aliases: ['Kbps', 'kbps'], factor: 1e3 / 8, dim: D.DATARATE, symbol: 'Kbps', group: 'datarate' },
    { aliases: ['Mbps', 'mbps'], factor: 1e6 / 8, dim: D.DATARATE, symbol: 'Mbps', group: 'datarate' },
    { aliases: ['Gbps', 'gbps'], factor: 1e9 / 8, dim: D.DATARATE, symbol: 'Gbps', group: 'datarate' },
    { aliases: ['B/s'], factor: 1, dim: D.DATARATE, symbol: 'B/s', group: 'datarate' },
    { aliases: ['KB/s'], factor: 1024, dim: D.DATARATE, symbol: 'KB/s', group: 'datarate' },
    { aliases: ['MB/s'], factor: 1024 ** 2, dim: D.DATARATE, symbol: 'MB/s', group: 'datarate' },
    { aliases: ['GB/s'], factor: 1024 ** 3, dim: D.DATARATE, symbol: 'GB/s', group: 'datarate' },

    // 长度
    { aliases: ['mm', '毫米'], factor: 1e-3, dim: D.LENGTH, symbol: 'mm', group: 'length' },
    { aliases: ['cm', '厘米'], factor: 1e-2, dim: D.LENGTH, symbol: 'cm', group: 'length' },
    { aliases: ['m', '米'], factor: 1, dim: D.LENGTH, symbol: 'm', group: 'length' },
    { aliases: ['km', '千米', '公里'], factor: 1e3, dim: D.LENGTH, symbol: 'km', group: 'length' },
    { aliases: ['in', 'inch', '英寸'], factor: 0.0254, dim: D.LENGTH, symbol: 'in', group: 'length' },
    { aliases: ['ft', '英尺'], factor: 0.3048, dim: D.LENGTH, symbol: 'ft', group: 'length' },
    { aliases: ['mile', '英里'], factor: 1609.344, dim: D.LENGTH, symbol: 'mile', group: 'length' },

    // 速度
    { aliases: ['m/s'], factor: 1, dim: D.SPEED, symbol: 'm/s', group: 'speed' },
    { aliases: ['km/h', 'kph', '码'], factor: 1000 / 3600, dim: D.SPEED, symbol: 'km/h', group: 'speed' },

    // 质量
    { aliases: ['mg', '毫克'], factor: 1e-6, dim: D.MASS, symbol: 'mg', group: 'mass' },
    { aliases: ['g', '克'], factor: 1e-3, dim: D.MASS, symbol: 'g', group: 'mass' },
    { aliases: ['kg', '千克', '公斤'], factor: 1, dim: D.MASS, symbol: 'kg', group: 'mass' },
    { aliases: ['斤'], factor: 0.5, dim: D.MASS, symbol: '斤', group: 'mass' },
    { aliases: ['t', '吨'], factor: 1000, dim: D.MASS, symbol: 't', group: 'mass' },
    { aliases: ['lb', '磅'], factor: 0.45359237, dim: D.MASS, symbol: 'lb', group: 'mass' },
    { aliases: ['oz', '盎司'], factor: 0.02834952, dim: D.MASS, symbol: 'oz', group: 'mass' },

    // 角度
    { aliases: ['deg', '°', '度角'], factor: Math.PI / 180, dim: D.ANGLE, symbol: '°', group: 'angle' },
    { aliases: ['rad', '弧度'], factor: 1, dim: D.ANGLE, symbol: 'rad', group: 'angle' },

    // 货币
    { aliases: ['CNY', 'RMB', '元', '块', '人民币', '¥', '￥'], factor: 1, dim: D.CURRENCY, symbol: '元', group: 'currency', currency: 'CNY' },
    { aliases: ['USD', '美元', '刀', '$'], factor: DEFAULT_FX.USD, dim: D.CURRENCY, symbol: 'USD', group: 'currency', currency: 'USD' },
    { aliases: ['EUR', '欧元', '€'], factor: DEFAULT_FX.EUR, dim: D.CURRENCY, symbol: 'EUR', group: 'currency', currency: 'EUR' },
    { aliases: ['JPY', '日元'], factor: DEFAULT_FX.JPY, dim: D.CURRENCY, symbol: 'JPY', group: 'currency', currency: 'JPY' },
    { aliases: ['GBP', '英镑', '£'], factor: DEFAULT_FX.GBP, dim: D.CURRENCY, symbol: 'GBP', group: 'currency', currency: 'GBP' },
    { aliases: ['HKD', '港币'], factor: DEFAULT_FX.HKD, dim: D.CURRENCY, symbol: 'HKD', group: 'currency', currency: 'HKD' },
    { aliases: ['KRW', '韩元'], factor: DEFAULT_FX.KRW, dim: D.CURRENCY, symbol: 'KRW', group: 'currency', currency: 'KRW' },
    { aliases: ['TWD', '台币'], factor: DEFAULT_FX.TWD, dim: D.CURRENCY, symbol: 'TWD', group: 'currency', currency: 'TWD' },
  ];

  // 建立精确索引与斜杠复合单位表
  const UNIT_MAP = new Map();
  const SLASH_UNITS = [];

  for (const def of UNIT_DEFS) {
    for (const alias of def.aliases) {
      UNIT_MAP.set(alias, def);
      if (alias.includes('/')) {
        SLASH_UNITS.push(alias);
      }
    }
  }
  // 按长度降序排列，保证优先匹配更长复合单位
  SLASH_UNITS.sort((a, b) => b.length - a.length);

  // 中文时间组合部件识别
  const TIME_UNIT_ALIASES = new Set(['ns', 'us', 'μs', 'ms', 's', 'sec', '秒', 'min', 'mins', '分', '分钟', 'h', 'hr', 'hrs', '小时', '时', 'day', 'days', '天', '日', 'week', 'weeks', '周', '纳秒', '微秒', '毫秒']);

  function lookupUnit(name, fxRates) {
    const def = UNIT_MAP.get(name);
    if (!def) return null;
    if (def.currency && fxRates && fxRates[def.currency] !== undefined) {
      return Object.assign({}, def, { factor: fxRates[def.currency] });
    }
    return def;
  }

  function isTimeUnitName(name) {
    return TIME_UNIT_ALIASES.has(name);
  }

  /**
   * 数值美观格式化（去除浮点尾噪并自动千分位/科学计数）
   */
  function formatNumber(num, maxDecimals) {
    if (!Number.isFinite(num)) return String(num);
    if (Math.abs(num) < 1e-13) return '0';
    const abs = Math.abs(num);
    const dec = maxDecimals !== undefined ? maxDecimals : 4;
    if (abs >= 1e10 || (abs > 0 && abs < 1e-6)) {
      return num.toExponential(3).replace(/\.?0+e/, 'e');
    }
    const fixed = Number(num.toFixed(dec));
    // 超过 10000 才加千分位，防止年份/端口等 4 位数加逗号难看
    if (Math.abs(fixed) >= 10000) {
      const parts = String(fixed).split('.');
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return parts.join('.');
    }
    return String(fixed);
  }

  /**
   * 复合中文时间格式化，例如 12180 秒 -> "3小时23分"
   */
  function formatCompoundTime(seconds) {
    const sign = seconds < 0 ? '-' : '';
    const abs = Math.abs(seconds);
    if (abs === 0) return '0 s';
    if (abs < 1e-6) return `${sign}${formatNumber(abs * 1e9, 2)} ns`;
    if (abs < 1e-3) return `${sign}${formatNumber(abs * 1e6, 2)} μs`;
    if (abs < 1) return `${sign}${formatNumber(abs * 1e3, 2)} ms`;
    if (abs < 60) return `${sign}${formatNumber(abs, 3)} s`;

    const days = Math.floor(abs / 86400);
    const remDay = abs - days * 86400;
    const hours = Math.floor(remDay / 3600);
    const remHour = remDay - hours * 3600;
    const mins = Math.floor(remHour / 60);
    const secs = remHour - mins * 60;

    const parts = [];
    if (days > 0) parts.push(`${days}天`);
    if (hours > 0) parts.push(`${hours}小时`);
    if (mins > 0) parts.push(`${mins}分`);
    if (secs >= 0.05 && days === 0) {
      parts.push(`${formatNumber(secs, 1)}秒`);
    }
    if (parts.length === 0) return `${sign}${formatNumber(abs, 2)} s`;
    return sign + parts.join('');
  }

  /**
   * 根据物理量纲自动选择最舒适的工程量级并格式化
   */
  const AUTO_SCALES = new Map([
    [dimKey(D.RESIST), [
      { min: 1e6, factor: 1e6, symbol: 'MΩ' },
      { min: 1e3, factor: 1e3, symbol: 'kΩ' },
      { min: 1, factor: 1, symbol: 'Ω' },
      { min: 0, factor: 1e-3, symbol: 'mΩ' },
    ]],
    [dimKey(D.CAPACIT), [
      { min: 1, factor: 1, symbol: 'F' },
      { min: 1e-3, factor: 1e-3, symbol: 'mF' },
      { min: 1e-6, factor: 1e-6, symbol: 'μF' },
      { min: 1e-9, factor: 1e-9, symbol: 'nF' },
      { min: 0, factor: 1e-12, symbol: 'pF' },
    ]],
    [dimKey(D.INDUCT), [
      { min: 1, factor: 1, symbol: 'H' },
      { min: 1e-3, factor: 1e-3, symbol: 'mH' },
      { min: 1e-6, factor: 1e-6, symbol: 'μH' },
      { min: 0, factor: 1e-9, symbol: 'nH' },
    ]],
    [dimKey(D.FREQ), [
      { min: 1e9, factor: 1e9, symbol: 'GHz' },
      { min: 1e6, factor: 1e6, symbol: 'MHz' },
      { min: 1e3, factor: 1e3, symbol: 'kHz' },
      { min: 0, factor: 1, symbol: 'Hz' },
    ]],
    [dimKey(D.VOLTAGE), [
      { min: 1e3, factor: 1e3, symbol: 'kV' },
      { min: 1, factor: 1, symbol: 'V' },
      { min: 1e-3, factor: 1e-3, symbol: 'mV' },
      { min: 0, factor: 1e-6, symbol: 'μV' },
    ]],
    [dimKey(D.CURRENT), [
      { min: 1, factor: 1, symbol: 'A' },
      { min: 1e-3, factor: 1e-3, symbol: 'mA' },
      { min: 0, factor: 1e-6, symbol: 'μA' },
    ]],
    [dimKey(D.POWER), [
      { min: 1e6, factor: 1e6, symbol: 'MW' },
      { min: 1e3, factor: 1e3, symbol: 'kW' },
      { min: 1, factor: 1, symbol: 'W' },
      { min: 1e-3, factor: 1e-3, symbol: 'mW' },
      { min: 0, factor: 1e-6, symbol: 'μW' },
    ]],
    [dimKey(D.ENERGY), [
      { min: 3.6e6, factor: 3.6e6, symbol: 'kWh' },
      { min: 3600, factor: 3600, symbol: 'Wh' },
      { min: 1e3, factor: 1e3, symbol: 'kJ' },
      { min: 0, factor: 1, symbol: 'J' },
    ]],
    [dimKey(D.CHARGE), [
      { min: 3600, factor: 3600, symbol: 'Ah' },
      { min: 0, factor: 3.6, symbol: 'mAh' },
    ]],
    [dimKey(D.DATA), [
      { min: 1024 ** 4, factor: 1024 ** 4, symbol: 'TB' },
      { min: 1024 ** 3, factor: 1024 ** 3, symbol: 'GB' },
      { min: 1024 ** 2, factor: 1024 ** 2, symbol: 'MB' },
      { min: 1024, factor: 1024, symbol: 'KB' },
      { min: 0, factor: 1, symbol: 'B' },
    ]],
    [dimKey(D.DATARATE), [
      { min: 1024 ** 3, factor: 1024 ** 3, symbol: 'GB/s' },
      { min: 1024 ** 2, factor: 1024 ** 2, symbol: 'MB/s' },
      { min: 1024, factor: 1024, symbol: 'KB/s' },
      { min: 0, factor: 1, symbol: 'B/s' },
    ]],
    [dimKey(D.LENGTH), [
      { min: 1e3, factor: 1e3, symbol: 'km' },
      { min: 1, factor: 1, symbol: 'm' },
      { min: 1e-2, factor: 1e-2, symbol: 'cm' },
      { min: 0, factor: 1e-3, symbol: 'mm' },
    ]],
    [dimKey(D.MASS), [
      { min: 1000, factor: 1000, symbol: 't' },
      { min: 1, factor: 1, symbol: 'kg' },
      { min: 1e-3, factor: 1e-3, symbol: 'g' },
      { min: 0, factor: 1e-6, symbol: 'mg' },
    ]],
    [dimKey(D.SPEED), [
      { min: 0, factor: 1, symbol: 'm/s' },
    ]],
    [dimKey(D.ANGLE), [
      { min: 0, factor: Math.PI / 180, symbol: '°' },
    ]],
  ]);

  function formatQuantity(q, fxRates) {
    if (!q) return '';
    if (q.kind === 'text') return q.text;
    if (q.kind === 'radix') {
      const intVal = Math.trunc(q.value);
      if (q.radix === 16) {
        const s = (intVal < 0 ? '-0x' : '0x') + Math.abs(intVal).toString(16).toUpperCase();
        return s;
      }
      if (q.radix === 2) {
        const raw = Math.abs(intVal).toString(2);
        const pad = raw.length <= 8 ? raw.padStart(8, '0') : raw;
        const grouped = pad.replace(/\B(?=(\d{4})+(?!\d))/g, '_');
        return (intVal < 0 ? '-0b' : '0b') + grouped;
      }
      if (q.radix === 8) {
        return (intVal < 0 ? '-0o' : '0o') + Math.abs(intVal).toString(8);
      }
      return String(intVal);
    }

    const val = q.value;
    if (!Number.isFinite(val)) return Number.isNaN(val) ? 'NaN' : (val > 0 ? '∞' : '-∞');

    // 若有显式指定的显示单位，优先按该单位显示
    if (q.displayUnit) {
      const u = lookupUnit(q.displayUnit, fxRates);
      if (u && sameDim(u.dim, q.dim)) {
        const scaled = val / u.factor;
        if (u.group === 'currency') {
          if (u.currency === 'CNY') return `¥ ${formatNumber(scaled, 2)}`;
          if (u.currency === 'USD') return `$ ${formatNumber(scaled, 2)}`;
          if (u.currency === 'EUR') return `€ ${formatNumber(scaled, 2)}`;
          return `${formatNumber(scaled, 2)} ${u.symbol}`;
        }
        if (u.symbol === '°') return `${formatNumber(scaled, 2)}°`;
        return `${formatNumber(scaled, 3)} ${u.symbol}`;
      }
    }

    // 无量纲
    if (isZeroDim(q.dim)) {
      if (q.isPercent) return `${formatNumber(val * 100, 2)}%`;
      if (q.suffixTag) return `${formatNumber(val, 3)} ${q.suffixTag}`;
      return formatNumber(val, 4);
    }

    // 货币默认显示人民币
    if (sameDim(q.dim, D.CURRENCY)) {
      return `¥ ${formatNumber(val, 2)}`;
    }

    // 时间默认用复合中文友好格式
    if (sameDim(q.dim, D.TIME)) {
      return formatCompoundTime(val);
    }

    // 其它已知量纲自动择优工程缩放
    const key = dimKey(q.dim);
    const scales = AUTO_SCALES.get(key);
    if (scales) {
      const abs = Math.abs(val);
      if (abs === 0) return `0 ${scales[scales.length - 1].symbol}`;
      for (const s of scales) {
        if (abs >= s.min) {
          const out = val / s.factor;
          if (s.symbol === '°') return `${formatNumber(out, 2)}°`;
          return `${formatNumber(out, 3)} ${s.symbol}`;
        }
      }
    }

    // 通用派生复合量纲兜底标注（如 m⋅kg⋅s^-2）
    const baseLabels = ['m', 'kg', 's', 'A', 'B', '元', 'rad'];
    const parts = [];
    for (let i = 0; i < DIM_LEN; i++) {
      const p = Math.round(q.dim[i] * 100) / 100;
      if (Math.abs(p) > 1e-9) {
        parts.push(p === 1 ? baseLabels[i] : `${baseLabels[i]}^${p}`);
      }
    }
    return `${formatNumber(val, 4)} ${parts.join('⋅')}`;
  }

  return {
    D,
    ZERO_DIM,
    DEFAULT_FX,
    SLASH_UNITS,
    cloneDim,
    isZeroDim,
    sameDim,
    addDim,
    subDim,
    scaleDim,
    dimKey,
    lookupUnit,
    isTimeUnitName,
    formatNumber,
    formatCompoundTime,
    formatQuantity,
  };
});
