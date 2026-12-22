/**
 * Export Studio — Чистые математические и СИ-утилиты (без DOM и Fabric.js)
 */
(function (root) {
  'use strict';

  /**
   * Умный парсер числовых величин с СИ-приставками (parseSIValue):
   * Принимает строку с числом и инженерной приставкой:
   * '1,5мс', '1.5ms', '1.5ь', '500мкс', '500us', '10к', '10r', '10л', '10М', '10M', '10г', '10g', '2,2В', '-1.5в', '0,001'
   * Распознает точку и запятую, русские и английские буквы, а также опечатки раскладки клавиатуры.
   * Приоритет отдается законной приставке на активной раскладке:
   * например, 'г' / 'Г' -> Гига (10^9), а не опечатка 'u' (микро).
   */
  function parseSIValue(str) {
    if (str === null || str === undefined) return null;
    const s = String(str).trim().replace(',', '.');
    if (!s) return null;

    const m = s.match(/^([+-]?[0-9]*\.?[0-9]+(?:e[+-]?[0-9]+)?)(.*)$/i);
    if (!m) return null;

    const num = parseFloat(m[1]);
    if (isNaN(num)) return null;

    const rawSuffix = m[2].trim();
    if (!rawSuffix) return num;

    const lowSuffix = rawSuffix.toLowerCase();

    // 1. Гига (10^9): русские 'г'/'Г', 'ггц', 'гв' имеют строгий приоритет перед 'u' (микро)!
    if (
      lowSuffix === 'г' || lowSuffix === 'g' ||
      lowSuffix.startsWith('ггц') || lowSuffix.startsWith('ghz') ||
      lowSuffix.startsWith('гв') || lowSuffix.startsWith('gv') ||
      lowSuffix.startsWith('га') || lowSuffix.startsWith('ga') ||
      lowSuffix.startsWith('гом') || lowSuffix.startsWith('gohm')
    ) {
      return num * 1e9;
    }

    // 2. Мега (10^6): заглавная 'М'/'M', суффиксы 'мгц', 'mhz', 'meg', 'мег', Shift+Ь
    if (
      lowSuffix.startsWith('мгц') || lowSuffix.startsWith('mhz') ||
      lowSuffix.startsWith('meg') || lowSuffix.startsWith('мег') ||
      rawSuffix.startsWith('М') || rawSuffix.startsWith('M') ||
      rawSuffix === 'Ь'
    ) {
      return num * 1e6;
    }

    // 3. Кило (10^3): 'к'/'k', 'r' (опечатка 'к' на en), 'л' (опечатка 'k' на ru)
    if (
      lowSuffix === 'к' || lowSuffix === 'k' || lowSuffix === 'r' || lowSuffix === 'л' ||
      lowSuffix.startsWith('кгц') || lowSuffix.startsWith('khz') ||
      lowSuffix.startsWith('кв') || lowSuffix.startsWith('kv') ||
      lowSuffix.startsWith('ка') || lowSuffix.startsWith('ka') ||
      lowSuffix.startsWith('ком') || lowSuffix.startsWith('kohm') ||
      lowSuffix.startsWith('кб') || lowSuffix.startsWith('kb') ||
      lowSuffix.startsWith('ks') || lowSuffix.startsWith('кс')
    ) {
      return num * 1e3;
    }

    // 4. Микро (10^-6): 'мк', 'u', 'µ', 'мкс', 'us', 'мкв', 'uv', 'vr' (опечатка 'мк' на en)
    if (
      lowSuffix === 'мк' || lowSuffix === 'u' || lowSuffix === 'µ' || lowSuffix === 'vr' ||
      lowSuffix.startsWith('мк') || lowSuffix.startsWith('us') ||
      lowSuffix.startsWith('uv') || lowSuffix.startsWith('ua') ||
      lowSuffix.startsWith('uf') || lowSuffix.startsWith('uh') ||
      lowSuffix.startsWith('µ') || lowSuffix.startsWith('vr')
    ) {
      return num * 1e-6;
    }

    // 5. Милли (10^-3): строчная 'м'/'m', 'мс', 'ms', 'мв', 'mv', 'ь'/'ьс' (опечатка клавиши 'm' на ru)
    if (
      lowSuffix === 'м' || lowSuffix === 'm' || lowSuffix === 'ь' ||
      lowSuffix.startsWith('мс') || lowSuffix.startsWith('ms') || lowSuffix.startsWith('ьс') ||
      lowSuffix.startsWith('мв') || lowSuffix.startsWith('mv') ||
      lowSuffix.startsWith('ма') || lowSuffix.startsWith('ma') ||
      lowSuffix.startsWith('мф') || lowSuffix.startsWith('mf') ||
      lowSuffix.startsWith('мгн') || lowSuffix.startsWith('mh')
    ) {
      return num * 1e-3;
    }

    // 6. Нано (10^-9): 'н'/'n', 'нс', 'ns', 'y' (опечатка 'н' на en), 'тс' (опечатка 'ns' на ru)
    if (
      lowSuffix === 'н' || lowSuffix === 'n' || lowSuffix === 'y' ||
      lowSuffix.startsWith('нс') || lowSuffix.startsWith('ns') ||
      lowSuffix.startsWith('y') || lowSuffix.startsWith('тс') ||
      lowSuffix.startsWith('нв') || lowSuffix.startsWith('nv') ||
      lowSuffix.startsWith('нф') || lowSuffix.startsWith('nf') ||
      lowSuffix.startsWith('на') || lowSuffix.startsWith('na') ||
      lowSuffix.startsWith('нгн') || lowSuffix.startsWith('nh')
    ) {
      return num * 1e-9;
    }

    // 7. Пико (10^-12): 'п'/'p', 'пс', 'ps', 'зс' (опечатка 'ps' на ru), 'пв', 'pv'
    if (
      lowSuffix === 'п' || lowSuffix === 'p' || lowSuffix === 'з' ||
      lowSuffix.startsWith('пс') || lowSuffix.startsWith('ps') || lowSuffix.startsWith('зс') ||
      lowSuffix.startsWith('пв') || lowSuffix.startsWith('pv') ||
      lowSuffix.startsWith('пф') || lowSuffix.startsWith('pf') ||
      lowSuffix.startsWith('пгн') || lowSuffix.startsWith('ph')
    ) {
      return num * 1e-12;
    }

    // 8. Тера (10^12): 'тгц', 'thz', 'тв', 'tv', 't', 'т'
    if (
      lowSuffix.startsWith('тгц') || lowSuffix.startsWith('thz') ||
      lowSuffix.startsWith('тв') || lowSuffix.startsWith('tv') ||
      rawSuffix === 'Т' || rawSuffix === 'T'
    ) {
      return num * 1e12;
    }

    // 9. Базовые физические единицы без приставки (множитель 1.0)
    if (
      ['с', 's', 'sec', 'сек', 'в', 'v', 'volt', 'вольт', 'гц', 'hz', 'а', 'a', 'ом', 'ohm', 'ф', 'f'].includes(lowSuffix)
    ) {
      return num * 1.0;
    }

    return num;
  }

  function formatSi(value, unit = '', decimals = 2) {
    if (value === null || value === undefined || isNaN(value)) return '-';
    const abs = Math.abs(value);
    if (abs === 0 || abs < 1e-12) return `0 ${unit}`.trim();
    if ((unit === 'В' || unit === 'V') && abs < 1e-5) return `0 ${unit}`.trim();

    if (abs >= 1e9) return `${(value / 1e9).toFixed(decimals)} Г${unit}`.trim();
    if (abs >= 1e6) return `${(value / 1e6).toFixed(decimals)} М${unit}`.trim();
    if (abs >= 1e3) return `${(value / 1e3).toFixed(decimals)} к${unit}`.trim();
    if (abs >= 1) return `${value.toFixed(decimals)} ${unit}`.trim();
    if (abs >= 1e-3) return `${(value * 1e3).toFixed(decimals)} м${unit}`.trim();

    const isTime = (unit === 'с' || unit === 's');
    if (abs >= 1e-6) {
      const u = isTime ? 'мкс' : `мк${unit}`;
      return `${(value * 1e6).toFixed(decimals)} ${u}`.trim();
    }
    if (abs >= 1e-9) {
      const u = isTime ? 'нс' : `н${unit}`;
      return `${(value * 1e9).toFixed(decimals)} ${u}`.trim();
    }
    if (abs >= 1e-12) {
      const u = isTime ? 'пс' : `п${unit}`;
      return `${(value * 1e12).toFixed(decimals)} ${u}`.trim();
    }
    return `${value.toExponential(decimals)} ${unit}`.trim();
  }

  function calculateAutoYLimits(dataYmin, dataYmax, marginPercent = 0.10, targetDivs = 6) {
    let minVal = Number(dataYmin);
    let maxVal = Number(dataYmax);

    if (!isFinite(minVal) || !isFinite(maxVal)) {
      return { ymin: -1, ymax: 1, step: 1 };
    }

    if (minVal > maxVal) {
      const tmp = minVal; minVal = maxVal; maxVal = tmp;
    }

    if (minVal === maxVal) {
      if (minVal === 0) return { ymin: -1, ymax: 1, step: 1 };
      const delta = Math.abs(minVal) * 0.2;
      minVal -= delta;
      maxVal += delta;
    }

    const span = maxVal - minVal;
    let targetMin, targetMax;

    if (minVal < 0 && maxVal > 0) {
      const peak = Math.max(Math.abs(minVal), Math.abs(maxVal));
      targetMax = peak * (1.0 + marginPercent);
      targetMin = -peak * (1.0 + marginPercent);
    } else {
      targetMax = maxVal + span * marginPercent;
      targetMin = minVal - span * marginPercent;
      if (minVal === 0) targetMin = 0;
    }

    let targetSpan = targetMax - targetMin;
    if (targetSpan <= 0) targetSpan = 1.0;

    const rawStep = targetSpan / targetDivs;
    const k = Math.floor(Math.log10(rawStep));
    const unit = Math.pow(10, k);
    const fraction = rawStep / unit;

    let step;
    if (fraction <= 1.2) {
      step = 1.0 * unit;
    } else if (fraction <= 2.5) {
      step = 2.0 * unit;
    } else if (fraction <= 6.0) {
      step = 5.0 * unit;
    } else {
      step = 10.0 * unit;
    }

    if (targetSpan >= 2.0 && step < 1.0) {
      step = 1.0;
    }
    if (step >= 1.0) {
      step = Math.round(step);
    }

    let ymin = Math.floor(targetMin / step) * step;
    let ymax = Math.ceil(targetMax / step) * step;

    if (step >= 1.0) {
      ymin = Math.round(ymin);
      ymax = Math.round(ymax);
      step = Math.round(step);
    } else {
      const decPlaces = Math.max(0, -k + 2);
      const factor = Math.pow(10, decPlaces);
      ymin = Math.round(ymin * factor) / factor;
      ymax = Math.round(ymax * factor) / factor;
      step = Math.round(step * factor) / factor;
    }

    if (ymin === ymax) {
      ymax += step;
      ymin -= step;
    }

    return { ymin, ymax, step };
  }

  function findTrace(snapshot, sourceId) {
    if (!snapshot?.traces || !sourceId) return null;
    if (snapshot.traces[sourceId]) return snapshot.traces[sourceId];
    const s = String(sourceId).toLowerCase();
    for (const [k, tr] of Object.entries(snapshot.traces)) {
      if (k.toLowerCase() === s || (tr.name && tr.name.toLowerCase() === s)) {
        return tr;
      }
    }
    return null;
  }

  function formatFreq(freqHz) {
    if (freqHz === null || isNaN(freqHz) || !isFinite(freqHz)) return '-';
    if (freqHz >= 1e6) return `${(freqHz / 1e6).toFixed(3)} МГц`;
    if (freqHz >= 1e3) return `${(freqHz / 1e3).toFixed(3)} кГц`;
    return `${freqHz.toFixed(1)} Гц`;
  }

  function isFiniteNum(v) {
    return v !== null && v !== undefined && typeof v === 'number' && Number.isFinite(v);
  }

  function getTraceYAtX(trace, xTarget) {
    if (!trace || !trace.x_data || !trace.y_data || trace.x_data.length === 0 || !isFiniteNum(xTarget)) return null;
    const xArr = trace.x_data;
    const yArr = trace.y_data;
    const n = Math.min(xArr.length, yArr.length);
    if (n === 0) return null;
    if (xTarget <= xArr[0]) return isFiniteNum(yArr[0]) ? yArr[0] : null;
    if (xTarget >= xArr[n - 1]) return isFiniteNum(yArr[n - 1]) ? yArr[n - 1] : null;

    let low = 0, high = n - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const xm = xArr[mid];
      if (!isFiniteNum(xm)) return null;
      if (xm === xTarget) return isFiniteNum(yArr[mid]) ? yArr[mid] : null;
      if (xm < xTarget) low = mid + 1;
      else high = mid - 1;
    }
    let i0 = Math.max(0, high);
    let i1 = Math.min(n - 1, low);

    if (!isFiniteNum(yArr[i0]) || !isFiniteNum(yArr[i1])) {
      let li = i0;
      let steps = 0;
      while (li >= 0 && steps < 64 && (!isFiniteNum(xArr[li]) || !isFiniteNum(yArr[li]))) {
        li--;
        steps++;
      }
      let ri = i1;
      steps = 0;
      while (ri < n && steps < 64 && (!isFiniteNum(xArr[ri]) || !isFiniteNum(yArr[ri]))) {
        ri++;
        steps++;
      }
      const leftOk = li >= 0 && isFiniteNum(xArr[li]) && isFiniteNum(yArr[li]);
      const rightOk = ri < n && isFiniteNum(xArr[ri]) && isFiniteNum(yArr[ri]);
      if (leftOk && rightOk) {
        i0 = li;
        i1 = ri;
      } else if (leftOk) {
        return yArr[li];
      } else if (rightOk) {
        return yArr[ri];
      } else {
        return null;
      }
    }

    if (i0 === i1 || xArr[i1] === xArr[i0]) return yArr[i0];
    const t = (xTarget - xArr[i0]) / (xArr[i1] - xArr[i0]);
    const val = yArr[i0] + t * (yArr[i1] - yArr[i0]);
    return Number.isFinite(val) ? val : null;
  }

  function replacePlaceholders(text, snapshot) {
    const snap = snapshot !== undefined ? snapshot : (root.ExportStudio && root.ExportStudio.state ? root.ExportStudio.state.snapshot : null);
    if (!text || !snap) return text;
    const vars = snap.variables || {};
    return text.replace(/\{([a-zA-Z0-9_.]+)\}/g, (match, key) => {
      return vars[key] !== undefined ? vars[key] : match;
    });
  }

  const utils = {
    parseSIValue,
    parseEngineeringNumber: parseSIValue,
    formatSi,
    calculateAutoYLimits,
    findTrace,
    formatFreq,
    getTraceYAtX,
    replacePlaceholders,
  };

  if (typeof root !== 'undefined') {
    const ES = (root.ExportStudio = root.ExportStudio || {});
    ES.utils = Object.assign(ES.utils || {}, utils);
    root.parseSIValue = parseSIValue;
    root.parseEngineeringNumber = parseSIValue;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = utils;
  }
})(typeof window !== 'undefined' ? window : globalThis);
