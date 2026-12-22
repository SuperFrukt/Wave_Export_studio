/**
 * Export Studio — Менеджер группового выделения (анализ и пересечение параметров виджетов)
 */
(function (root) {
  'use strict';

  const MIXED_VALUE = '*';

  // Матрица поддерживаемых общих стилевых параметров для каждого типа виджета
  const WIDGET_CAPABILITIES = {
    text: ['font_size', 'font_family', 'color'],
    math: ['font_size', 'color'],
    plot: ['font_size', 'title_font_size', 'font_family'],
    metrics_table: ['font_size', 'title_font_size'],
    cursor_info: ['font_size', 'title_font_size', 'font_family'],
  };

  function commonValue(items, getter, eqFn) {
    if (!items || items.length === 0) return '';
    const first = getter(items[0]);
    const isEq = eqFn || ((a, b) => a === b);
    for (let i = 1; i < items.length; i++) {
      if (!isEq(getter(items[i]), first)) return MIXED_VALUE;
    }
    return first;
  }

  function commonBool(items, getter) {
    if (!items || items.length === 0) return { value: false, mixed: false };
    const first = Boolean(getter(items[0]));
    for (let i = 1; i < items.length; i++) {
      if (Boolean(getter(items[i])) !== first) {
        return { value: false, mixed: true };
      }
    }
    return { value: first, mixed: false };
  }

  function commonArrayMembership(items, arrayGetter, key) {
    if (!items || items.length === 0) return { checked: false, indeterminate: false };
    let countTrue = 0;
    for (let i = 0; i < items.length; i++) {
      const arr = arrayGetter(items[i]) || [];
      if (Array.isArray(arr) && arr.includes(key)) {
        countTrue += 1;
      }
    }
    if (countTrue === 0) return { checked: false, indeterminate: false };
    if (countTrue === items.length) return { checked: true, indeterminate: false };
    return { checked: false, indeterminate: true };
  }

  function getSharedCapabilities(types) {
    if (!types || types.length === 0) return [];
    const firstCaps = WIDGET_CAPABILITIES[types[0]] || [];
    return firstCaps.filter((cap) =>
      types.every((t) => (WIDGET_CAPABILITIES[t] || []).includes(cap))
    );
  }

  function getSelectionSummary(members) {
    const list = (members || []).filter((m) => m && m.widgetType);
    const typeSet = [];
    list.forEach((m) => {
      if (!typeSet.includes(m.widgetType)) typeSet.push(m.widgetType);
    });
    const isSingleType = typeSet.length === 1;
    return {
      count: list.length,
      types: typeSet,
      isSingleType,
      commonType: isSingleType ? typeSet[0] : null,
      sharedCapabilities: isSingleType ? (WIDGET_CAPABILITIES[typeSet[0]] || []).slice() : getSharedCapabilities(typeSet),
    };
  }

  // ── Чтение / запись пересекаемых стилевых параметров ──
  function getSharedFontSize(obj) {
    const cfg = obj?.widgetConfig || {};
    const st = cfg.style || {};
    switch (obj?.widgetType) {
      case 'plot': return st.axis_font_size ?? 14;
      case 'text': return st.font_size ?? obj.fontSize ?? 18;
      case 'math': return st.font_size ?? 24;
      case 'metrics_table': return st.font_size ?? 14;
      case 'cursor_info': return st.font_size ?? 16;
      default: return 14;
    }
  }

  function setSharedFontSize(obj, val) {
    if (!obj?.widgetConfig) return false;
    const sz = parseInt(val, 10);
    if (isNaN(sz) || sz < 6 || sz > 120) return false;
    obj.widgetConfig.style = obj.widgetConfig.style || {};
    if (obj.widgetType === 'plot') {
      obj.widgetConfig.style.axis_font_size = sz;
      return 'rebuild';
    }
    obj.widgetConfig.style.font_size = sz;
    if (obj.widgetType === 'text') {
      if (obj.type === 'group') return 'rebuild';
      obj.set('fontSize', sz);
      return 'direct';
    }
    return 'rebuild';
  }

  function getSharedTitleFontSize(obj) {
    const cfg = obj?.widgetConfig || {};
    const st = cfg.style || {};
    switch (obj?.widgetType) {
      case 'plot': return st.title_font_size ?? 18;
      case 'metrics_table': return st.title_font_size ?? 15;
      case 'cursor_info': return st.title_font_size ?? 15;
      default: return 15;
    }
  }

  function setSharedTitleFontSize(obj, val) {
    if (!obj?.widgetConfig) return false;
    const sz = parseInt(val, 10);
    if (isNaN(sz) || sz < 6 || sz > 120) return false;
    obj.widgetConfig.style = obj.widgetConfig.style || {};
    if (obj.widgetType === 'plot' || obj.widgetType === 'metrics_table' || obj.widgetType === 'cursor_info') {
      obj.widgetConfig.style.title_font_size = sz;
      return 'rebuild';
    }
    return false;
  }

  function getSharedFontFamily(obj) {
    const cfg = obj?.widgetConfig || {};
    const st = cfg.style || {};
    switch (obj?.widgetType) {
      case 'text': return st.font_family ?? obj.fontFamily ?? 'Segoe UI';
      case 'plot': return st.font_family ?? 'Segoe UI';
      case 'cursor_info': return st.font_family ?? 'Consolas';
      default: return 'Segoe UI';
    }
  }

  function setSharedFontFamily(obj, val) {
    if (!obj?.widgetConfig || !val || val === MIXED_VALUE) return false;
    obj.widgetConfig.style = obj.widgetConfig.style || {};
    obj.widgetConfig.style.font_family = val;
    if (obj.widgetType === 'text') {
      if (obj.type === 'group') return 'rebuild';
      obj.set('fontFamily', val);
      return 'direct';
    }
    return 'rebuild';
  }

  function getSharedColor(obj) {
    const cfg = obj?.widgetConfig || {};
    const st = cfg.style || {};
    switch (obj?.widgetType) {
      case 'text': return st.text_color ?? obj.fill ?? '#FFFFFF';
      case 'math': return st.color ?? '#00E5FF';
      default: return '#FFFFFF';
    }
  }

  function setSharedColor(obj, val) {
    if (!obj?.widgetConfig || !val || val === MIXED_VALUE) return false;
    obj.widgetConfig.style = obj.widgetConfig.style || {};
    if (obj.widgetType === 'text') {
      obj.widgetConfig.style.text_color = val;
      if (obj.type === 'group') return 'rebuild';
      obj.set('fill', val);
      return 'direct';
    }
    if (obj.widgetType === 'math') {
      obj.widgetConfig.style.color = val;
      return 'rebuild';
    }
    return false;
  }

  // ── UI-помощники для отображения смешанного (*) состояния контролов ──
  function setSelectValueWithMixed(selectEl, value) {
    if (!selectEl) return;
    const prevMixed = selectEl.querySelector('option[data-mixed-opt="true"]');
    if (prevMixed) prevMixed.remove();

    if (value === MIXED_VALUE) {
      const opt = document.createElement('option');
      opt.value = MIXED_VALUE;
      opt.textContent = '* (разные)';
      opt.setAttribute('data-mixed-opt', 'true');
      opt.disabled = true;
      selectEl.insertBefore(opt, selectEl.firstChild);
      selectEl.value = MIXED_VALUE;
      selectEl.classList.add('is-mixed');
    } else {
      selectEl.classList.remove('is-mixed');
      selectEl.value = value ?? '';
    }
  }

  function setColorInputWithMixed(inputEl, value) {
    if (!inputEl) return;
    if (value === MIXED_VALUE) {
      inputEl.classList.add('is-mixed');
      inputEl.title = 'Разные цвета (*) — выберите новый для всех';
      inputEl.value = '#888888';
    } else {
      inputEl.classList.remove('is-mixed');
      inputEl.title = '';
      if (value) inputEl.value = value;
    }
  }

  function setCheckboxWithMixed(chkEl, stateObj) {
    if (!chkEl) return;
    chkEl.checked = Boolean(stateObj?.checked ?? stateObj?.value);
    chkEl.indeterminate = Boolean(stateObj?.indeterminate ?? stateObj?.mixed);
  }

  function setToggleButtonWithMixed(btnEl, stateObj) {
    if (!btnEl) return;
    btnEl.classList.toggle('active', Boolean(stateObj?.value) && !stateObj?.mixed);
    btnEl.classList.toggle('mixed', Boolean(stateObj?.mixed));
  }

  // ── Применение изменений к одиночному виджету или ActiveSelection с сохранением группы ──
  function getActiveMembers(expectedType) {
    const ES = root.ExportStudio;
    const active = ES?.state?.canvas?.getActiveObject?.();
    if (!active || active.isPlotCursor) return [];
    if (active.type === 'activeSelection') {
      const members = active.getObjects().filter((o) => o.widgetId);
      if (members.length === 0) return [];
      if (expectedType && !members.every((m) => m.widgetType === expectedType)) return [];
      return members;
    }
    if (!active.widgetId) return [];
    if (expectedType && active.widgetType !== expectedType) return [];
    return [active];
  }

  function applyToActive(mutatorFn, options) {
    const opts = options || {};
    const ES = root.ExportStudio;
    const state = ES?.state;
    const canvas = state?.canvas;
    if (!canvas) return false;

    const active = canvas.getActiveObject();
    if (!active || active.isPlotCursor) return false;

    if (active.type === 'activeSelection') {
      const members = active.getObjects().filter((o) => o.widgetId);
      if (opts.expectedType && !members.every((m) => m.widgetType === opts.expectedType)) {
        return false;
      }
      if (members.length === 0) return false;

      const grpId = active.logicalGroupId || null;
      const memberIds = members.map((m) => m.widgetId);

      canvas.discardActiveObject();
      members.forEach((m) => {
        const res = mutatorFn(m);
        ES.widgets?.syncObjectToTemplate?.(m);
        if (opts.rebuild || res === 'rebuild') {
          ES.inspector?.refreshWidget?.(m.widgetId, false);
        }
      });

      const updated = memberIds
        .map((id) => canvas.getObjects().find((o) => o.widgetId === id))
        .filter(Boolean);

      if (grpId) {
        ES.interactions?.selectLogicalGroup?.(grpId);
      } else if (updated.length > 1) {
        const sel = new fabric.ActiveSelection(updated, { canvas });
        sel._prevLeft = sel.left;
        sel._prevTop = sel.top;
        canvas.setActiveObject(sel);
      } else if (updated.length === 1) {
        canvas.setActiveObject(updated[0]);
      }

      canvas.requestRenderAll();
      if (opts.updateInspector) {
        ES.inspector?.updateInspectorFromSelectedObject?.(canvas.getActiveObject());
      }
      if (opts.refreshLayers) {
        ES.layersPanel?.refresh?.();
      }
      if (opts.saveUndo !== false) {
        ES.saveUndoState?.();
      }
      return true;
    }

    if (!active.widgetId) return false;
    if (opts.expectedType && active.widgetType !== opts.expectedType) return false;

    const res = mutatorFn(active);
    ES.widgets?.syncObjectToTemplate?.(active);
    if (opts.rebuild || res === 'rebuild') {
      ES.inspector?.refreshWidget?.(active.widgetId, true, { skipInspector: Boolean(opts.skipInspector) });
    } else {
      canvas.requestRenderAll();
      if (opts.updateInspector && !opts.skipInspector) {
        ES.inspector?.updateInspectorFromSelectedObject?.(active);
      }
    }
    if (opts.refreshLayers) {
      ES.layersPanel?.refresh?.();
    }
    if (opts.saveUndo !== false) {
      ES.saveUndoState?.();
    }
    return true;
  }

  const api = {
    MIXED_VALUE,
    WIDGET_CAPABILITIES,
    commonValue,
    commonBool,
    commonArrayMembership,
    getSharedCapabilities,
    getSelectionSummary,
    getSharedFontSize,
    setSharedFontSize,
    getSharedTitleFontSize,
    setSharedTitleFontSize,
    getSharedFontFamily,
    setSharedFontFamily,
    getSharedColor,
    setSharedColor,
    setSelectValueWithMixed,
    setColorInputWithMixed,
    setCheckboxWithMixed,
    setToggleButtonWithMixed,
    getActiveMembers,
    applyToActive,
  };

  if (typeof root !== 'undefined') {
    const ES = (root.ExportStudio = root.ExportStudio || {});
    ES.groupSelection = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
