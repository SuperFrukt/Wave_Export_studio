/**
 * Export Studio — Интерактивные курсоры графика (неограниченное число X/Y) и виджет Cursor Info
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state } = ES;
  const { formatSi, formatFreq, findTrace, getTraceYAtX } = ES.utils;

  function lineStyleToDashArray(lineStyle) {
    switch (lineStyle) {
      case 'solid':
      case '-':
        return null;
      case 'dotted':
      case ':':
        return [2, 4];
      case 'dashdot':
      case '-.':
        return [10, 4, 2, 4];
      case 'dashed':
      case '--':
      default:
        return [5, 3];
    }
  }

  function ensureCursorItems(plotCfg, lim) {
    if (!plotCfg) return [];
    plotCfg.binding = plotCfg.binding || {};
    plotCfg.binding.cursors = plotCfg.binding.cursors || {};
    const cCfg = plotCfg.binding.cursors;

    if (Array.isArray(cCfg.items)) {
      return cCfg.items;
    }

    const mode = cCfg.mode || 'OFF';
    const items = [];
    const safeLim = lim || {
      xmin: 0, xmax: 0.003, xSpan: 0.003,
      ymin: -2.5, ymax: 2.5, ySpan: 5.0,
      isLogX: false, isLogY: false,
    };

    if (mode === 'X' || mode === 'XY') {
      const x1Val = cCfg.x1 !== undefined
        ? cCfg.x1
        : (safeLim.isLogX ? Math.pow(10, safeLim.logXmin + 0.25 * safeLim.logXSpan) : safeLim.xmin + 0.25 * safeLim.xSpan);
      const x2Val = cCfg.x2 !== undefined
        ? cCfg.x2
        : (safeLim.isLogX ? Math.pow(10, safeLim.logXmin + 0.75 * safeLim.logXSpan) : safeLim.xmin + 0.75 * safeLim.xSpan);
      items.push(
        { id: 'x1', axis: 'X', label: 'X1', value: x1Val, color: cCfg.color || '#00FFFF', line_style: 'dashed', visible: true },
        { id: 'x2', axis: 'X', label: 'X2', value: x2Val, color: cCfg.color || '#00FFFF', line_style: 'dashed', visible: true }
      );
    }

    if (mode === 'Y' || mode === 'XY') {
      const y1Val = cCfg.y1 !== undefined
        ? cCfg.y1
        : (safeLim.isLogY ? Math.pow(10, safeLim.logYmin + 0.35 * safeLim.logYSpan) : safeLim.ymin + 0.35 * safeLim.ySpan);
      const y2Val = cCfg.y2 !== undefined
        ? cCfg.y2
        : (safeLim.isLogY ? Math.pow(10, safeLim.logYmin + 0.65 * safeLim.logYSpan) : safeLim.ymin + 0.65 * safeLim.ySpan);
      items.push(
        { id: 'y1', axis: 'Y', label: 'Y1', value: y1Val, color: '#FF00FF', line_style: 'dashed', visible: true },
        { id: 'y2', axis: 'Y', label: 'Y2', value: y2Val, color: '#FF00FF', line_style: 'dashed', visible: true }
      );
    }

    cCfg.items = items;
    return items;
  }

  function createPlotCursors(plotCfg, plotObj) {
    const plotId = plotCfg.widget_id;
    removePlotCursors(plotId);

    const lim = plotObj?._currentLimits;
    if (!lim) return;

    const items = ensureCursorItems(plotCfg, lim);
    const visibleItems = items.filter((it) => it && it.visible !== false);
    if (visibleItems.length === 0) return;

    const plotAbsLeft = plotObj.left + lim.padLeft;
    const plotAbsTop = plotObj.top + lim.padTop;

    state.plotCursors[plotId] = {};

    const globalShowLabels = Boolean(plotCfg.binding?.show_cursor_labels);
    const globalFontPt = Number(plotCfg.binding?.cursor_font_size) || 9;
    const globalLabelY = Math.max(0.05, Math.min(1.0, Number(plotCfg.binding?.cursor_label_y ?? 0.96)));
    let xIdx = 0;

    visibleItems.forEach((item) => {
      const axis = (item.axis || 'X').toUpperCase();
      const dashArr = lineStyleToDashArray(item.line_style);
      const itemShowLabel = item.show_label !== undefined ? Boolean(item.show_label) : globalShowLabels;
      const itemFontPt = Number(item.font_size ?? globalFontPt) || 9;
      const cursorFontSize = Math.max(9, Math.round(itemFontPt * 1.25));
      const rawLabel = String(item.label || item.id || axis);
      const shortLabel = itemShowLabel ? rawLabel.split(/[:(]/)[0].trim() : rawLabel;

      if (axis === 'X') {
        const val = Number.isFinite(item.value) ? item.value : (lim.xmin + 0.5 * lim.xSpan);
        const frac = lim.isLogX
          ? ((Math.log10(Math.max(1e-12, val)) - lim.logXmin) / lim.logXSpan)
          : ((val - lim.xmin) / lim.xSpan);
        const clamped = Math.max(0, Math.min(1, frac));
        const xPx = Math.round(plotAbsLeft + clamped * lim.plotW);
        const defaultY = Math.max(0.05, globalLabelY - 0.14 * (xIdx % 2));
        const yRel = itemShowLabel
          ? Math.max(0.02, Math.min(1.0, Number(item.label_pos ?? item.label_y ?? defaultY)))
          : 1.0;
        const badgeOffsetY = itemShowLabel ? Math.round((1.0 - yRel) * lim.plotH) : 0;
        const xUnit = lim.xUnit || 'с';
        const formattedVal = (xUnit === 'Гц' || xUnit === 'Hz') ? formatFreq(val) : formatSi(val, xUnit);
        const displayLabel = itemShowLabel
          ? (/^\d/.test(shortLabel) ? shortLabel : `${shortLabel}: ${formattedVal}`)
          : rawLabel;
        state.plotCursors[plotId][item.id] = createSingleXCursor(
          plotId, item.id, xPx, plotAbsTop, lim.plotH, item.color || '#00FFFF', displayLabel, dashArr, cursorFontSize, badgeOffsetY
        );
        xIdx += 1;
      } else {
        const val = Number.isFinite(item.value) ? item.value : (lim.ymin + 0.5 * lim.ySpan);
        const frac = lim.isLogY
          ? ((Math.log10(Math.max(1e-12, val)) - lim.logYmin) / lim.logYSpan)
          : ((val - lim.ymin) / lim.ySpan);
        const clamped = Math.max(0, Math.min(1, frac));
        const yPx = Math.round(plotAbsTop + lim.plotH - clamped * lim.plotH);
        const yUnit = lim.yUnit || 'В';
        const formattedVal = formatSi(val, yUnit);
        const displayLabel = itemShowLabel
          ? (/^\d/.test(shortLabel) ? shortLabel : `${shortLabel}: ${formattedVal}`)
          : rawLabel;
        const xRel = itemShowLabel
          ? Math.max(0.02, Math.min(1.0, Number(item.label_pos ?? 0.02)))
          : 0;
        const badgeOffsetX = itemShowLabel ? Math.round(xRel * lim.plotW) : 0;
        state.plotCursors[plotId][item.id] = createSingleYCursor(
          plotId, item.id, plotAbsLeft, yPx, lim.plotW, item.color || '#FF00FF', displayLabel, dashArr, cursorFontSize, badgeOffsetX
        );
      }
    });
  }

  function createSingleXCursor(plotId, cursorId, left, top, height, color, label, dashArray, fontSize = 12, badgeOffsetY = 0) {
    const line = new fabric.Line([0, 0, 0, height], {
      stroke: color,
      strokeWidth: 1.6,
      strokeDashArray: dashArray === undefined ? [5, 3] : dashArray,
      selectable: false,
    });

    const boxH = Math.max(18, fontSize + 6);
    const boxW = Math.max(28, String(label).length * Math.round(fontSize * 0.65) + 12);
    const boxTop = badgeOffsetY > 0 ? badgeOffsetY : -boxH;
    const flagBox = new fabric.Rect({
      left: -boxW / 2, top: boxTop, width: boxW, height: boxH,
      fill: color, rx: 4, ry: 4, selectable: false,
    });

    const flagTxt = new fabric.Text(String(label), {
      left: 0, top: boxTop + Math.max(1, Math.round((boxH - fontSize) / 2)), fontSize, originX: 'center',
      fill: '#000000', fontFamily: 'Segoe UI, sans-serif', fontWeight: 'bold', selectable: false,
    });

    const group = new fabric.Group([line, flagBox, flagTxt], {
      left, top: badgeOffsetY > 0 ? top : (top - boxH),
      originX: 'center', originY: 'top',
      hasControls: false, hasBorders: false,
      lockMovementY: true,
      hoverCursor: 'ew-resize', moveCursor: 'ew-resize',
    });

    group.isPlotCursor = true;
    group.cursorType = 'X';
    group.cursorId = cursorId;
    group.targetPlotId = plotId;
    group._flagBox = flagBox;
    group._flagTxt = flagTxt;
    group._cursorFontSize = fontSize;
    group._badgeOffsetY = badgeOffsetY;
    group._cursorTopBase = badgeOffsetY > 0 ? top : (top - boxH);

    state.canvas.add(group);
    return group;
  }

  function createSingleYCursor(plotId, cursorId, left, top, width, color, label, dashArray, fontSize = 12, badgeOffsetX = 0) {
    const line = new fabric.Line([0, 0, width, 0], {
      stroke: color,
      strokeWidth: 1.6,
      strokeDashArray: dashArray === undefined ? [5, 3] : dashArray,
      selectable: false,
    });

    const boxH = Math.max(18, fontSize + 6);
    const boxW = Math.max(28, String(label).length * Math.round(fontSize * 0.65) + 12);
    const boxLeft = badgeOffsetX > 0 ? badgeOffsetX : -boxW;
    const flagBox = new fabric.Rect({
      left: boxLeft, top: -boxH / 2, width: boxW, height: boxH,
      fill: color, rx: 4, ry: 4, selectable: false,
    });

    const flagTxt = new fabric.Text(String(label), {
      left: boxLeft + boxW / 2, top: -boxH / 2 + Math.max(1, Math.round((boxH - fontSize) / 2)), fontSize, originX: 'center',
      fill: '#000000', fontFamily: 'Segoe UI, sans-serif', fontWeight: 'bold', selectable: false,
    });

    const group = new fabric.Group([line, flagBox, flagTxt], {
      left: badgeOffsetX > 0 ? left : (left - boxW), top,
      originX: 'left', originY: 'center',
      hasControls: false, hasBorders: false,
      lockMovementX: true,
      hoverCursor: 'ns-resize', moveCursor: 'ns-resize',
    });

    group.isPlotCursor = true;
    group.cursorType = 'Y';
    group.cursorId = cursorId;
    group.targetPlotId = plotId;
    group._flagBox = flagBox;
    group._flagTxt = flagTxt;
    group._cursorFontSize = fontSize;
    group._badgeOffsetX = badgeOffsetX;
    group._cursorLeftBase = badgeOffsetX > 0 ? left : (left - boxW);

    state.canvas.add(group);
    return group;
  }

  function removePlotCursors(plotId) {
    if (state.plotCursors[plotId]) {
      Object.values(state.plotCursors[plotId]).forEach(obj => {
        if (obj) state.canvas.remove(obj);
      });
      delete state.plotCursors[plotId];
    }
  }

  function removeAllPlotCursors() {
    Object.keys(state.plotCursors).forEach(pid => removePlotCursors(pid));
  }

  function handlePlotCursorMoving(cursorObj) {
    const plotId = cursorObj.targetPlotId;
    const plotW = state.canvas.getObjects().find(o => o.widgetId === plotId);
    if (!plotW || !plotW._currentLimits || !plotW.widgetConfig) return;

    const lim = plotW._currentLimits;
    const plotCfg = plotW.widgetConfig;
    const items = ensureCursorItems(plotCfg, lim);
    const item = items.find((it) => it.id === cursorObj.cursorId);
    if (!item) return;

    const plotAbsLeft = plotW.left + lim.padLeft;
    const plotAbsRight = plotAbsLeft + lim.plotW;
    const plotAbsTop = plotW.top + lim.padTop;
    const plotAbsBottom = plotAbsTop + lim.plotH;

    let newVal = item.value;
    if (cursorObj.cursorType === 'X') {
      if (cursorObj.left < plotAbsLeft) cursorObj.left = plotAbsLeft;
      if (cursorObj.left > plotAbsRight) cursorObj.left = plotAbsRight;
      cursorObj.top = cursorObj._cursorTopBase !== undefined ? cursorObj._cursorTopBase : (plotAbsTop - 18);

      const ratio = (cursorObj.left - plotAbsLeft) / lim.plotW;
      newVal = lim.isLogX
        ? Math.pow(10, lim.logXmin + ratio * lim.logXSpan)
        : lim.xmin + ratio * (lim.xmax - lim.xmin);
      item.value = newVal;
      if (item.id === 'x1') plotCfg.binding.cursors.x1 = newVal;
      if (item.id === 'x2') plotCfg.binding.cursors.x2 = newVal;
    } else if (cursorObj.cursorType === 'Y') {
      if (cursorObj.top < plotAbsTop) cursorObj.top = plotAbsTop;
      if (cursorObj.top > plotAbsBottom) cursorObj.top = plotAbsBottom;
      const boxW = cursorObj._flagBox ? cursorObj._flagBox.width : Math.max(28, String(item.label || item.id).length * 8 + 12);
      cursorObj.left = cursorObj._cursorLeftBase !== undefined ? cursorObj._cursorLeftBase : (plotAbsLeft - boxW);

      const ratio = (plotAbsBottom - cursorObj.top) / lim.plotH;
      newVal = lim.isLogY
        ? Math.pow(10, lim.logYmin + ratio * lim.logYSpan)
        : lim.ymin + ratio * (lim.ymax - lim.ymin);
      item.value = newVal;
      if (item.id === 'y1') plotCfg.binding.cursors.y1 = newVal;
      if (item.id === 'y2') plotCfg.binding.cursors.y2 = newVal;
    }

    const itemShowLabel = item.show_label !== undefined
      ? Boolean(item.show_label)
      : Boolean(plotCfg.binding?.show_cursor_labels);
    if (itemShowLabel && cursorObj._flagTxt && cursorObj._flagBox) {
      const rawLabel = String(item.label || item.id || cursorObj.cursorType);
      const shortLabel = rawLabel.split(/[:(]/)[0].trim();
      const unit = cursorObj.cursorType === 'X' ? (lim.xUnit || 'с') : (lim.yUnit || 'В');
      const formattedVal = (cursorObj.cursorType === 'X' && (unit === 'Гц' || unit === 'Hz'))
        ? formatFreq(newVal)
        : formatSi(newVal, unit);
      const displayLabel = /^\d/.test(shortLabel) ? shortLabel : `${shortLabel}: ${formattedVal}`;
      const fSize = cursorObj._cursorFontSize || 12;
      const newBoxW = Math.max(28, displayLabel.length * Math.round(fSize * 0.65) + 12);
      cursorObj._flagTxt.set('text', displayLabel);
      if (cursorObj.cursorType === 'X') {
        cursorObj._flagBox.set({ width: newBoxW, left: -newBoxW / 2 });
        cursorObj._flagTxt.set({ left: 0 });
      } else {
        const boxLeft = (cursorObj._badgeOffsetX || 0) > 0 ? cursorObj._badgeOffsetX : -newBoxW;
        cursorObj._flagBox.set({ width: newBoxW, left: boxLeft });
        cursorObj._flagTxt.set({ left: boxLeft + newBoxW / 2 });
      }
      cursorObj.dirty = true;
    }

    // Обновляем поле значения в инспекторе без перерисовки DOM списка
    const valInput = document.querySelector(`#plotCursorsList input[data-cursor-val-id="${item.id}"]`);
    if (valInput) {
      const unit = cursorObj.cursorType === 'X' ? (lim.xUnit || 'с') : (lim.yUnit || 'В');
      valInput.value = formatSi(newVal, unit);
    }

    state._isDraggingPlotCursor = true;
    try {
      updateAllCursorInfoWidgets(plotId);
    } finally {
      state._isDraggingPlotCursor = false;
    }
    state.canvas.requestRenderAll();
  }

  const MAX_EXACT_Y_CACHE = 256;

  function buildExactYKey(snapshotId, traceId, xVal) {
    return `${snapshotId || ''}|${traceId || ''}|${Number(xVal).toPrecision(12)}`;
  }

  function setExactYCacheEntry(key, value) {
    if (!state.cursorExactYCache) state.cursorExactYCache = {};
    if (!Object.prototype.hasOwnProperty.call(state.cursorExactYCache, key)) {
      const keys = Object.keys(state.cursorExactYCache);
      if (keys.length >= MAX_EXACT_Y_CACHE) {
        delete state.cursorExactYCache[keys[0]];
      }
    }
    state.cursorExactYCache[key] = value;
  }

  function resolveEffectiveCursorTrace(traceRef, targetPlot, plotObj, fallbackSnapshotId) {
    if (!traceRef) return null;
    const plotSnapId = targetPlot?.binding?.snapshot_id || fallbackSnapshotId;
    let resolved = ES.resolveTraceRef
      ? ES.resolveTraceRef(traceRef, plotSnapId)
      : null;
    if (!resolved?.trace) {
      const targetSnap = (plotSnapId && state.snapshots?.[plotSnapId]?.data) || state.snapshot;
      const found = findTrace(targetSnap, traceRef);
      if (found) {
        resolved = {
          snapshotId: plotSnapId || state.activeSnapshotId || '',
          traceId: found.trace_id || traceRef,
          trace: found,
        };
      }
    }
    if (!resolved?.trace) return null;

    const cached = ES.plot?.getCachedTraceForPlot
      ? ES.plot.getCachedTraceForPlot(traceRef, targetPlot, plotObj)
      : null;
    const effectiveTrace = cached || resolved.trace;
    return {
      snapshotId: resolved.snapshotId || plotSnapId || state.activeSnapshotId || '',
      traceId: resolved.traceId || traceRef,
      trace: resolved.trace,
      effectiveTrace,
    };
  }

  function requestExactYAtX(plotId, snapshotId, traceId, xVal, debounceMs = 0) {
    if (!window.pywebview?.api?.get_trace_y_at_x || !Number.isFinite(xVal)) return;
    if (!state.cursorExactYCache) state.cursorExactYCache = {};
    if (!state.cursorExactYInFlight) state.cursorExactYInFlight = {};
    if (!state._cursorExactTimers) state._cursorExactTimers = {};

    const key = buildExactYKey(snapshotId, traceId, xVal);
    if (
      Object.prototype.hasOwnProperty.call(state.cursorExactYCache, key) ||
      state.cursorExactYInFlight[key]
    ) {
      return;
    }

    const runFetch = () => {
      if (
        Object.prototype.hasOwnProperty.call(state.cursorExactYCache, key) ||
        state.cursorExactYInFlight[key]
      ) {
        return;
      }
      state.cursorExactYInFlight[key] = true;
      window.pywebview.api.get_trace_y_at_x(snapshotId || null, traceId, Number(xVal))
        .then((res) => {
          delete state.cursorExactYInFlight[key];
          if (res && res.success && (res.y === null || Number.isFinite(res.y))) {
            setExactYCacheEntry(key, res.y);
            updateAllCursorInfoWidgets(plotId);
          }
        })
        .catch(() => {
          delete state.cursorExactYInFlight[key];
        });
    };

    const timerKey = `${plotId || ''}|${snapshotId || ''}|${traceId || ''}`;
    if (state._cursorExactTimers[timerKey]) {
      clearTimeout(state._cursorExactTimers[timerKey]);
      delete state._cursorExactTimers[timerKey];
    }

    if (debounceMs > 0) {
      state._cursorExactTimers[timerKey] = setTimeout(() => {
        delete state._cursorExactTimers[timerKey];
        runFetch();
      }, debounceMs);
    } else {
      runFetch();
    }
  }

  function evaluateCursorYAtX(resolved, xVal, plotId, isDragging) {
    if (!resolved || !Number.isFinite(xVal)) return null;
    const key = buildExactYKey(resolved.snapshotId, resolved.traceId, xVal);
    if (state.cursorExactYCache && Object.prototype.hasOwnProperty.call(state.cursorExactYCache, key)) {
      return state.cursorExactYCache[key];
    }
    const approxY = getTraceYAtX(resolved.effectiveTrace, xVal);
    const needsExact = Boolean(resolved.trace?.is_decimated) && resolved.effectiveTrace?.is_decimated !== false;
    if (needsExact) {
      requestExactYAtX(plotId, resolved.snapshotId, resolved.traceId, xVal, isDragging ? 80 : 0);
    }
    return approxY;
  }

  function ensureReadableColor(hexColor, isLightBg, fallback = '#0F172A') {
    if (!isLightBg || !hexColor || typeof hexColor !== 'string') return hexColor || fallback;
    let hex = hexColor.trim();
    if (!hex.startsWith('#')) return hexColor;
    hex = hex.slice(1);
    if (hex.length === 3) {
      hex = hex.split('').map(c => c + c).join('');
    }
    if (hex.length !== 6) return hexColor;
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if ([r, g, b].some(Number.isNaN)) return hexColor;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (lum <= 0.36) return hexColor;
    const scale = 0.34 / lum;
    const nr = Math.max(0, Math.min(255, Math.round(r * scale)));
    const ng = Math.max(0, Math.min(255, Math.round(g * scale)));
    const nb = Math.max(0, Math.min(255, Math.round(b * scale)));
    return '#' + [nr, ng, nb].map(v => v.toString(16).padStart(2, '0')).join('');
  }

  function createCursorInfoWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const style = cfg.style || {};
    const infoFontSize = style.font_size || 16;
    const titleFontSize = style.title_font_size || 15;
    const fontFamily = style.font_family || 'Consolas, monospace';

    const bg = ES.widgets.createCardRect(cfg, pal);

    const titleStr = cfg.title || 'КУРСОРНЫЕ ИЗМЕРЕНИЯ';
    const title = new fabric.Text(titleStr, {
      left: 14, top: 12, fontSize: titleFontSize, fill: pal.text_primary,
      fontWeight: 'bold', fontFamily: 'Segoe UI, sans-serif',
    });

    let plotId = cfg.binding?.plot_id;
    let targetPlot = state.template?.widgets?.find(wItem => wItem.widget_id === plotId);
    if (!targetPlot) {
      targetPlot = state.template?.widgets?.find(wItem => wItem.widget_type === 'plot');
      if (targetPlot) {
        plotId = targetPlot.widget_id;
        cfg.binding = cfg.binding || {};
        cfg.binding.plot_id = plotId;
      }
    }

    const lines = [];

    if (targetPlot) {
      const plotSnapId = targetPlot.binding?.snapshot_id || cfg.binding?.snapshot_id;
      const tid = targetPlot.binding?.cursors?.source || targetPlot.binding?.trace_ids?.[0];
      const plotObj = state.canvas?.getObjects?.().find((o) => o.widgetId === targetPlot.widget_id);
      const isDragging = Boolean(state._isDraggingPlotCursor);
      const defaultResolved = tid ? resolveEffectiveCursorTrace(tid, targetPlot, plotObj, plotSnapId) : null;
      const trace = defaultResolved?.trace || null;
      const xUnit = trace?.x_unit || 'с';
      const yUnit = trace?.y_unit || 'В';

      const allItems = ensureCursorItems(targetPlot, plotObj?._currentLimits);
      const hasFilter = Array.isArray(cfg.binding?.cursor_ids);
      const enabledIds = hasFilter ? new Set(cfg.binding.cursor_ids) : null;

      const shownCursors = allItems.filter((it) => {
        if (it.visible === false) return false;
        if (enabledIds) return enabledIds.has(it.id);
        return true;
      });

      if (shownCursors.length > 0 || (Array.isArray(cfg.binding?.deltas) && cfg.binding.deltas.length > 0)) {
        const traceLabel = trace?.name || (tid ? String(tid).toUpperCase() : 'CH1');
        lines.push({ text: `Канал: ${traceLabel}`, color: trace?.color || pal.text_secondary });

        const resolveCursorTrace = (it) => {
          const src = it.source;
          if (!src) return { resolved: defaultResolved, trace, custom: false, label: '' };
          const customResolved = resolveEffectiveCursorTrace(src, targetPlot, plotObj, plotSnapId);
          const tr = customResolved?.trace || null;
          const lbl = tr?.name || String(src).toUpperCase();
          return { resolved: customResolved || defaultResolved, trace: tr || trace, custom: true, label: lbl };
        };

        shownCursors.forEach((it) => {
          const axis = (it.axis || 'X').toUpperCase();
          const cTr = resolveCursorTrace(it);
          const itemTrace = cTr.trace;
          const itemXUnit = itemTrace?.x_unit || xUnit;
          const itemYUnit = itemTrace?.y_unit || yUnit;
          const srcTag = cTr.custom ? ` [${cTr.label}]` : '';

          if (axis === 'X') {
            const yAt = cTr.resolved ? evaluateCursorYAtX(cTr.resolved, it.value, plotId, isDragging) : null;
            const yStr = yAt !== null ? ` (Y: ${formatSi(yAt, itemYUnit)})` : '';
            lines.push({
              text: `${it.label || it.id}${srcTag}: ${formatSi(it.value, itemXUnit)}${yStr}`,
              color: it.color || '#00FFFF',
            });
          } else {
            lines.push({
              text: `${it.label || it.id}${srcTag}: ${formatSi(it.value, itemYUnit)}`,
              color: it.color || '#FF00FF',
            });
          }
        });

        // Дельты между выбранными курсорами
        let deltas = Array.isArray(cfg.binding?.deltas) ? cfg.binding.deltas : null;
        if (!deltas && !hasFilter) {
          // Совместимость со старым режимом: автоматическая дельта между первыми двумя X и Y курсорами
          deltas = [];
          const xCurs = shownCursors.filter((c) => (c.axis || 'X').toUpperCase() === 'X');
          const yCurs = shownCursors.filter((c) => (c.axis || 'X').toUpperCase() === 'Y');
          if (xCurs.length >= 2) deltas.push({ cursor_a: xCurs[0].id, cursor_b: xCurs[1].id, auto: true });
          if (yCurs.length >= 2) deltas.push({ cursor_a: yCurs[0].id, cursor_b: yCurs[1].id, auto: true });
        }

        const isLightTheme = state.currentTheme === 'light' || state.currentTheme === 'print_bw';
        const dxColor = isLightTheme ? '#0369A1' : '#38BDF8';
        const dyColor = isLightTheme ? '#BE123C' : '#F43F5E';

        (deltas || []).forEach((d) => {
          const ca = allItems.find((c) => c.id === d.cursor_a);
          const cb = allItems.find((c) => c.id === d.cursor_b);
          if (!ca || !cb) return;
          const axA = (ca.axis || 'X').toUpperCase();
          const axB = (cb.axis || 'X').toUpperCase();

          const resA = resolveCursorTrace(ca).resolved;
          const resB = resolveCursorTrace(cb).resolved;
          const pairTag = d.auto ? '' : `(${cb.label || cb.id}-${ca.label || ca.id})`;
          if (axA === 'X' && axB === 'X') {
            const dx = Math.abs(cb.value - ca.value);
            lines.push({ text: `ΔX${pairTag}: ${formatSi(dx, xUnit)}`, color: dxColor });
            if (xUnit === 'с' || xUnit === 's') {
              lines.push({ text: `1/ΔX${pairTag}: ${dx > 0 ? formatFreq(1 / dx) : '-'}`, color: dxColor });
            }
            if (resA && resB) {
              const yA = evaluateCursorYAtX(resA, ca.value, plotId, isDragging);
              const yB = evaluateCursorYAtX(resB, cb.value, plotId, isDragging);
              if (yA !== null && yB !== null) {
                lines.push({ text: `ΔY${pairTag}: ${formatSi(Math.abs(yB - yA), yUnit)}`, color: dyColor });
              }
            }
          } else if (axA === 'Y' && axB === 'Y') {
            const dy = Math.abs(cb.value - ca.value);
            lines.push({ text: `ΔY${pairTag}: ${formatSi(dy, yUnit)}`, color: dyColor });
          } else {
            // Перекрёстная дельта X ↔ Y: расчёт по координате Y
            const yA = axA === 'Y' ? ca.value : (resA ? evaluateCursorYAtX(resA, ca.value, plotId, isDragging) : null);
            const yB = axB === 'Y' ? cb.value : (resB ? evaluateCursorYAtX(resB, cb.value, plotId, isDragging) : null);
            if (yA !== null && yB !== null) {
              const dy = Math.abs(yB - yA);
              lines.push({ text: `ΔY${pairTag}: ${formatSi(dy, yUnit)}`, color: dyColor });
            }
          }
        });
      }
    }

    if (lines.length === 0) {
      lines.push({ text: 'Курсоры не активны', color: pal.text_secondary || '#94A3B8' });
    }

    const isLightTheme = state.currentTheme === 'light' || state.currentTheme === 'print_bw';
    const elements = [bg, title];
    const lineSpacing = Math.round(infoFontSize * 1.5);
    let currTop = 14 + titleFontSize + 10;

    for (const item of lines) {
      const safeColor = ensureReadableColor(item.color, isLightTheme, pal.text_primary || '#0F172A');
      elements.push(new fabric.Text(item.text, {
        left: 16, top: currTop, fontSize: infoFontSize, fill: safeColor,
        fontFamily, fontWeight: 'bold',
      }));
      currTop += lineSpacing;
    }

    const finalH = Math.max(h, currTop + 14);
    bg.set('height', finalH);
    return new fabric.Group(elements, {
      left: x, top: y, width: w, height: finalH,
    });
  }

  function updateAllCursorInfoWidgets(plotId) {
    const infos = (state.template?.widgets || []).filter(w => {
      if (w.widget_type !== 'cursor_info') return false;
      return !w.binding?.plot_id || w.binding.plot_id === plotId;
    });
    infos.forEach(infoCfg => {
      ES.refreshWidget(infoCfg.widget_id, false);
    });
  }

  ES.cursors = {
    lineStyleToDashArray,
    ensureCursorItems,
    createPlotCursors,
    createSingleXCursor,
    createSingleYCursor,
    removePlotCursors,
    removeAllPlotCursors,
    handlePlotCursorMoving,
    createCursorInfoWidget,
    updateAllCursorInfoWidgets,
    resolveEffectiveCursorTrace,
    evaluateCursorYAtX,
  };
})();
