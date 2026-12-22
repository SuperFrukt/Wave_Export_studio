/**
 * Export Studio — Рендеринг шаблона на Fabric.js и базовых виджетов (text, metrics_table, math)
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state, getPalette } = ES;
  const { replacePlaceholders } = ES.utils;

  const VARIABLE_LABELS_RU = {
    'device.vendor': 'Производитель',
    'device.model': 'Модель прибора',
    'device.serial': 'Серийный №',
    'device.firmware': 'Прошивка',
    'session.title': 'Протокол',
    'session.operator': 'Оператор',
    'session.dut': 'Объект (DUT)',
    'session.notes': 'Примечание',
    'timestamp': 'Время снимка',
    'date': 'Дата',
  };

  function hexToRgba(hexColor, alpha) {
    const a = Math.max(0, Math.min(1, Number(alpha)));
    if (!hexColor || typeof hexColor !== 'string') return `rgba(26, 26, 30, ${a})`;
    let hex = hexColor.trim();
    if (!hex.startsWith('#')) return hexColor;
    hex = hex.slice(1);
    if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
    if (hex.length !== 6) return hexColor;
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if ([r, g, b].some(Number.isNaN)) return hexColor;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  function borderStyleToDashArray(borderStyle) {
    switch (borderStyle) {
      case 'dashed':
      case '--':
        return [8, 5];
      case 'dotted':
      case ':':
        return [2, 4];
      case 'dashdot':
      case '-.':
        return [10, 4, 2, 4];
      case 'solid':
      case '-':
      default:
        return null;
    }
  }

  function resolveCardStyle(cfg, pal) {
    const style = cfg?.style || {};
    const defaultCard = cfg?.widget_type !== 'text';
    const showCard = style.show_card !== undefined ? Boolean(style.show_card) : defaultCard;
    const bgEnabled = style.show_bg !== undefined ? Boolean(style.show_bg) : showCard;
    const borderEnabled = style.show_border !== undefined
      ? Boolean(style.show_border)
      : (showCard && (style.border_width === undefined || Number(style.border_width) > 0));
    const bgOpacity = style.bg_opacity !== undefined
      ? Math.max(0, Math.min(1, Number(style.bg_opacity)))
      : (bgEnabled ? 1.0 : 0.0);
    const bgColor = style.bg_color || pal?.bg_card || '#1A1A1E';
    const borderColor = style.border_color || pal?.border_card || '#2E2E36';
    const borderWidth = borderEnabled ? Math.max(0, Number(style.border_width ?? 1)) : 0;
    const borderStyle = style.border_style || 'solid';
    const cornerRadius = style.corner_radius !== undefined ? Number(style.corner_radius) : 6;
    return {
      bgEnabled,
      borderEnabled,
      bgOpacity,
      bgColor,
      borderColor,
      borderWidth,
      borderStyle,
      cornerRadius,
    };
  }

  function createCardRect(cfg, pal, overrideH) {
    const [, , w, h] = cfg.rect;
    const cs = resolveCardStyle(cfg, pal);
    const fill = (cs.bgEnabled && cs.bgOpacity > 0)
      ? (cs.bgOpacity < 1 ? hexToRgba(cs.bgColor, cs.bgOpacity) : cs.bgColor)
      : 'transparent';
    const stroke = (cs.borderEnabled && cs.borderWidth > 0) ? cs.borderColor : null;
    const strokeWidth = (cs.borderEnabled && cs.borderWidth > 0) ? cs.borderWidth : 0;
    return new fabric.Rect({
      left: 0,
      top: 0,
      width: w,
      height: overrideH !== undefined ? overrideH : h,
      fill,
      stroke,
      strokeWidth,
      strokeDashArray: stroke ? borderStyleToDashArray(cs.borderStyle) : null,
      rx: cs.cornerRadius,
      ry: cs.cornerRadius,
      selectable: false,
    });
  }

  function applyTemplateToCanvas(template) {
    state.template = template;
    const canvasCfg = template.canvas || { width: 1920, height: 1080, theme: 'dark' };
    state.currentTheme = canvasCfg.theme || 'dark';
    state.gridSnap = canvasCfg.grid_snap !== false;
    state.gridSize = canvasCfg.grid_size || 20;

    const pal = getPalette(state.currentTheme);
    ES.updateCanvasDimensions(canvasCfg.width, canvasCfg.height);
    ES.viewport.updateGridDisplay();

    ES.cursors.removeAllPlotCursors();
    state.canvas.clear();
    state.canvas.backgroundColor = pal.bg_canvas;

    const sorted = [...(template.widgets || [])].sort((a, b) => (a.z_order || 0) - (b.z_order || 0));
    for (const w of sorted) {
      if (w.visible !== false) {
        createFabricWidget(w);
      }
    }

    state.canvas.renderAll();
    ES.updateThemeSelectorUI();
  }

  function createFabricWidget(widgetConfig) {
    const pal = getPalette(state.currentTheme);
    const [x, y, w, h] = widgetConfig.rect;
    let fabricObj = null;

    switch (widgetConfig.widget_type) {
      case 'text':
        fabricObj = createTextWidget(widgetConfig, pal);
        break;
      case 'math':
        fabricObj = createMathWidget(widgetConfig, pal);
        break;
      case 'plot':
        fabricObj = ES.plot.createPlotWidget(widgetConfig, pal);
        break;
      case 'metrics_table':
        fabricObj = createMetricsTableWidget(widgetConfig, pal);
        break;
      case 'cursor_info':
        fabricObj = ES.cursors.createCursorInfoWidget(widgetConfig, pal);
        break;
      default:
        fabricObj = createCardRect(widgetConfig, pal);
        fabricObj.set({ left: x, top: y });
        break;
    }

    if (fabricObj) {
      fabricObj.widgetId = widgetConfig.widget_id;
      fabricObj.widgetType = widgetConfig.widget_type;
      fabricObj.widgetConfig = widgetConfig;
      fabricObj._prevLeft = x;
      fabricObj._prevTop = y;

      if (widgetConfig.locked) {
        fabricObj.set({
          lockMovementX: true,
          lockMovementY: true,
          lockScalingX: true,
          lockScalingY: true,
          lockRotation: true,
          hasControls: false,
          hoverCursor: 'not-allowed',
        });
      }

      state.canvas.add(fabricObj);

      if (widgetConfig.widget_type === 'plot') {
        ES.cursors.createPlotCursors(widgetConfig, fabricObj, pal);
      }
    }
  }

  function createTextWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const style = cfg.style || {};
    const rawText = cfg.binding?.template_string ?? style.text ?? 'Новый текст';
    const snap = ES.getWidgetSnapshot ? ES.getWidgetSnapshot(cfg) : state.snapshot;
    const displayText = replacePlaceholders(rawText, snap);
    const cs = resolveCardStyle(cfg, pal);
    const hasCard = (cs.bgEnabled && cs.bgOpacity > 0) || (cs.borderEnabled && cs.borderWidth > 0);

    if (hasCard) {
      const pad = Number(style.pad ?? 8);
      const textbox = new fabric.Textbox(displayText, {
        left: pad,
        top: pad,
        width: Math.max(20, w - 2 * pad),
        fontSize: style.font_size || 18,
        fill: style.text_color || pal.text_primary,
        fontFamily: style.font_family || 'Segoe UI',
        fontWeight: style.font_weight || 'normal',
        fontStyle: style.font_style || 'normal',
        textAlign: style.alignment || style.align || 'left',
        splitByGrapheme: false,
        selectable: false,
      });
      const boxH = Math.max(h || 40, Math.ceil((textbox.height || 24) + 2 * pad));
      const bg = createCardRect(cfg, pal, boxH);
      return new fabric.Group([bg, textbox], { left: x, top: y, width: w, height: boxH });
    }

    const textbox = new fabric.Textbox(displayText, {
      left: x, top: y, width: w,
      fontSize: style.font_size || 18,
      fill: style.text_color || pal.text_primary,
      fontFamily: style.font_family || 'Segoe UI',
      fontWeight: style.font_weight || 'normal',
      fontStyle: style.font_style || 'normal',
      textAlign: style.alignment || style.align || 'left',
      splitByGrapheme: false,
      editable: true,
    });

    textbox.on('changed', () => {
      cfg.style = cfg.style || {};
      cfg.style.text = textbox.text;
      cfg.binding = cfg.binding || {};
      cfg.binding.template_string = textbox.text;
      ES.saveUndoState();
    });

    return textbox;
  }

  function resolveMetricsTableRows(cfg) {
    const hasExplicitFields = Array.isArray(cfg.binding?.fields);
    const fields = hasExplicitFields ? cfg.binding.fields : [];
    const snap = ES.getWidgetSnapshot ? ES.getWidgetSnapshot(cfg) : state.snapshot;
    const metrics = snap?.metrics || {};
    const vars = snap?.variables || {};
    const rows = [];

    if (hasExplicitFields) {
      for (const key of fields) {
        if (metrics[key]) {
          const m = metrics[key];
          const lbl = m.channel_or_source ? `${m.title} (${m.channel_or_source})` : m.title;
          rows.push({ key, label: lbl, value: m.formatted_value });
        } else if (vars[key] !== undefined) {
          rows.push({ key, label: VARIABLE_LABELS_RU[key] || key, value: String(vars[key]) });
        }
      }
    } else {
      for (const [key, m] of Object.entries(metrics)) {
        const lbl = m.channel_or_source ? `${m.title} (${m.channel_or_source})` : m.title;
        rows.push({ key, label: lbl, value: m.formatted_value });
      }
    }
    return rows;
  }

  function createMetricsTableWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const style = cfg.style || {};
    const pad = style.pad || 12;
    const fontSize = style.font_size || 14;
    const titleFontSize = style.title_font_size || 15;
    const fontFamily = style.font_family || 'Segoe UI';

    const bg = createCardRect(cfg, pal);
    const elements = [bg];

    let currY = pad;
    if (cfg.title) {
      elements.push(new fabric.Text(cfg.title, {
        left: pad + 2, top: currY, fontSize: titleFontSize,
        fontFamily, fontWeight: 'bold', fill: pal.text_secondary,
        selectable: false,
      }));
      currY += titleFontSize + 10;
    }

    const rows = resolveMetricsTableRows(cfg);
    const headerH = Math.max(24, Math.round(fontSize * 1.9));
    const rowH = Math.max(22, Math.round(fontSize * 1.75));
    const innerW = Math.max(40, w - 2 * pad);

    if (rows.length === 0) {
      elements.push(new fabric.Text('Нет выбранных полей (выберите в инспекторе справа)', {
        left: pad + 4, top: currY + 8, fontSize,
        fontFamily, fill: pal.text_secondary, selectable: false,
      }));
      return new fabric.Group(elements, { left: x, top: y, width: w, height: h });
    }

    elements.push(new fabric.Rect({
      left: pad, top: currY, width: innerW, height: headerH,
      fill: pal.grid_major || '#1E293B', rx: 3, ry: 3, selectable: false,
    }));
    elements.push(new fabric.Text('Параметр', {
      left: pad + 8, top: currY + Math.round((headerH - fontSize) / 2),
      fontSize, fontFamily, fontWeight: 'bold',
      fill: pal.text_primary, selectable: false,
    }));
    elements.push(new fabric.Text('Значение', {
      left: pad + innerW - 8, top: currY + Math.round((headerH - fontSize) / 2),
      originX: 'right', fontSize, fontFamily, fontWeight: 'bold',
      fill: pal.text_primary, selectable: false,
    }));
    currY += headerH + 2;

    const valColor = state.currentTheme === 'dark' ? '#00E5FF' : pal.text_primary;
    rows.forEach((row, idx) => {
      if (currY + rowH > h - pad) return;
      if (idx % 2 === 1) {
        elements.push(new fabric.Rect({
          left: pad, top: currY, width: innerW, height: rowH,
          fill: 'rgba(148, 163, 184, 0.08)', selectable: false,
        }));
      }
      const textTop = currY + Math.round((rowH - fontSize) / 2);
      elements.push(new fabric.Text(String(row.label), {
        left: pad + 8, top: textTop,
        fontSize, fontFamily, fill: pal.text_primary,
        selectable: false,
      }));
      elements.push(new fabric.Text(String(row.value), {
        left: pad + innerW - 8, top: textTop, originX: 'right',
        fontSize, fontFamily, fontWeight: 'bold',
        fill: valColor, selectable: false,
      }));
      currY += rowH;
    });

    return new fabric.Group(elements, { left: x, top: y, width: w, height: h });
  }

  function createMathWidget(cfg, pal) {
    const [x, y, w, h] = cfg.rect;
    const style = cfg.style || {};
    const formula = style.formula || 'y(t) = A \\sin(\\omega t + \\varphi)';
    const color = style.color || pal.trace_colors[1] || '#00E5FF';
    const fontSize = style.font_size || 22;

    const bg = createCardRect(cfg, pal);
    const elements = [bg];

    let contentTop = 8;
    if (cfg.title) {
      elements.push(new fabric.Text(String(cfg.title).toUpperCase(), {
        left: w / 2, top: 10, originX: 'center',
        fontSize: 11, fontFamily: 'Segoe UI', fontWeight: 'bold',
        fill: pal.text_secondary, selectable: false,
      }));
      contentTop = 28;
    }

    const fallbackText = new fabric.Text(formula, {
      left: w / 2,
      top: contentTop + Math.max(10, (h - contentTop - 8) / 2),
      originX: 'center',
      originY: 'center',
      fontSize: Math.min(fontSize, 26),
      fontFamily: 'Cambria Math, Times New Roman, serif',
      fontStyle: 'italic',
      fill: color,
      selectable: false,
    });
    elements.push(fallbackText);

    const group = new fabric.Group(elements, { left: x, top: y, width: w, height: h });

    // Асинхронно рендерим MathML через KaTeX в HiDPI SVG, не блокируя создание виджета
    try {
      const mathml = (typeof katex !== 'undefined' && katex.renderToString)
        ? katex.renderToString(formula, { displayMode: true, output: 'mathml', throwOnError: false })
        : '';
      if (mathml) {
        const hiDpiScale = Math.max(2, Math.ceil(window.devicePixelRatio || 1));
        const innerW = Math.max(20, w - 16);
        const innerH = Math.max(20, h - contentTop - 8);
        const svgContent = `
          <svg xmlns="http://www.w3.org/2000/svg" width="${innerW * hiDpiScale}" height="${innerH * hiDpiScale}">
            <foreignObject width="100%" height="100%">
              <div xmlns="http://www.w3.org/1999/xhtml" style="transform:scale(${hiDpiScale});transform-origin:0 0;display:flex;align-items:center;justify-content:center;width:${innerW}px;height:${innerH}px;color:${color};font-size:${fontSize}px;font-family:'Cambria Math','Times New Roman',serif;overflow:hidden;">
                ${mathml}
              </div>
            </foreignObject>
          </svg>
        `;
        const svgUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgContent);
        fabric.util.loadImage(svgUrl, (imgEl) => {
          if (!imgEl || !imgEl.width || !group.canvas) return;
          const mathImg = new fabric.Image(imgEl, {
            left: -w / 2 + 8,
            top: -h / 2 + contentTop,
            scaleX: 1 / hiDpiScale,
            scaleY: 1 / hiDpiScale,
            selectable: false,
          });
          group.remove(fallbackText);
          group.add(mathImg);
          group.dirty = true;
          group.canvas.requestRenderAll();
        });
      }
    } catch (err) {
      // Оставляем синхронный fallbackText
    }

    return group;
  }

  function syncObjectToTemplate(fabricObj) {
    if (!fabricObj || !fabricObj.widgetId || !state.template) return;
    const w = state.template.widgets.find(item => item.widget_id === fabricObj.widgetId);
    if (!w) return;

    w.rect = [
      Math.round(fabricObj.left),
      Math.round(fabricObj.top),
      Math.round(fabricObj.width * (fabricObj.scaleX || 1)),
      Math.round(fabricObj.height * (fabricObj.scaleY || 1)),
    ];
  }

  function recalcZOrders() {
    const objs = state.canvas.getObjects();
    objs.forEach((o, index) => {
      if (o.widgetId && state.template) {
        const w = state.template.widgets.find(item => item.widget_id === o.widgetId);
        if (w) w.z_order = index;
      }
    });
  }

  ES.widgets = {
    VARIABLE_LABELS_RU,
    resolveCardStyle,
    createCardRect,
    applyTemplateToCanvas,
    createFabricWidget,
    createTextWidget,
    resolveMetricsTableRows,
    createMetricsTableWidget,
    createMathWidget,
    syncObjectToTemplate,
    recalcZOrders,
  };
})();
