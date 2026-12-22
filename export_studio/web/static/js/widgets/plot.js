/**
 * Export Studio — Виджет графика (оси координат, сетка, шкалы, кривые и легенда)
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state } = ES;
  const { formatSi, calculateAutoYLimits } = ES.utils;

  function lineStyleToDashArray(lineStyle) {
    switch (lineStyle) {
      case 'dashed':
      case '--':
        return [8, 5];
      case 'dotted':
      case ':':
        return [2, 4];
      case 'dashdot':
      case '-.':
        return [10, 4, 2, 4];
      default:
        return null;
    }
  }

  const MAX_LOD_CACHE_ENTRIES = 64;

  function buildLodCacheKey(snapshotId, traceId, binding, lim, plotW) {
    const widthBucket = Math.max(400, Math.ceil((plotW || 800) / 200) * 200);
    const rangeKey = binding?.auto_x !== false ? 'auto' : `${lim.xmin}:${lim.xmax}`;
    return `${snapshotId || ''}|${traceId}|${rangeKey}|${widthBucket}|${lim.isLogX ? 1 : 0}|${lim.isLogY ? 1 : 0}`;
  }

  function setLodCacheEntry(key, value) {
    if (!state.traceLodCache) state.traceLodCache = {};
    if (!(key in state.traceLodCache)) {
      const keys = Object.keys(state.traceLodCache);
      if (keys.length >= MAX_LOD_CACHE_ENTRIES) {
        delete state.traceLodCache[keys[0]];
      }
    }
    state.traceLodCache[key] = value;
  }

  function needsServerLod(trace, binding, lim, plotW) {
    if (!trace || !trace.is_decimated || !window.pywebview?.api?.get_trace_lod) return false;
    if (lim.isLogX || lim.isLogY) return true;
    if ((plotW || 0) * 1.5 > 2200) return true;
    if (binding?.auto_x === false) {
      const bounds = ES.decimation?.computeTraceBounds?.(trace);
      if (bounds && bounds.xmin !== null && bounds.xmax !== null) {
        const fullSpan = bounds.xmax - bounds.xmin;
        const visSpan = lim.xmax - lim.xmin;
        if (fullSpan > 0 && (visSpan < fullSpan * 0.99 || lim.xmin > bounds.xmin || lim.xmax < bounds.xmax)) {
          return true;
        }
      } else {
        return true;
      }
    }
    return false;
  }

  function requestPlotLodIfNeeded(cfg, traceIds, lim, plotW) {
    if (!cfg || !window.pywebview?.api?.get_trace_lod) return;
    const binding = cfg.binding || {};
    const snapId = binding.snapshot_id;
    const hiddenSet = new Set(binding.hidden_trace_ids || []);
    const widthBucket = Math.max(400, Math.ceil((plotW || 800) / 200) * 200);
    if (!state.traceLodCache) state.traceLodCache = {};
    if (!state.traceLodInFlight) state.traceLodInFlight = {};

    for (const tid of traceIds) {
      if (hiddenSet.has(tid)) continue;
      const resolved = ES.resolveTraceRef
        ? ES.resolveTraceRef(tid, snapId)
        : { snapshotId: state.activeSnapshotId, traceId: tid, trace: state.snapshot?.traces?.[tid] };
      const trace = resolved?.trace;
      if (!needsServerLod(trace, binding, lim, plotW)) continue;

      const key = buildLodCacheKey(resolved.snapshotId, resolved.traceId || tid, binding, lim, plotW);
      if (state.traceLodCache[key] || state.traceLodInFlight[key]) continue;

      state.traceLodInFlight[key] = true;
      const reqXmin = binding.auto_x === false ? lim.xmin : null;
      const reqXmax = binding.auto_x === false ? lim.xmax : null;

      window.pywebview.api.get_trace_lod(
        resolved.snapshotId || null,
        resolved.traceId || tid,
        reqXmin,
        reqXmax,
        widthBucket,
        Boolean(lim.isLogX),
        Boolean(lim.isLogY)
      ).then((res) => {
        delete state.traceLodInFlight[key];
        if (res && res.success && Array.isArray(res.x_data) && Array.isArray(res.y_data)) {
          setLodCacheEntry(key, {
            x_data: res.x_data,
            y_data: res.y_data,
            is_decimated: Boolean(res.is_decimated),
            window_points_count: res.window_points_count,
            rendered_points_count: res.rendered_points_count,
          });
          const active = state.canvas?.getActiveObject?.();
          const isSelected = Boolean(active && active.widgetId === cfg.widget_id);
          if (state.template?.widgets?.some((w) => w.widget_id === cfg.widget_id)) {
            ES.inspector?.refreshWidget?.(cfg.widget_id, isSelected, { skipInspector: true });
            ES.cursors?.updateAllCursorInfoWidgets?.(cfg.widget_id);
          }
        }
      }).catch(() => {
        delete state.traceLodInFlight[key];
      });
    }
  }

  function computePlotLimits(binding, traceIds) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let posMinX = Infinity;
    let posMaxX = -Infinity;
    let posMinY = Infinity;
    let posMaxY = -Infinity;
    let firstTrace = null;
    const snapId = binding?.snapshot_id;
    const hiddenSet = new Set(binding?.hidden_trace_ids || []);

    for (const tid of traceIds) {
      if (hiddenSet.has(tid)) continue;
      const resolved = ES.resolveTraceRef ? ES.resolveTraceRef(tid, snapId) : { trace: state.snapshot?.traces?.[tid] };
      const tr = resolved?.trace;
      if (!tr || !tr.x_data || (tr.points_count ?? tr.x_data.length) === 0) continue;
      if (!firstTrace) firstTrace = tr;

      const b = ES.decimation?.computeTraceBounds
        ? ES.decimation.computeTraceBounds(tr)
        : null;
      if (!b) continue;

      if (b.xmin !== null && b.xmin < minX) minX = b.xmin;
      if (b.xmax !== null && b.xmax > maxX) maxX = b.xmax;
      if (b.ymin !== null && b.ymin < minY) minY = b.ymin;
      if (b.ymax !== null && b.ymax > maxY) maxY = b.ymax;
      if (b.pos_xmin !== null && b.pos_xmin < posMinX) posMinX = b.pos_xmin;
      if (b.pos_xmax !== null && b.pos_xmax > posMaxX) posMaxX = b.pos_xmax;
      if (b.pos_ymin !== null && b.pos_ymin < posMinY) posMinY = b.pos_ymin;
      if (b.pos_ymax !== null && b.pos_ymax > posMaxY) posMaxY = b.pos_ymax;
    }

    const isLogX = !!binding.log_x;
    const isLogY = !!binding.log_y;

    const dataXmin = isLogX
      ? (posMinX !== Infinity ? posMinX : 1e-3)
      : (minX !== Infinity ? minX : 0);
    const dataXmax = isLogX
      ? (posMaxX !== -Infinity ? posMaxX : 1.0)
      : (maxX !== -Infinity ? maxX : 0.003);
    const dataYmin = isLogY
      ? (posMinY !== Infinity ? posMinY : 1e-3)
      : (minY !== Infinity ? minY : -2.5);
    const dataYmax = isLogY
      ? (posMaxY !== -Infinity ? posMaxY : 1.0)
      : (maxY !== -Infinity ? maxY : 2.5);

    const autoX = binding.auto_x !== false;
    const autoY = binding.auto_y !== false;

    let xmin = autoX ? dataXmin : (binding.xmin !== undefined ? binding.xmin : dataXmin);
    let xmax = autoX ? dataXmax : (binding.xmax !== undefined ? binding.xmax : dataXmax);

    let ymin, ymax, stepY;
    if (!isLogY && autoY) {
      const autoLim = calculateAutoYLimits(dataYmin, dataYmax);
      ymin = autoLim.ymin;
      ymax = autoLim.ymax;
      stepY = autoLim.step;
    } else {
      ymin = binding.ymin !== undefined ? binding.ymin : dataYmin;
      ymax = binding.ymax !== undefined ? binding.ymax : dataYmax;
      if (isLogY) {
        if (ymin <= 0) ymin = 1e-12;
        if (ymax <= ymin) ymax = ymin * 10;
      }
      stepY = (ymax - ymin) / 8 || 1;
    }

    if (isLogX) {
      if (xmin <= 0) xmin = 1e-12;
      if (xmax <= xmin) xmax = xmin * 10;
    }
    if (isLogY) {
      if (ymin <= 0) ymin = 1e-12;
      if (ymax <= ymin) ymax = ymin * 10;
    }

    const xSpan = (xmax - xmin) || 1e-9;
    const ySpan = (ymax - ymin) || 1e-9;

    const logXmin = isLogX ? Math.log10(xmin) : 0;
    const logXmax = isLogX ? Math.log10(xmax) : 0;
    const logXSpan = (logXmax - logXmin) || 1e-6;

    const logYmin = isLogY ? Math.log10(ymin) : 0;
    const logYmax = isLogY ? Math.log10(ymax) : 0;
    const logYSpan = (logYmax - logYmin) || 1e-6;

    return {
      firstTrace,
      xmin, xmax, ymin, ymax, xSpan, ySpan, stepY,
      isLogX, isLogY,
      logXmin, logXmax, logXSpan,
      logYmin, logYmax, logYSpan,
      xUnit: firstTrace?.x_unit || 'с',
      yUnit: firstTrace?.y_unit || 'В',
      xLabel: firstTrace?.x_label || 'Время',
      yLabel: firstTrace?.y_label || 'Напряжение',
    };
  }

  function drawPlotXAxis(elements, lim, geom, pal, fontCfg) {
    const { padLeft, padTop, plotW, plotH } = geom;
    const { axisFontSize, fontFamily, axisFontWeight } = fontCfg;

    if (lim.isLogX) {
      const startDec = Math.floor(lim.logXmin);
      const endDec = Math.ceil(lim.logXmax);
      for (let d = startDec; d <= endDec; d++) {
        for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
          const valX = m * Math.pow(10, d);
          if (valX < lim.xmin || valX > lim.xmax) continue;
          const frac = (Math.log10(valX) - lim.logXmin) / lim.logXSpan;
          const gx = Math.round(padLeft + frac * plotW);
          const isMajor = (m === 1);

          if (isMajor || m === 2 || m === 5) {
            elements.push(new fabric.Line([gx, padTop, gx, padTop + plotH], {
              stroke: isMajor ? pal.axis_line : pal.grid_minor,
              strokeWidth: isMajor ? 1.0 : 0.6,
              strokeDashArray: isMajor ? null : [2, 2],
              selectable: false,
            }));
          }

          if (isMajor) {
            elements.push(new fabric.Line([gx, padTop + plotH, gx, padTop + plotH + 5], {
              stroke: pal.axis_line, strokeWidth: 1.2, selectable: false,
            }));
            elements.push(new fabric.Text(formatSi(valX, lim.xUnit, 1), {
              left: gx, top: Math.round(padTop + plotH + 8),
              fontSize: axisFontSize, originX: 'center', fill: pal.text_secondary,
              fontFamily, fontWeight: axisFontWeight, selectable: false,
            }));
          }
        }
      }
      return;
    }

    const divX = 10;
    for (let i = 0; i <= divX; i++) {
      const gx = Math.round(padLeft + (plotW / divX) * i);
      const isCenter = (i === 5);

      elements.push(new fabric.Line([gx, padTop, gx, padTop + plotH], {
        stroke: isCenter ? pal.axis_line : pal.grid_minor,
        strokeWidth: isCenter ? 1.2 : 0.7,
        selectable: false,
      }));

      elements.push(new fabric.Line([gx, padTop + plotH, gx, padTop + plotH + 5], {
        stroke: pal.axis_line, strokeWidth: 1.2, selectable: false,
      }));

      const valX = lim.xmin + (i / divX) * lim.xSpan;
      const lblXStr = i === 0 ? '0' : formatSi(valX, lim.xUnit, 1);
      elements.push(new fabric.Text(lblXStr, {
        left: gx, top: Math.round(padTop + plotH + 8),
        fontSize: axisFontSize, originX: 'center', fill: pal.text_secondary,
        fontFamily, fontWeight: axisFontWeight, selectable: false,
      }));
    }
  }

  function drawPlotYAxis(elements, lim, geom, pal, fontCfg) {
    const { padLeft, padTop, plotW, plotH } = geom;
    const { axisFontSize, fontFamily, axisFontWeight } = fontCfg;

    if (lim.isLogY) {
      const startDec = Math.floor(lim.logYmin);
      const endDec = Math.ceil(lim.logYmax);
      for (let d = startDec; d <= endDec; d++) {
        for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
          const valY = m * Math.pow(10, d);
          if (valY < lim.ymin || valY > lim.ymax) continue;
          const frac = (Math.log10(valY) - lim.logYmin) / lim.logYSpan;
          const gy = Math.round(padTop + plotH - frac * plotH);
          const isMajor = (m === 1);

          if (isMajor || m === 2 || m === 5) {
            elements.push(new fabric.Line([padLeft, gy, padLeft + plotW, gy], {
              stroke: isMajor ? pal.axis_line : pal.grid_minor,
              strokeWidth: isMajor ? 1.0 : 0.6,
              strokeDashArray: isMajor ? null : [2, 2],
              selectable: false,
            }));
          }

          if (isMajor) {
            elements.push(new fabric.Line([padLeft - 5, gy, padLeft, gy], {
              stroke: pal.axis_line, strokeWidth: 1.2, selectable: false,
            }));
            elements.push(new fabric.Text(formatSi(valY, lim.yUnit, 1), {
              left: Math.round(padLeft - 8), top: gy,
              fontSize: axisFontSize, originX: 'right', originY: 'center', fill: pal.text_secondary,
              fontFamily, fontWeight: axisFontWeight, selectable: false,
            }));
          }
        }
      }
      return;
    }

    const divY = Math.max(1, Math.min(20, Math.round((lim.ymax - lim.ymin) / lim.stepY)));
    for (let j = 0; j <= divY; j++) {
      const gy = Math.round(padTop + (plotH / divY) * j);
      const valY = lim.ymax - (j / divY) * lim.ySpan;
      const isCenter = Math.abs(valY) < 1e-6 || (lim.ymin >= 0 && j === divY) || (lim.ymax <= 0 && j === 0);

      elements.push(new fabric.Line([padLeft, gy, padLeft + plotW, gy], {
        stroke: isCenter ? pal.axis_line : pal.grid_minor,
        strokeWidth: isCenter ? 1.2 : 0.7,
        selectable: false,
      }));

      elements.push(new fabric.Line([padLeft - 5, gy, padLeft, gy], {
        stroke: pal.axis_line, strokeWidth: 1.2, selectable: false,
      }));

      const isIntVal = Math.abs(valY - Math.round(valY)) < 1e-5;
      const decimals = (lim.stepY >= 1 && isIntVal) ? 0 : (lim.stepY >= 0.1 ? 1 : 2);
      elements.push(new fabric.Text(formatSi(valY, lim.yUnit, decimals), {
        left: Math.round(padLeft - 8), top: gy,
        fontSize: axisFontSize, originX: 'right', originY: 'center', fill: pal.text_secondary,
        fontFamily, fontWeight: axisFontWeight, selectable: false,
      }));
    }
  }

  function clipSegment(x0, y0, x1, y1, xmin, ymin, xmax, ymax) {
    let t0 = 0;
    let t1 = 1;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const p = [-dx, dx, -dy, dy];
    const q = [x0 - xmin, xmax - x0, y0 - ymin, ymax - y0];

    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return null;
      } else {
        const t = q[i] / p[i];
        if (p[i] < 0) {
          if (t > t1) return null;
          if (t > t0) t0 = t;
        } else {
          if (t < t0) return null;
          if (t < t1) t1 = t;
        }
      }
    }
    return [
      x0 + t0 * dx,
      y0 + t0 * dy,
      x0 + t1 * dx,
      y0 + t1 * dy,
    ];
  }

  function drawPlotTracesAndLegend(elements, traceIds, lim, geom, pal, fontCfg, binding) {
    const { padLeft, padTop, plotW, plotH } = geom;
    const { axisFontSize, fontFamily } = fontCfg;
    const snapId = binding?.snapshot_id;
    const hiddenSet = new Set(binding?.hidden_trace_ids || []);
    const traceStyles = binding?.trace_styles || {};

    let colorIdx = 0;
    const legendItems = [];

    for (const tid of traceIds) {
      if (hiddenSet.has(tid)) continue;
      const resolved = ES.resolveTraceRef
        ? ES.resolveTraceRef(tid, snapId)
        : { trace: state.snapshot?.traces?.[tid], isExternal: false, snapshotName: '' };
      const trace = resolved?.trace;
      if (!trace || !trace.x_data || trace.x_data.length === 0) continue;

      const customStyle = traceStyles[tid] || {};
      const tColor = customStyle.color || trace.color || pal.trace_colors[colorIdx % pal.trace_colors.length];
      const tDash = lineStyleToDashArray(customStyle.line_style || trace.line_style);
      colorIdx++;
      const baseName = trace.name || resolved.traceId || tid;
      const legendName = resolved.isExternal && resolved.snapshotName
        ? `${baseName} [${resolved.snapshotName}]`
        : baseName;
      legendItems.push({ name: legendName, color: tColor, dash: tDash });

      const lodKey = buildLodCacheKey(resolved.snapshotId, resolved.traceId || tid, binding, lim, plotW);
      const lodEntry = needsServerLod(trace, binding, lim, plotW) ? state.traceLodCache?.[lodKey] : null;
      const rawX = lodEntry ? lodEntry.x_data : trace.x_data;
      const rawY = lodEntry ? lodEntry.y_data : trace.y_data;

      const targetBuckets = Math.max(600, Math.min(4000, Math.ceil(plotW * 1.5)));
      const dec = ES.decimation?.decimateM4
        ? ES.decimation.decimateM4(rawX, rawY, {
            targetBuckets,
            xmin: lim.xmin,
            xmax: lim.xmax,
            logX: lim.isLogX,
            logY: lim.isLogY,
          })
        : { x: rawX, y: rawY };

      const pathCmds = [];
      const xArr = dec.x;
      const yArr = dec.y;
      const clipXMin = padLeft;
      const clipXMax = padLeft + plotW;
      const clipYMin = padTop;
      const clipYMax = padTop + plotH;

      let prevPx = null;
      let prevPy = null;
      let lastEndX = null;
      let lastEndY = null;

      for (let i = 0; i < xArr.length; i++) {
        const curX = xArr[i];
        const curY = yArr[i];
        if (
          curX === null || curY === null ||
          curX === undefined || curY === undefined ||
          !Number.isFinite(curX) || !Number.isFinite(curY)
        ) {
          prevPx = null;
          prevPy = null;
          continue;
        }
        if (lim.isLogX && curX <= 0) {
          prevPx = null;
          prevPy = null;
          continue;
        }
        if (lim.isLogY && curY <= 0) {
          prevPx = null;
          prevPy = null;
          continue;
        }

        const px = lim.isLogX
          ? padLeft + ((Math.log10(curX) - lim.logXmin) / lim.logXSpan) * plotW
          : padLeft + ((curX - lim.xmin) / lim.xSpan) * plotW;
        const py = lim.isLogY
          ? padTop + plotH - ((Math.log10(curY) - lim.logYmin) / lim.logYSpan) * plotH
          : padTop + plotH - ((curY - lim.ymin) / lim.ySpan) * plotH;

        if (!Number.isFinite(px) || !Number.isFinite(py)) {
          prevPx = null;
          prevPy = null;
          continue;
        }

        if (prevPx !== null && prevPy !== null) {
          const seg = clipSegment(prevPx, prevPy, px, py, clipXMin, clipYMin, clipXMax, clipYMax);
          if (seg) {
            const [sx0, sy0, sx1, sy1] = seg;
            if (
              lastEndX === null ||
              Math.abs(sx0 - lastEndX) > 0.01 ||
              Math.abs(sy0 - lastEndY) > 0.01
            ) {
              pathCmds.push(['M', sx0, sy0]);
            }
            pathCmds.push(['L', sx1, sy1]);
            lastEndX = sx1;
            lastEndY = sy1;
          }
        }
        prevPx = px;
        prevPy = py;
      }

      if (pathCmds.length > 1) {
        elements.push(new fabric.Path(pathCmds, {
          fill: '',
          stroke: tColor,
          strokeWidth: 2,
          strokeDashArray: tDash,
          strokeLineJoin: 'round',
          selectable: false,
        }));
      }
    }

    // Легенда в правом верхнем углу внутри области графика (как при экспорте)
    if (legendItems.length > 0) {
      const legFontSize = Math.max(11, Math.min(14, axisFontSize));
      const rowH = Math.round(legFontSize * 1.65);
      const swatchW = 24;
      const padX = 10;
      const padY = 8;
      const maxChars = Math.max(...legendItems.map((it) => it.name.length));
      const boxW = Math.min(plotW - 24, Math.max(140, Math.round(padX * 2 + swatchW + 10 + maxChars * legFontSize * 0.62)));
      const boxH = padY * 2 + legendItems.length * rowH;
      const boxX = Math.round(padLeft + plotW - boxW - 12);
      const boxY = Math.round(padTop + 12);

      elements.push(new fabric.Rect({
        left: boxX,
        top: boxY,
        width: boxW,
        height: boxH,
        fill: pal.bg_card || '#18181B',
        stroke: pal.border_card || '#27272A',
        strokeWidth: 1,
        rx: 4,
        ry: 4,
        opacity: 0.92,
        selectable: false,
      }));

      legendItems.forEach((it, idx) => {
        const cy = Math.round(boxY + padY + idx * rowH + rowH / 2);
        elements.push(new fabric.Line([boxX + padX, cy, boxX + padX + swatchW, cy], {
          stroke: it.color,
          strokeWidth: 2.5,
          strokeDashArray: it.dash || null,
          selectable: false,
        }));
        elements.push(new fabric.Text(it.name, {
          left: boxX + padX + swatchW + 8,
          top: cy,
          originY: 'center',
          fontSize: legFontSize,
          fill: pal.text_primary || '#F8FAFC',
          fontFamily,
          selectable: false,
        }));
      });
    }
  }

  function createPlotWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const binding = cfg.binding || {};
    const style = cfg.style || {};
    const traceIds = binding.trace_ids || [];

    const cardRect = ES.widgets.createCardRect(cfg, pal);
    const elements = [cardRect];

    const axisFontSize = style.axis_font_size || 14;
    const titleFontSize = style.title_font_size || 18;
    const fontFamily = style.font_family || 'Segoe UI, Consolas, sans-serif';
    const axisFontWeight = style.axis_bold !== false ? 'bold' : 'normal';
    const axisNameFontSize = Math.max(12, Math.round(axisFontSize * 1.05));
    const fontCfg = { axisFontSize, titleFontSize, fontFamily, axisFontWeight, axisNameFontSize };

    const titleText = cfg.title || '';
    if (titleText) {
      const titleAlign = style.title_align || 'center';
      let titleLeft = 16;
      let titleOriginX = 'left';
      if (titleAlign === 'center') {
        titleLeft = Math.round(w / 2);
        titleOriginX = 'center';
      } else if (titleAlign === 'right') {
        titleLeft = Math.round(w - 16);
        titleOriginX = 'right';
      }
      elements.push(new fabric.Text(titleText, {
        left: titleLeft, top: 12, originX: titleOriginX,
        fontSize: titleFontSize, fill: pal.text_primary,
        fontFamily, fontWeight: 'bold', selectable: false,
      }));
    }

    const padTop = titleText ? Math.max(42, titleFontSize + 22) : 34;
    const padBottom = Math.max(54, axisFontSize * 2 + 24);
    const padLeft = Math.max(78, axisFontSize * 4 + 20);
    const padRight = 24;

    const plotW = Math.max(50, w - padLeft - padRight);
    const plotH = Math.max(50, h - padTop - padBottom);
    const geom = { padLeft, padTop, padRight, padBottom, plotW, plotH };

    elements.push(new fabric.Rect({
      left: padLeft, top: padTop, width: plotW, height: plotH,
      fill: style.plot_bg || pal.plot_bg || '#0A0A0C', stroke: pal.axis_line, strokeWidth: 1.2,
      selectable: false,
    }));

    const lim = computePlotLimits(binding, traceIds);

    drawPlotXAxis(elements, lim, geom, pal, fontCfg);
    drawPlotYAxis(elements, lim, geom, pal, fontCfg);

    elements.push(new fabric.Text(`${lim.xLabel} [${lim.xUnit}]`, {
      left: Math.round(padLeft + plotW / 2), top: Math.round(padTop + plotH + axisFontSize + 14),
      fontSize: axisNameFontSize, originX: 'center', fill: pal.text_secondary,
      fontFamily, fontWeight: 'bold', selectable: false,
    }));

    elements.push(new fabric.Text(`${lim.yLabel} [${lim.yUnit}]`, {
      left: Math.round(padLeft + 6), top: Math.round(padTop - axisNameFontSize - 8),
      fontSize: axisNameFontSize, fill: pal.text_secondary,
      fontFamily, fontWeight: 'bold', selectable: false,
    }));

    drawPlotTracesAndLegend(elements, traceIds, lim, geom, pal, fontCfg, binding);
    requestPlotLodIfNeeded(cfg, traceIds, lim, plotW);

    const group = new fabric.Group(elements, {
      left: x, top: y, width: w, height: h,
    });

    group._currentLimits = {
      xmin: lim.xmin, xmax: lim.xmax, ymin: lim.ymin, ymax: lim.ymax,
      xSpan: lim.xSpan, ySpan: lim.ySpan, stepY: lim.stepY,
      isLogX: lim.isLogX, isLogY: lim.isLogY,
      logXmin: lim.logXmin, logXmax: lim.logXmax, logXSpan: lim.logXSpan,
      logYmin: lim.logYmin, logYmax: lim.logYmax, logYSpan: lim.logYSpan,
      padLeft, padTop, plotW, plotH,
      xUnit: lim.xUnit, yUnit: lim.yUnit,
    };

    return group;
  }

  function getCachedTraceForPlot(traceRef, plotCfg, plotObj) {
    const binding = plotCfg?.binding || {};
    const snapId = binding.snapshot_id;
    const resolved = ES.resolveTraceRef
      ? ES.resolveTraceRef(traceRef, snapId)
      : { snapshotId: state.activeSnapshotId, traceId: traceRef, trace: state.snapshot?.traces?.[traceRef] };
    const baseTrace = resolved?.trace;
    if (!baseTrace) return null;

    const lim = plotObj?._currentLimits || computePlotLimits(binding, binding.trace_ids || []);
    if (!lim) return baseTrace;

    const rectW = Array.isArray(plotCfg?.rect) ? plotCfg.rect[2] : 800;
    const style = plotCfg?.style || {};
    const axisFontSize = style.axis_font_size || 14;
    const padLeft = Math.max(78, axisFontSize * 4 + 20);
    const plotW = plotObj?._currentLimits?.plotW || Math.max(50, rectW - padLeft - 24);

    const lodKey = buildLodCacheKey(resolved.snapshotId, resolved.traceId || traceRef, binding, lim, plotW);
    const lod = state.traceLodCache?.[lodKey];
    if (lod && Array.isArray(lod.x_data) && Array.isArray(lod.y_data)) {
      return {
        ...baseTrace,
        x_data: lod.x_data,
        y_data: lod.y_data,
        is_decimated: Boolean(lod.is_decimated),
      };
    }
    return baseTrace;
  }

  ES.plot = {
    computePlotLimits,
    buildLodCacheKey,
    getCachedTraceForPlot,
    drawPlotXAxis,
    drawPlotYAxis,
    drawPlotTracesAndLegend,
    createPlotWidget,
  };
})();
