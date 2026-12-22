/**
 * Export Studio — Безопасный расчёт границ и M4-децимация кривых (без spread / Math.min(...arr))
 * Работает как в браузере (window.ExportStudio.decimation), так и в Node.js (module.exports).
 */
(function (root) {
  'use strict';

  function isFiniteNum(v) {
    return v !== null && v !== undefined && typeof v === 'number' && Number.isFinite(v);
  }

  function lowerBound(arr, target, lo, hi) {
    let l = lo;
    let r = hi;
    while (l < r) {
      const mid = (l + r) >>> 1;
      if (arr[mid] < target) l = mid + 1;
      else r = mid;
    }
    return l;
  }

  function upperBound(arr, target, lo, hi) {
    let l = lo;
    let r = hi;
    while (l < r) {
      const mid = (l + r) >>> 1;
      if (arr[mid] <= target) l = mid + 1;
      else r = mid;
    }
    return l;
  }

  /**
   * Безопасный расчёт границ кривой за O(1) (если есть trace.stats) или один линейный проход.
   * Не использует spread-операторы (...) и защищён от RangeError на больших массивах.
   */
  function computeTraceBounds(trace) {
    if (!trace) {
      return {
        points_count: 0,
        xmin: null, xmax: null,
        ymin: null, ymax: null,
        pos_xmin: null, pos_xmax: null,
        pos_ymin: null, pos_ymax: null,
        is_monotonic_x: true,
        is_descending_x: false,
        has_nonfinite: false,
      };
    }

    if (trace.stats && typeof trace.stats === 'object') {
      return {
        points_count: trace.points_count ?? trace.stats.points_count ?? 0,
        xmin: trace.stats.xmin ?? null,
        xmax: trace.stats.xmax ?? null,
        ymin: trace.stats.ymin ?? null,
        ymax: trace.stats.ymax ?? null,
        pos_xmin: trace.stats.pos_xmin ?? null,
        pos_xmax: trace.stats.pos_xmax ?? null,
        pos_ymin: trace.stats.pos_ymin ?? null,
        pos_ymax: trace.stats.pos_ymax ?? null,
        is_monotonic_x: Boolean(trace.stats.is_monotonic_x),
        is_descending_x: Boolean(trace.stats.is_descending_x),
        has_nonfinite: Boolean(trace.stats.has_nonfinite),
      };
    }

    const xArr = trace.x_data || [];
    const yArr = trace.y_data || [];
    const n = Math.min(xArr.length, yArr.length);

    let xmin = Infinity;
    let xmax = -Infinity;
    let ymin = Infinity;
    let ymax = -Infinity;
    let posXmin = Infinity;
    let posXmax = -Infinity;
    let posYmin = Infinity;
    let posYmax = -Infinity;
    let isAsc = true;
    let isDesc = true;
    let hasNonfinite = false;
    let prevX = null;

    for (let i = 0; i < n; i++) {
      const xv = xArr[i];
      const yv = yArr[i];
      const xOk = isFiniteNum(xv);
      const yOk = isFiniteNum(yv);

      if (!xOk || !yOk) {
        hasNonfinite = true;
        if (!xOk) {
          isAsc = false;
          isDesc = false;
        }
      }

      if (xOk) {
        if (xv < xmin) xmin = xv;
        if (xv > xmax) xmax = xv;
        if (xv > 0) {
          if (xv < posXmin) posXmin = xv;
          if (xv > posXmax) posXmax = xv;
        }
        if (prevX !== null) {
          if (xv < prevX) isAsc = false;
          if (xv > prevX) isDesc = false;
        }
        prevX = xv;
      }

      if (yOk) {
        if (yv < ymin) ymin = yv;
        if (yv > ymax) ymax = yv;
        if (yv > 0) {
          if (yv < posYmin) posYmin = yv;
          if (yv > posYmax) posYmax = yv;
        }
      }
    }

    if (n === 0) {
      isAsc = true;
      isDesc = false;
    } else if (isAsc) {
      isDesc = false;
    }

    return {
      points_count: trace.points_count ?? n,
      xmin: xmin === Infinity ? null : xmin,
      xmax: xmax === -Infinity ? null : xmax,
      ymin: ymin === Infinity ? null : ymin,
      ymax: ymax === -Infinity ? null : ymax,
      pos_xmin: posXmin === Infinity ? null : posXmin,
      pos_xmax: posXmax === -Infinity ? null : posXmax,
      pos_ymin: posYmin === Infinity ? null : posYmin,
      pos_ymax: posYmax === -Infinity ? null : posYmax,
      is_monotonic_x: n <= 1 ? true : (isAsc || isDesc),
      is_descending_x: n > 1 && !isAsc && isDesc,
      has_nonfinite: hasNonfinite,
    };
  }

  function pushUniqueOrdered4(xSrc, ySrc, outX, outY, a, b, c, d) {
    const m1 = b <= c ? b : c;
    const m2 = b <= c ? c : b;
    let last = a;
    outX.push(xSrc[a]);
    outY.push(ySrc[a]);
    if (m1 !== last) {
      outX.push(xSrc[m1]);
      outY.push(ySrc[m1]);
      last = m1;
    }
    if (m2 !== last) {
      outX.push(xSrc[m2]);
      outY.push(ySrc[m2]);
      last = m2;
    }
    if (d !== last) {
      outX.push(xSrc[d]);
      outY.push(ySrc[d]);
    }
  }

  function pushUniqueSortedIndices(xSrc, ySrc, outX, outY, idxs) {
    idxs.sort((p, q) => p - q);
    let prev = -1;
    for (let i = 0; i < idxs.length; i++) {
      const idx = idxs[i];
      if (idx !== prev) {
        outX.push(xSrc[idx]);
        outY.push(ySrc[idx]);
        prev = idx;
      }
    }
  }

  function emitGap(outX, outY, lastIsNull) {
    if (!lastIsNull) {
      outX.push(null);
      outY.push(null);
    }
    return true;
  }

  function emitValidRunM4(xSrc, ySrc, start, end, outX, outY) {
    const cnt = end - start;
    if (cnt <= 0) return;
    if (cnt <= 4) {
      for (let i = start; i < end; i++) {
        outX.push(xSrc[i]);
        outY.push(ySrc[i]);
      }
      return;
    }
    let minI = start;
    let maxI = start;
    let minV = ySrc[start];
    let maxV = ySrc[start];
    for (let i = start + 1; i < end; i++) {
      const yv = ySrc[i];
      if (yv < minV) { minV = yv; minI = i; }
      if (yv > maxV) { maxV = yv; maxI = i; }
    }
    pushUniqueOrdered4(xSrc, ySrc, outX, outY, start, minI, maxI, end - 1);
  }

  function emitBucketWithValidity(xSrc, ySrc, s, e, logX, logY, outX, outY, lastIsNull) {
    let validCount = 0;
    let badCount = 0;
    let firstBad = -1;
    let lastBad = -1;

    for (let i = s; i < e; i++) {
      const xv = xSrc[i];
      const yv = ySrc[i];
      const ok = isFiniteNum(xv) && isFiniteNum(yv) && (!logX || xv > 0) && (!logY || yv > 0);
      if (ok) {
        validCount++;
      } else {
        badCount++;
        if (firstBad < 0) firstBad = i;
        lastBad = i;
      }
    }

    if (validCount === 0) {
      return emitGap(outX, outY, lastIsNull);
    }

    if (badCount === 0) {
      emitValidRunM4(xSrc, ySrc, s, e, outX, outY);
      return false;
    }

    if (badCount <= 32) {
      let runStart = -1;
      for (let i = s; i < e; i++) {
        const xv = xSrc[i];
        const yv = ySrc[i];
        const ok = isFiniteNum(xv) && isFiniteNum(yv) && (!logX || xv > 0) && (!logY || yv > 0);
        if (ok) {
          if (runStart < 0) runStart = i;
        } else {
          if (runStart >= 0) {
            emitValidRunM4(xSrc, ySrc, runStart, i, outX, outY);
            runStart = -1;
            lastIsNull = false;
          }
          lastIsNull = emitGap(outX, outY, lastIsNull);
        }
      }
      if (runStart >= 0) {
        emitValidRunM4(xSrc, ySrc, runStart, e, outX, outY);
        lastIsNull = false;
      }
      return lastIsNull;
    }

    // Много разрывов в одном бакете: сохраняем общие экстремумы и маркер разрыва
    if (firstBad === s) {
      lastIsNull = emitGap(outX, outY, lastIsNull);
    }
    let vf = -1;
    let vl = -1;
    let vminI = -1;
    let vmaxI = -1;
    let vmin = Infinity;
    let vmax = -Infinity;
    for (let i = s; i < e; i++) {
      const xv = xSrc[i];
      const yv = ySrc[i];
      if (!(isFiniteNum(xv) && isFiniteNum(yv) && (!logX || xv > 0) && (!logY || yv > 0))) continue;
      if (vf < 0) vf = i;
      vl = i;
      if (yv < vmin) { vmin = yv; vminI = i; }
      if (yv > vmax) { vmax = yv; vmaxI = i; }
    }
    if (vf >= 0) {
      pushUniqueOrdered4(xSrc, ySrc, outX, outY, vf, vminI, vmaxI, vl);
      lastIsNull = false;
    }
    if (lastBad === e - 1 || badCount > 0) {
      lastIsNull = emitGap(outX, outY, lastIsNull);
    }
    return lastIsNull;
  }

  function decimateNonMonotonic(xArr, yArr, targetBuckets, logX, logY) {
    const n = Math.min(xArr.length, yArr.length);
    const B = Math.max(1, targetBuckets | 0);
    if (n <= 6 * B) {
      if (!logX && !logY) {
        return { x: xArr, y: yArr, isDecimated: false, windowPoints: n };
      }
      const outX = [];
      const outY = [];
      for (let i = 0; i < n; i++) {
        const xv = xArr[i];
        const yv = yArr[i];
        if (isFiniteNum(xv) && isFiniteNum(yv) && (!logX || xv > 0) && (!logY || yv > 0)) {
          outX.push(xv);
          outY.push(yv);
        } else {
          outX.push(null);
          outY.push(null);
        }
      }
      return { x: outX, y: outY, isDecimated: false, windowPoints: n };
    }

    const outX = [];
    const outY = [];
    const step = n / B;
    let lastIsNull = false;

    for (let b = 0; b < B; b++) {
      const s = Math.floor(b * step);
      const e = b === B - 1 ? n : Math.floor((b + 1) * step);
      if (e <= s) continue;

      let vf = -1;
      let vl = -1;
      let minYI = -1;
      let maxYI = -1;
      let minXI = -1;
      let maxXI = -1;
      let minY = Infinity;
      let maxY = -Infinity;
      let minX = Infinity;
      let maxX = -Infinity;
      let hasBad = false;

      for (let i = s; i < e; i++) {
        const xv = xArr[i];
        const yv = yArr[i];
        if (!(isFiniteNum(xv) && isFiniteNum(yv) && (!logX || xv > 0) && (!logY || yv > 0))) {
          hasBad = true;
          continue;
        }
        if (vf < 0) vf = i;
        vl = i;
        if (yv < minY) { minY = yv; minYI = i; }
        if (yv > maxY) { maxY = yv; maxYI = i; }
        if (xv < minX) { minX = xv; minXI = i; }
        if (xv > maxX) { maxX = xv; maxXI = i; }
      }

      if (vf < 0) {
        lastIsNull = emitGap(outX, outY, lastIsNull);
        continue;
      }
      if (hasBad && vf > s) {
        lastIsNull = emitGap(outX, outY, lastIsNull);
      }
      pushUniqueSortedIndices(xArr, yArr, outX, outY, [vf, minYI, maxYI, minXI, maxXI, vl]);
      lastIsNull = false;
      if (hasBad && vl < e - 1) {
        lastIsNull = emitGap(outX, outY, lastIsNull);
      }
    }

    return { x: outX, y: outY, isDecimated: true, windowPoints: n };
  }

  /**
   * M4-децимация массивов (xArr, yArr) с сохранением 100% пиков, провалов и разрывов.
   */
  function decimateM4(xArr, yArr, options = {}) {
    if (!xArr || !yArr) {
      return { x: [], y: [], isDecimated: false, windowPoints: 0 };
    }
    const n = Math.min(xArr.length, yArr.length);
    if (n === 0) {
      return { x: [], y: [], isDecimated: false, windowPoints: 0 };
    }

    const B = Math.max(1, Math.floor(options.targetBuckets || 1500));
    const logX = Boolean(options.logX);
    const logY = Boolean(options.logY);
    const xminOpt = isFiniteNum(options.xmin) ? options.xmin : null;
    const xmaxOpt = isFiniteNum(options.xmax) ? options.xmax : null;

    // Проверяем монотонность X (быстро, прерываемся на первом нарушении)
    let isAsc = true;
    let isDesc = true;
    let hasNonfiniteX = false;
    for (let i = 0; i < n; i++) {
      const xv = xArr[i];
      if (!isFiniteNum(xv)) {
        hasNonfiniteX = true;
        isAsc = false;
        isDesc = false;
        break;
      }
      if (i > 0) {
        const prev = xArr[i - 1];
        if (xv < prev) isAsc = false;
        if (xv > prev) isDesc = false;
        if (!isAsc && !isDesc) break;
      }
    }

    if (hasNonfiniteX || (!isAsc && !isDesc)) {
      return decimateNonMonotonic(xArr, yArr, B, logX, logY);
    }

    let xWork = xArr;
    let yWork = yArr;
    if (!isAsc && isDesc && n > 1) {
      xWork = new Array(n);
      yWork = new Array(n);
      for (let i = 0; i < n; i++) {
        xWork[i] = xArr[n - 1 - i];
        yWork[i] = yArr[n - 1 - i];
      }
    }

    const baseStart = logX ? upperBound(xWork, 0, 0, n) : 0;
    if (baseStart >= n) {
      return { x: [], y: [], isDecimated: false, windowPoints: 0 };
    }

    let start = baseStart;
    let end = n;
    if (xminOpt !== null && (!logX || xminOpt > 0)) {
      start = Math.max(baseStart, lowerBound(xWork, xminOpt, baseStart, n) - 1);
    }
    if (xmaxOpt !== null) {
      if (logX && xmaxOpt <= 0) {
        return { x: [], y: [], isDecimated: false, windowPoints: 0 };
      }
      end = Math.min(n, upperBound(xWork, xmaxOpt, baseStart, n) + 1);
    }

    if (start >= end) {
      return { x: [], y: [], isDecimated: false, windowPoints: 0 };
    }

    const m = end - start;
    if (m <= 4 * B) {
      if (start === 0 && end === n && !logY && xWork === xArr) {
        // Быстрый путь: проверим только отсутствие null/NaN при необходимости
        return { x: xWork, y: yWork, isDecimated: false, windowPoints: m };
      }
      const outX = [];
      const outY = [];
      for (let i = start; i < end; i++) {
        const xv = xWork[i];
        const yv = yWork[i];
        if (isFiniteNum(xv) && isFiniteNum(yv) && (!logX || xv > 0) && (!logY || yv > 0)) {
          outX.push(xv);
          outY.push(yv);
        } else {
          outX.push(null);
          outY.push(null);
        }
      }
      return { x: outX, y: outY, isDecimated: false, windowPoints: m };
    }

    let lo = xWork[start];
    let hi = xWork[end - 1];
    if (xminOpt !== null && (!logX || xminOpt > 0)) lo = Math.max(lo, xminOpt);
    if (xmaxOpt !== null) hi = Math.min(hi, xmaxOpt);
    if (hi < lo) {
      lo = xWork[start];
      hi = xWork[end - 1];
    }

    const outX = [];
    const outY = [];
    let lastIsNull = false;

    if (lo === hi) {
      emitBucketWithValidity(xWork, yWork, start, end, logX, logY, outX, outY, lastIsNull);
      return { x: outX, y: outY, isDecimated: true, windowPoints: m };
    }

    if (logX) {
      const logLo = Math.log10(lo);
      const logSpan = Math.log10(hi) - logLo;
      let prevIdx = start;
      for (let b = 0; b < B; b++) {
        const edgeIdx = b === B - 1
          ? end
          : upperBound(xWork, Math.pow(10, logLo + ((b + 1) / B) * logSpan), prevIdx, end);
        if (edgeIdx > prevIdx) {
          lastIsNull = emitBucketWithValidity(xWork, yWork, prevIdx, edgeIdx, true, logY, outX, outY, lastIsNull);
          prevIdx = edgeIdx;
        }
      }
    } else {
      const span = hi - lo;
      let prevIdx = start;
      for (let b = 0; b < B; b++) {
        const edgeIdx = b === B - 1
          ? end
          : upperBound(xWork, lo + ((b + 1) / B) * span, prevIdx, end);
        if (edgeIdx > prevIdx) {
          lastIsNull = emitBucketWithValidity(xWork, yWork, prevIdx, edgeIdx, false, logY, outX, outY, lastIsNull);
          prevIdx = edgeIdx;
        }
      }
    }

    return { x: outX, y: outY, isDecimated: true, windowPoints: m };
  }

  const api = {
    computeTraceBounds,
    decimateM4,
    lowerBound,
    upperBound,
  };

  if (typeof root !== 'undefined') {
    const ES = (root.ExportStudio = root.ExportStudio || {});
    ES.decimation = Object.assign(ES.decimation || {}, api);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
