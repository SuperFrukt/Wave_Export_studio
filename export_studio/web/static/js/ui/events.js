/**
 * Export Studio — Горячие клавиши и обработчики событий пользовательского интерфейса
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state, showStatus } = ES;
  const { parseEngineeringNumber, replacePlaceholders } = ES.utils;

  function setupKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      const activeObj = state.canvas.getActiveObject();
      if (activeObj && activeObj.isEditing) return;

      const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);

      // 1. Панорамирование по удержанию Пробела (Space + Drag)
      if (e.code === 'Space' && !isInput && !state.isSpacePressed) {
        state.isSpacePressed = true;
        document.getElementById('canvasViewport')?.classList.add('pan-ready');
        return;
      }

      // 2. Закрытие модального окна, контекстного меню и снятие выделения по Escape
      if (e.key === 'Escape') {
        const tpModal = document.getElementById('tracePickerModal');
        if (tpModal && tpModal.style.display !== 'none') {
          ES.inspector?.closeTracePickerModal?.();
          return;
        }
        ES.interactions.hideContextMenu();
        if (!isInput && state.canvas?.getActiveObject?.()) {
          state.canvas.discardActiveObject();
          state.canvas.requestRenderAll();
        }
        return;
      }

      // 3. Комбинации с Ctrl / Cmd
      if (e.ctrlKey || e.metaKey) {
        if (e.code === 'KeyS' || e.key === 's' || e.key === 'S' || e.key === 'ы' || e.key === 'Ы') {
          e.preventDefault();
          if (e.shiftKey) ES.commands?.execute?.('file.save_as');
          else ES.commands?.execute?.('file.save');
          return;
        }
        if (e.code === 'KeyO' || e.key === 'o' || e.key === 'O' || e.key === 'щ' || e.key === 'Щ') {
          e.preventDefault();
          ES.commands?.execute?.('file.open');
          return;
        }
        if (e.code === 'KeyN' || e.key === 'n' || e.key === 'N' || e.key === 'т' || e.key === 'Т') {
          e.preventDefault();
          ES.commands?.execute?.('file.new');
          return;
        }
        if (e.shiftKey && (e.code === 'KeyP' || e.key === 'p' || e.key === 'P' || e.key === 'з' || e.key === 'З')) {
          e.preventDefault();
          ES.commandPalette?.open?.();
          return;
        }
        if (e.code === 'KeyZ' || e.key === 'z' || e.key === 'Z' || e.key === 'я' || e.key === 'Я') {
          e.preventDefault();
          if (e.shiftKey) ES.redo(); else ES.undo();
          return;
        }
        if (e.code === 'KeyY' || e.key === 'y' || e.key === 'Y' || e.key === 'н' || e.key === 'Н') {
          e.preventDefault();
          ES.redo();
          return;
        }

        if (!isInput) {
          if (e.code === 'KeyC' || e.key === 'c' || e.key === 'C' || e.key === 'с' || e.key === 'С') {
            e.preventDefault();
            ES.interactions.copySelected();
            return;
          }
          if (e.code === 'KeyV' || e.key === 'v' || e.key === 'V' || e.key === 'м' || e.key === 'М') {
            e.preventDefault();
            ES.interactions.paste();
            return;
          }
          if (e.code === 'KeyD' || e.key === 'd' || e.key === 'D' || e.key === 'в' || e.key === 'В') {
            e.preventDefault();
            ES.interactions.duplicateSelected();
            return;
          }
          if (e.code === 'KeyG' || e.key === 'g' || e.key === 'G' || e.key === 'п' || e.key === 'П') {
            e.preventDefault();
            if (e.shiftKey) ES.commands?.execute?.('edit.ungroup');
            else ES.commands?.execute?.('edit.group');
            return;
          }
          if (e.code === 'Quote' || e.key === '\'' || e.key === 'э' || e.key === 'Э') {
            e.preventDefault();
            ES.viewport.toggleGridDisplay();
            return;
          }
        }
      }

      if (isInput) return;

      // 4. Удаление выбранного виджета (Delete / Backspace)
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        ES.deleteSelectedWidget();
        return;
      }

      // 5. Точное перемещение стрелками клавиатуры
      const active = state.canvas.getActiveObject();
      if (active && !active.isPlotCursor) {
        if (active.widgetConfig?.locked) return;
        const step = e.shiftKey ? (state.gridSnap ? state.gridSize : 10) : 1;
        if (e.key === 'ArrowLeft') { active.left -= step; e.preventDefault(); }
        else if (e.key === 'ArrowRight') { active.left += step; e.preventDefault(); }
        else if (e.key === 'ArrowUp') { active.top -= step; e.preventDefault(); }
        else if (e.key === 'ArrowDown') { active.top += step; e.preventDefault(); }
        else { return; }

        active.setCoords();
        state.canvas.requestRenderAll();
        if (active.type !== 'activeSelection') {
          ES.widgets.syncObjectToTemplate(active);
          ES.inspector.updateInspectorFromSelectedObject(active);
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        state.isSpacePressed = false;
        document.getElementById('canvasViewport')?.classList.remove('pan-ready');
        if (state.isPanning) {
          ES.viewport.stopPanning();
        }
      }
    });
  }

  function bindToolbarEvents() {
    document.getElementById('btnZoomOut')?.addEventListener('click', () => ES.viewport.setZoomLevel(state.zoomLevel - 0.1));
    document.getElementById('btnZoomIn')?.addEventListener('click', () => ES.viewport.setZoomLevel(state.zoomLevel + 0.1));
    document.getElementById('canvasZoomLabel')?.addEventListener('click', () => ES.viewport.setZoomLevel(1.0));
    document.getElementById('btnZoomFit')?.addEventListener('click', ES.viewport.fitCanvasToViewport);

    document.getElementById('selectPreset').addEventListener('change', async (e) => {
      const pid = e.target.value;
      if (window.pywebview?.api) {
        const presets = await window.pywebview.api.get_presets();
        const found = presets.find(p => p.preset_id === pid);
        if (found) {
          state.template = found.template;
          ES.widgets.applyTemplateToCanvas(state.template);
          ES.saveUndoState();
          ES.viewport.fitCanvasToViewport();
        }
      } else {
        showStatus(`Выбран пресет ${pid}`);
      }
    });

    document.getElementById('selectTheme').addEventListener('change', (e) => {
      const theme = e.target.value;
      state.currentTheme = theme;
      if (state.template?.canvas) {
        state.template.canvas.theme = theme;
      }
      ES.widgets.applyTemplateToCanvas(state.template);
      ES.saveUndoState();
      ES.workbench?.scheduleSaveLayout?.();
    });

    document.getElementById('btnAddPlot')?.addEventListener('click', () => ES.addWidget('plot'));
    document.getElementById('btnAddText')?.addEventListener('click', () => ES.addWidget('text'));
    document.getElementById('btnAddMath')?.addEventListener('click', () => ES.addWidget('math'));
    document.getElementById('btnAddMetricsTable')?.addEventListener('click', () => ES.addWidget('metrics_table'));
    document.getElementById('btnAddCursorInfo')?.addEventListener('click', () => ES.addWidget('cursor_info'));

    document.getElementById('btnUndo')?.addEventListener('click', () => ES.undo());
    document.getElementById('btnRedo')?.addEventListener('click', () => ES.redo());
    document.getElementById('btnDeleteWidget')?.addEventListener('click', () => ES.deleteSelectedWidget());
    document.getElementById('btnDeleteSelectedWidget')?.addEventListener('click', () => ES.deleteSelectedWidget());

    document.getElementById('btnCopyWidget')?.addEventListener('click', () => ES.interactions.copySelected());
    document.getElementById('btnPasteWidget')?.addEventListener('click', () => ES.interactions.paste());
    document.getElementById('btnDuplicateWidget')?.addEventListener('click', () => ES.interactions.duplicateSelected());

    document.getElementById('btnLockWidget')?.addEventListener('click', () => ES.interactions.toggleLockSelectedWidget());
    document.getElementById('propWidgetLocked')?.addEventListener('change', (e) => ES.interactions.toggleLockSelectedWidget(e.target.checked));

    document.getElementById('btnToggleGrid')?.addEventListener('click', () => ES.viewport.toggleGridDisplay());
    document.getElementById('btnToggleSnap')?.addEventListener('click', () => ES.viewport.toggleGridSnap());

    const alignBindings = [
      { id: 'btnAlignLeft', type: 'left' },
      { id: 'btnAlignCenterH', type: 'centerH' },
      { id: 'btnAlignRight', type: 'right' },
      { id: 'btnAlignTop', type: 'top' },
      { id: 'btnAlignCenterV', type: 'centerV' },
      { id: 'btnAlignBottom', type: 'bottom' },
      { id: 'btnInspAlignLeft', type: 'left' },
      { id: 'btnInspAlignCenterH', type: 'centerH' },
      { id: 'btnInspAlignRight', type: 'right' },
      { id: 'btnInspAlignTop', type: 'top' },
      { id: 'btnInspAlignCenterV', type: 'centerV' },
      { id: 'btnInspAlignBottom', type: 'bottom' },
    ];
    alignBindings.forEach(({ id, type }) => {
      document.getElementById(id)?.addEventListener('click', () => ES.interactions.alignSelectedWidget(type));
    });
  }

  function bindCanvasPropsEvents() {
    document.getElementById('canvasGridSnap')?.addEventListener('change', (e) => {
      state.gridSnap = e.target.checked;
      document.getElementById('btnToggleSnap')?.classList.toggle('active', state.gridSnap);
      ES.commands?.refreshStates?.();
      ES.workbench?.scheduleSaveLayout?.();
      showStatus(`Привязка к сетке: ${state.gridSnap ? 'ВКЛ' : 'ВЫКЛ'}`);
    });
    document.getElementById('canvasGridSize')?.addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10) || 20;
      state.gridSize = Math.max(5, Math.min(100, sz));
      ES.viewport.updateGridDisplay();
      ES.workbench?.scheduleSaveLayout?.();
      showStatus(`Шаг сетки: ${state.gridSize} px`);
    });
  }

  function bringActiveToFront() {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor) return;
    if (active.type === 'activeSelection') {
      const members = active.getObjects().filter((o) => o.widgetId);
      if (members.length === 0) return;
      members.forEach((m) => m.bringToFront());
      ES.widgets.recalcZOrders();
      state.canvas.requestRenderAll();
      ES.layersPanel?.refresh?.();
      ES.saveUndoState();
      showStatus(`Перемещено на передний план (${members.length} эл.)`);
      return;
    }
    if (active.widgetId) {
      active.bringToFront();
      ES.widgets.recalcZOrders();
      state.canvas.requestRenderAll();
      ES.layersPanel?.refresh?.();
      ES.saveUndoState();
      showStatus('Виджет перемещен на передний план');
    }
  }

  function sendActiveToBack() {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor) return;
    if (active.type === 'activeSelection') {
      const members = active.getObjects().filter((o) => o.widgetId);
      if (members.length === 0) return;
      [...members].reverse().forEach((m) => m.sendToBack());
      ES.widgets.recalcZOrders();
      state.canvas.requestRenderAll();
      ES.layersPanel?.refresh?.();
      ES.saveUndoState();
      showStatus(`Перемещено на задний план (${members.length} эл.)`);
      return;
    }
    if (active.widgetId) {
      active.sendToBack();
      ES.widgets.recalcZOrders();
      state.canvas.requestRenderAll();
      ES.layersPanel?.refresh?.();
      ES.saveUndoState();
      showStatus('Виджет перемещен на задний план');
    }
  }

  function bindContextMenuEvents() {
    const { hideContextMenu, copySelected, paste, duplicateSelected, toggleLockSelectedWidget, alignSelectedWidget } = ES.interactions;

    document.getElementById('ctxCopy')?.addEventListener('click', () => { hideContextMenu(); copySelected(); });
    document.getElementById('ctxPaste')?.addEventListener('click', () => { hideContextMenu(); paste(); });
    document.getElementById('ctxDuplicate')?.addEventListener('click', () => { hideContextMenu(); duplicateSelected(); });
    document.getElementById('ctxGroup')?.addEventListener('click', () => { hideContextMenu(); ES.commands?.execute?.('edit.group'); });
    document.getElementById('ctxUngroup')?.addEventListener('click', () => { hideContextMenu(); ES.commands?.execute?.('edit.ungroup'); });
    document.getElementById('ctxLock')?.addEventListener('click', () => { hideContextMenu(); toggleLockSelectedWidget(); });
    document.getElementById('ctxBringForward')?.addEventListener('click', () => { hideContextMenu(); bringActiveToFront(); });
    document.getElementById('ctxSendBackward')?.addEventListener('click', () => { hideContextMenu(); sendActiveToBack(); });
    document.getElementById('ctxAlignLeft')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('left'); });
    document.getElementById('ctxAlignCenterH')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('centerH'); });
    document.getElementById('ctxAlignRight')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('right'); });
    document.getElementById('ctxAlignTop')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('top'); });
    document.getElementById('ctxAlignCenterV')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('centerV'); });
    document.getElementById('ctxAlignBottom')?.addEventListener('click', () => { hideContextMenu(); alignSelectedWidget('bottom'); });
    document.getElementById('ctxCenter')?.addEventListener('click', () => {
      hideContextMenu();
      alignSelectedWidget('centerH');
      alignSelectedWidget('centerV');
    });
    document.getElementById('ctxDelete')?.addEventListener('click', () => { hideContextMenu(); ES.deleteSelectedWidget(); });

    document.getElementById('contextMenu')?.addEventListener('click', hideContextMenu);
    document.addEventListener('pointerdown', (e) => {
      const menu = document.getElementById('contextMenu');
      if (menu && menu.style.display !== 'none' && !e.target.closest('#contextMenu')) {
        hideContextMenu();
      }
    }, { capture: true });
    window.addEventListener('blur', hideContextMenu);
  }

  function bindWidgetCommonEvents() {
    document.getElementById('btnBringForward').addEventListener('click', bringActiveToFront);
    document.getElementById('btnSendBackward').addEventListener('click', sendActiveToBack);

    document.getElementById('propWidgetSnapshot')?.addEventListener('change', (e) => {
      const val = e.target.value;
      const gs = ES.groupSelection;
      if (val === gs.MIXED_VALUE) return;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        if (!m.widgetConfig) return;
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        if (val) m.widgetConfig.binding.snapshot_id = val;
        else delete m.widgetConfig.binding.snapshot_id;
        return 'rebuild';
      }, { rebuild: true, updateInspector: true, refreshLayers: true });
    });

    document.getElementById('propWidgetTitle').addEventListener('change', (e) => {
      const active = state.canvas.getActiveObject();
      const val = e.target.value;
      if (active?.type === 'activeSelection') {
        if (val === '*') return;
        const grpId = active.logicalGroupId;
        const memberIds = active.getObjects().filter((o) => o.widgetId).map((o) => o.widgetId);
        const members = active.getObjects().filter((o) => o.widgetId);
        state.canvas.discardActiveObject();
        members.forEach((m) => {
          if (m.widgetConfig) {
            m.widgetConfig.title = val;
            ES.widgets.syncObjectToTemplate(m);
            ES.inspector.refreshWidget(m.widgetId, false);
          }
        });
        const updated = memberIds.map((id) => state.canvas.getObjects().find((o) => o.widgetId === id)).filter(Boolean);
        if (grpId) {
          ES.interactions.selectLogicalGroup(grpId);
        } else if (updated.length > 1) {
          state.canvas.setActiveObject(new fabric.ActiveSelection(updated, { canvas: state.canvas }));
        }
        state.canvas.requestRenderAll();
        ES.layersPanel?.refresh?.();
        ES.saveUndoState();
        return;
      }
      if (active?.widgetConfig) {
        active.widgetConfig.title = val;
        ES.inspector.refreshWidget(active.widgetId, true);
        ES.layersPanel?.refresh?.();
        ES.saveUndoState();
      }
    });

    const parseOptionalNum = (raw) => {
      if (raw === undefined || raw === null) return NaN;
      const s = String(raw).trim();
      if (!s || s === '*') return NaN;
      return parseFloat(s);
    };

    const onWidgetGeometryInput = () => {
      const active = state.canvas.getActiveObject();
      if (!active) return;

      const xVal = parseOptionalNum(document.getElementById('propWidgetX').value);
      const yVal = parseOptionalNum(document.getElementById('propWidgetY').value);
      const wVal = parseOptionalNum(document.getElementById('propWidgetW').value);
      const hVal = parseOptionalNum(document.getElementById('propWidgetH').value);

      if (active.type === 'activeSelection') {
        const grpId = active.logicalGroupId;
        const memberIds = active.getObjects().filter((o) => o.widgetId).map((o) => o.widgetId);
        const members = active.getObjects().filter((o) => o.widgetId);
        state.canvas.discardActiveObject();

        members.forEach((m) => {
          if (!m.widgetConfig || m.widgetConfig.locked) return;
          let sizeChanged = false;
          if (!isNaN(xVal)) m.set('left', xVal);
          if (!isNaN(yVal)) m.set('top', yVal);
          if (!isNaN(wVal) && wVal > 10) {
            m.set({ width: wVal, scaleX: 1 });
            sizeChanged = true;
          }
          if (!isNaN(hVal) && hVal > 10) {
            m.set({ height: hVal, scaleY: 1 });
            sizeChanged = true;
          }
          m.setCoords();
          ES.widgets.syncObjectToTemplate(m);
          if (sizeChanged) {
            ES.inspector.refreshWidget(m.widgetId, false);
          }
        });

        const updated = memberIds.map((id) => state.canvas.getObjects().find((o) => o.widgetId === id)).filter(Boolean);
        if (grpId) {
          ES.interactions.selectLogicalGroup(grpId);
        } else if (updated.length > 1) {
          const sel = new fabric.ActiveSelection(updated, { canvas: state.canvas });
          state.canvas.setActiveObject(sel);
        }
        state.canvas.requestRenderAll();
        ES.inspector.updateInspectorFromSelectedObject(state.canvas.getActiveObject());
        ES.saveUndoState();
        return;
      }

      if (!active.widgetConfig) return;
      if (!isNaN(xVal)) active.set('left', xVal);
      if (!isNaN(yVal)) active.set('top', yVal);
      if (!isNaN(wVal) && wVal > 10) {
        active.set('width', wVal);
        active.set('scaleX', 1);
      }
      if (!isNaN(hVal) && hVal > 10) {
        active.set('height', hVal);
        active.set('scaleY', 1);
      }
      active.setCoords();
      ES.widgets.syncObjectToTemplate(active);

      if (active.widgetType === 'plot') {
        ES.inspector.refreshWidget(active.widgetId, true);
      } else {
        state.canvas.requestRenderAll();
      }
      ES.saveUndoState();
    };

    ['propWidgetX', 'propWidgetY', 'propWidgetW', 'propWidgetH'].forEach(id => {
      document.getElementById(id).addEventListener('change', onWidgetGeometryInput);
    });

    const onGroupGeometryInput = () => {
      const active = state.canvas.getActiveObject();
      if (!active || active.type !== 'activeSelection') return;
      const gx = parseFloat(document.getElementById('propGroupX').value);
      const gy = parseFloat(document.getElementById('propGroupY').value);
      const gw = parseFloat(document.getElementById('propGroupW').value);
      const gh = parseFloat(document.getElementById('propGroupH').value);

      if (!isNaN(gx)) active.set('left', gx);
      if (!isNaN(gy)) active.set('top', gy);
      if (!isNaN(gw) && gw > 20 && active.width > 0) {
        active.set('scaleX', gw / active.width);
      }
      if (!isNaN(gh) && gh > 20 && active.height > 0) {
        active.set('scaleY', gh / active.height);
      }
      active.setCoords();
      ES.interactions.onObjectModified({ target: active });
      ES.inspector.updateInspectorFromSelectedObject(state.canvas.getActiveObject());
    };

    ['propGroupX', 'propGroupY', 'propGroupW', 'propGroupH'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', onGroupGeometryInput);
    });
  }

  function bindPlotAndCursorEvents() {
    const gs = ES.groupSelection;
    const { updateCursorReadouts, updateCursorInputFields, updatePlotCursorsUI } = ES.inspector;

    document.getElementById('btnAddPlotTrace')?.addEventListener('click', () => {
      ES.inspector?.openTracePickerModal?.();
    });
    document.getElementById('btnTracePickerClose')?.addEventListener('click', () => {
      ES.inspector?.closeTracePickerModal?.();
    });
    document.getElementById('btnTracePickerX')?.addEventListener('click', () => {
      ES.inspector?.closeTracePickerModal?.();
    });
    document.getElementById('tracePickerModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'tracePickerModal') {
        ES.inspector?.closeTracePickerModal?.();
      }
    });

    document.querySelectorAll('#plotTitleAlignGroup .btn-seg').forEach(btn => {
      btn.addEventListener('click', () => {
        const align = btn.getAttribute('data-align');
        const ok = gs.applyToActive((m) => {
          m.widgetConfig.style = m.widgetConfig.style || {};
          m.widgetConfig.style.title_align = align;
          return 'rebuild';
        }, { expectedType: 'plot', rebuild: true });
        if (ok) {
          document.querySelectorAll('#plotTitleAlignGroup .btn-seg').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
        }
      });
    });

    const addCursorAxis = (axis) => {
      const updatedIds = [];
      const ok = gs.applyToActive((m) => {
        const cfg = m.widgetConfig;
        const lim = m._currentLimits || { xmin: 0, xmax: 0.003, xSpan: 0.003, ymin: -2.5, ymax: 2.5, ySpan: 5.0 };
        const items = ES.cursors?.ensureCursorItems?.(cfg, lim) || [];
        const sameAxis = items.filter((c) => (c.axis || 'X').toUpperCase() === axis);
        let idx = sameAxis.length + 1;
        const prefix = axis === 'X' ? 'x' : 'y';
        while (items.some((c) => c.id === `${prefix}${idx}`)) idx += 1;

        const val = axis === 'X'
          ? (lim.xmin + 0.5 * (lim.xSpan || 0.003))
          : (lim.ymin + 0.5 * (lim.ySpan || 5.0));
        items.push({
          id: `${prefix}${idx}`,
          axis,
          label: `${axis}${idx}`,
          value: val,
          color: axis === 'X' ? '#00FFFF' : '#FF00FF',
          line_style: 'dashed',
          visible: true,
        });
        updatedIds.push(cfg.widget_id);
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true, updateInspector: true });
      if (ok) {
        updatedIds.forEach((id) => ES.cursors.updateAllCursorInfoWidgets(id));
        showStatus(`Добавлен курсор ${axis}`);
      }
    };

    document.getElementById('btnAddCursorX')?.addEventListener('click', () => addCursorAxis('X'));
    document.getElementById('btnAddCursorY')?.addEventListener('click', () => addCursorAxis('Y'));

    document.getElementById('selectCursorSource')?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val || val === gs.MIXED_VALUE) return;
      const updatedIds = [];
      const ok = gs.applyToActive((m) => {
        const cfg = m.widgetConfig;
        cfg.binding = cfg.binding || {};
        cfg.binding.cursors = cfg.binding.cursors || {};
        cfg.binding.cursors.source = val;
        updatedIds.push(cfg.widget_id);
      }, { expectedType: 'plot' });
      if (!ok) return;

      e.target.classList.remove('is-mixed');
      updatedIds.forEach((id) => ES.cursors.updateAllCursorInfoWidgets(id));
      showStatus(`Канал привязки курсоров: ${val.toUpperCase()}`);
    });

    document.getElementById('btnCenterCursors')?.addEventListener('click', () => {
      const updatedIds = [];
      const ok = gs.applyToActive((m) => {
        const cfg = m.widgetConfig;
        const lim = m._currentLimits;
        if (!lim) return;
        const items = ES.cursors?.ensureCursorItems?.(cfg, lim) || [];
        const xCurs = items.filter((c) => (c.axis || 'X').toUpperCase() === 'X');
        const yCurs = items.filter((c) => (c.axis || 'X').toUpperCase() === 'Y');
        xCurs.forEach((c, i) => {
          c.value = lim.xmin + ((i + 1) / (xCurs.length + 1)) * lim.xSpan;
        });
        yCurs.forEach((c, i) => {
          c.value = lim.ymin + ((i + 1) / (yCurs.length + 1)) * lim.ySpan;
        });
        updatedIds.push(cfg.widget_id);
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true, updateInspector: true });
      if (!ok) return;

      updatedIds.forEach((id) => ES.cursors.updateAllCursorInfoWidgets(id));
      showStatus('Курсоры равномерно распределены');
    });

    document.getElementById('btnAddCursorDelta')?.addEventListener('click', () => {
      const aId = document.getElementById('selectDeltaCursorA')?.value;
      const bId = document.getElementById('selectDeltaCursorB')?.value;
      if (!aId || !bId || aId === bId) {
        showStatus('Выберите два разных курсора для расчёта дельты');
        return;
      }
      gs.applyToActive((m) => {
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        const deltas = m.widgetConfig.binding.deltas || [];
        deltas.push({ id: `d_${Date.now().toString(36)}`, cursor_a: aId, cursor_b: bId });
        m.widgetConfig.binding.deltas = deltas;
        return 'rebuild';
      }, { expectedType: 'cursor_info', rebuild: true, updateInspector: true });
    });

    const autoChk = document.getElementById('plotAutoLimits');
    autoChk.addEventListener('change', (e) => {
      const checked = e.target.checked;
      const parseLim = (id) => {
        const raw = document.getElementById(id).value.trim();
        if (!raw || raw === gs.MIXED_VALUE) return null;
        return parseEngineeringNumber(raw);
      };
      const xmin = parseLim('plotXmin');
      const xmax = parseLim('plotXmax');
      const ymin = parseLim('plotYmin');
      const ymax = parseLim('plotYmax');

      gs.applyToActive((m) => {
        const cfg = m.widgetConfig;
        cfg.binding = cfg.binding || {};
        if (checked) {
          cfg.binding.auto_x = true;
          cfg.binding.auto_y = true;
          delete cfg.binding.xmin;
          delete cfg.binding.xmax;
          delete cfg.binding.ymin;
          delete cfg.binding.ymax;
        } else {
          cfg.binding.auto_x = false;
          cfg.binding.auto_y = false;
          if (xmin !== null) cfg.binding.xmin = xmin;
          if (xmax !== null) cfg.binding.xmax = xmax;
          if (ymin !== null) cfg.binding.ymin = ymin;
          if (ymax !== null) cfg.binding.ymax = ymax;
        }
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true, updateInspector: true });
    });

    const onLimitInput = () => {
      autoChk.checked = false;
      autoChk.indeterminate = false;
      document.getElementById('manualLimitsSection').classList.remove('disabled');

      const parseLim = (id) => {
        const raw = document.getElementById(id).value.trim();
        if (!raw || raw === gs.MIXED_VALUE) return null;
        return parseEngineeringNumber(raw);
      };
      const xmin = parseLim('plotXmin');
      const xmax = parseLim('plotXmax');
      const ymin = parseLim('plotYmin');
      const ymax = parseLim('plotYmax');

      gs.applyToActive((m) => {
        const cfg = m.widgetConfig;
        cfg.binding = cfg.binding || {};
        cfg.binding.auto_x = false;
        cfg.binding.auto_y = false;
        if (xmin !== null) cfg.binding.xmin = xmin;
        if (xmax !== null) cfg.binding.xmax = xmax;
        if (ymin !== null) cfg.binding.ymin = ymin;
        if (ymax !== null) cfg.binding.ymax = ymax;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true, updateInspector: true });
    };

    ['plotXmin', 'plotXmax', 'plotYmin', 'plotYmax'].forEach(id => {
      document.getElementById(id).addEventListener('change', onLimitInput);
    });

    document.getElementById('plotLogX')?.addEventListener('change', (e) => {
      const checked = e.target.checked;
      gs.applyToActive((m) => {
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        m.widgetConfig.binding.log_x = checked;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('plotLogY')?.addEventListener('change', (e) => {
      const checked = e.target.checked;
      gs.applyToActive((m) => {
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        m.widgetConfig.binding.log_y = checked;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('propPlotBgColor')?.addEventListener('input', (e) => {
      const color = e.target.value;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.plot_bg = color;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true, skipInspector: true });
    });

    document.getElementById('btnResetPlotBg')?.addEventListener('click', () => {
      const pal = ES.getPalette ? ES.getPalette(state.currentTheme) : {};
      const defaultPlotBg = pal.plot_bg || '#0A0A0C';
      const colorInput = document.getElementById('propPlotBgColor');
      if (colorInput) {
        colorInput.classList.remove('is-mixed');
        colorInput.value = defaultPlotBg;
      }
      gs.applyToActive((m) => {
        if (m.widgetConfig?.style) {
          delete m.widgetConfig.style.plot_bg;
        }
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('propPlotAxisFontSize').addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10);
      if (isNaN(sz) || sz < 6 || sz > 72) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.axis_font_size = sz;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('propPlotTitleFontSize').addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10);
      if (isNaN(sz) || sz < 6 || sz > 72) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.title_font_size = sz;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('propPlotFontFamily').addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val || val === gs.MIXED_VALUE) return;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.font_family = val;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('propPlotAxisBold').addEventListener('change', (e) => {
      const checked = e.target.checked;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.axis_bold = checked;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('propPlotShowCursorLabels')?.addEventListener('change', (e) => {
      const checked = e.target.checked;
      gs.applyToActive((m) => {
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        m.widgetConfig.binding.show_cursor_labels = checked;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('propPlotCursorFontSize')?.addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10);
      if (isNaN(sz) || sz < 6 || sz > 36) return;
      gs.applyToActive((m) => {
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        m.widgetConfig.binding.cursor_font_size = sz;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('propPlotCursorLabelY')?.addEventListener('change', (e) => {
      const raw = parseFloat(String(e.target.value).replace(',', '.'));
      if (isNaN(raw)) return;
      const val = Math.max(0.05, Math.min(1.0, raw));
      e.target.value = val;
      gs.applyToActive((m) => {
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        m.widgetConfig.binding.cursor_label_y = val;
        return 'rebuild';
      }, { expectedType: 'plot', rebuild: true });
    });

    document.getElementById('propCursorInfoFontSize').addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10);
      if (isNaN(sz) || sz < 6 || sz > 72) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.font_size = sz;
        return 'rebuild';
      }, { expectedType: 'cursor_info', rebuild: true });
    });

    document.getElementById('propCursorInfoTitleFontSize').addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10);
      if (isNaN(sz) || sz < 6 || sz > 72) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.title_font_size = sz;
        return 'rebuild';
      }, { expectedType: 'cursor_info', rebuild: true });
    });

    document.getElementById('propCursorInfoFontFamily').addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val || val === gs.MIXED_VALUE) return;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.font_family = val;
        return 'rebuild';
      }, { expectedType: 'cursor_info', rebuild: true });
    });
  }

  function bindTextAndMathEvents() {
    const gs = ES.groupSelection;
    const { updateMathPreview } = ES.inspector;

    document.getElementById('propMathFormula').addEventListener('input', (e) => {
      const formula = e.target.value;
      if (formula === gs.MIXED_VALUE) return;
      updateMathPreview(formula);
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.formula = formula;
        return 'rebuild';
      }, { expectedType: 'math', rebuild: true, skipInspector: true });
    });

    document.getElementById('propMathFontSize').addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10);
      if (isNaN(sz) || sz < 8 || sz > 96) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.font_size = sz;
        return 'rebuild';
      }, { expectedType: 'math', rebuild: true });
    });

    document.getElementById('propMathColor').addEventListener('input', (e) => {
      const color = e.target.value;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.color = color;
        return 'rebuild';
      }, { expectedType: 'math', rebuild: true, skipInspector: true });
    });

    document.getElementById('propTextContent').addEventListener('input', (e) => {
      const val = e.target.value;
      if (val === gs.MIXED_VALUE) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.text = val;
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        m.widgetConfig.binding.template_string = val;
        if (m.type !== 'textbox') return 'rebuild';
        m.text = replacePlaceholders(val);
      }, { expectedType: 'text', skipInspector: true });
    });

    document.getElementById('propTextFontSize').addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10);
      if (isNaN(sz) || sz < 6 || sz > 120) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.font_size = sz;
        if (m.type !== 'textbox') return 'rebuild';
        m.set('fontSize', sz);
      }, { expectedType: 'text', skipInspector: true });
    });

    document.getElementById('propTextColor').addEventListener('input', (e) => {
      const color = e.target.value;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.text_color = color;
        if (m.type !== 'textbox') return 'rebuild';
        m.set('fill', color);
      }, { expectedType: 'text', skipInspector: true });
    });

    document.getElementById('propTextFontFamily').addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val || val === gs.MIXED_VALUE) return;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.font_family = val;
        if (m.type !== 'textbox') return 'rebuild';
        m.set('fontFamily', val);
      }, { expectedType: 'text' });
    });

    document.getElementById('btnTextBold').addEventListener('click', () => {
      const members = gs.getActiveMembers('text');
      if (members.length === 0) return;
      const allBold = members.every((m) => m.widgetConfig?.style?.font_weight === 'bold' || m.fontWeight === 'bold');
      const newVal = allBold ? 'normal' : 'bold';
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.font_weight = newVal;
        if (m.type !== 'textbox') return 'rebuild';
        m.set('fontWeight', newVal);
      }, { expectedType: 'text' });
      const btn = document.getElementById('btnTextBold');
      btn.classList.remove('mixed');
      btn.classList.toggle('active', newVal === 'bold');
    });

    document.getElementById('btnTextItalic').addEventListener('click', () => {
      const members = gs.getActiveMembers('text');
      if (members.length === 0) return;
      const allItalic = members.every((m) => m.widgetConfig?.style?.font_style === 'italic' || m.fontStyle === 'italic');
      const newVal = allItalic ? 'normal' : 'italic';
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.font_style = newVal;
        if (m.type !== 'textbox') return 'rebuild';
        m.set('fontStyle', newVal);
      }, { expectedType: 'text' });
      const btn = document.getElementById('btnTextItalic');
      btn.classList.remove('mixed');
      btn.classList.toggle('active', newVal === 'italic');
    });

    document.querySelectorAll('#textFormattingGroup .btn-text-align').forEach(btn => {
      btn.addEventListener('click', () => {
        const align = btn.getAttribute('data-align');
        const ok = gs.applyToActive((m) => {
          m.widgetConfig.style = m.widgetConfig.style || {};
          m.widgetConfig.style.alignment = align;
          if (m.type !== 'textbox') return 'rebuild';
          m.set('textAlign', align);
        }, { expectedType: 'text' });
        if (!ok) return;
        document.querySelectorAll('#textFormattingGroup .btn-text-align').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    document.getElementById('selectPlaceholder').addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        const cur = m.widgetConfig.binding.template_string ?? m.widgetConfig.style.text ?? m.text ?? '';
        const next = cur ? `${cur} ${val}` : val;
        m.widgetConfig.style.text = next;
        m.widgetConfig.binding.template_string = next;
        if (m.type !== 'textbox') return 'rebuild';
        m.text = replacePlaceholders(next);
      }, { expectedType: 'text', updateInspector: true });
      e.target.value = '';
    });
  }

  function bindMetricsTableEvents() {
    const gs = ES.groupSelection;
    const { updateMetricsTableUI } = ES.inspector;

    document.getElementById('metricsFilterInput')?.addEventListener('input', () => {
      const members = gs.getActiveMembers('metrics_table');
      if (members.length > 0) {
        updateMetricsTableUI(members);
      }
    });

    document.getElementById('btnMetricsSelectAll')?.addEventListener('click', () => {
      gs.applyToActive((m) => {
        const snap = ES.getWidgetSnapshot ? ES.getWidgetSnapshot(m.widgetConfig) : state.snapshot;
        const mKeys = Object.keys(snap?.metrics || {});
        const vKeys = Object.keys(snap?.variables || {});
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        m.widgetConfig.binding.fields = [...mKeys, ...vKeys];
        return 'rebuild';
      }, { expectedType: 'metrics_table', rebuild: true, updateInspector: true });
    });

    document.getElementById('btnMetricsOnlyMetrics')?.addEventListener('click', () => {
      gs.applyToActive((m) => {
        const snap = ES.getWidgetSnapshot ? ES.getWidgetSnapshot(m.widgetConfig) : state.snapshot;
        const mKeys = Object.keys(snap?.metrics || {});
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        m.widgetConfig.binding.fields = [...mKeys];
        return 'rebuild';
      }, { expectedType: 'metrics_table', rebuild: true, updateInspector: true });
    });

    document.getElementById('btnMetricsClearAll')?.addEventListener('click', () => {
      gs.applyToActive((m) => {
        m.widgetConfig.binding = m.widgetConfig.binding || {};
        m.widgetConfig.binding.fields = [];
        return 'rebuild';
      }, { expectedType: 'metrics_table', rebuild: true, updateInspector: true });
    });

    document.getElementById('propMetricsFontSize')?.addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10);
      if (isNaN(sz) || sz < 6 || sz > 72) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.font_size = sz;
        return 'rebuild';
      }, { expectedType: 'metrics_table', rebuild: true });
    });

    document.getElementById('propMetricsTitleFontSize')?.addEventListener('change', (e) => {
      const sz = parseInt(e.target.value, 10);
      if (isNaN(sz) || sz < 6 || sz > 72) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.title_font_size = sz;
        return 'rebuild';
      }, { expectedType: 'metrics_table', rebuild: true });
    });
  }

  function bindSharedGroupStyleEvents() {
    const gs = ES.groupSelection;

    document.getElementById('propSharedFontSize')?.addEventListener('change', (e) => {
      const raw = e.target.value.trim();
      if (!raw || raw === gs.MIXED_VALUE) return;
      const sz = parseInt(raw, 10);
      if (isNaN(sz) || sz < 6 || sz > 120) return;
      gs.applyToActive((m) => gs.setSharedFontSize(m, sz));
    });

    document.getElementById('propSharedTitleFontSize')?.addEventListener('change', (e) => {
      const raw = e.target.value.trim();
      if (!raw || raw === gs.MIXED_VALUE) return;
      const sz = parseInt(raw, 10);
      if (isNaN(sz) || sz < 6 || sz > 120) return;
      gs.applyToActive((m) => gs.setSharedTitleFontSize(m, sz));
    });

    document.getElementById('propSharedFontFamily')?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val || val === gs.MIXED_VALUE) return;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => gs.setSharedFontFamily(m, val));
    });

    document.getElementById('propSharedColor')?.addEventListener('input', (e) => {
      const val = e.target.value;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => gs.setSharedColor(m, val), { skipInspector: true });
    });
  }

  function bindExportEvents() {
    document.getElementById('btnExportPng')?.addEventListener('click', () => ES.exportFile('png'));
    document.getElementById('btnExportPdf')?.addEventListener('click', () => ES.exportFile('pdf'));
    document.getElementById('btnCopyClipboard')?.addEventListener('click', () => ES.copyClipboard());
    document.getElementById('btnSaveTemplate')?.addEventListener('click', () => ES.saveTemplateFile());
    document.getElementById('btnLoadTemplate')?.addEventListener('click', () => ES.loadTemplateFile());
  }

  function bindWidgetBorderBgEvents() {
    const gs = ES.groupSelection;

    document.getElementById('propWidgetBgEnabled')?.addEventListener('change', (e) => {
      const checked = e.target.checked;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.show_bg = checked;
        m.widgetConfig.style.show_card = checked || Boolean(m.widgetConfig.style.show_border);
        if (checked && m.widgetConfig.style.bg_opacity === 0) {
          m.widgetConfig.style.bg_opacity = 1.0;
        }
        return 'rebuild';
      }, { rebuild: true });
    });

    document.getElementById('propWidgetBgColor')?.addEventListener('input', (e) => {
      const color = e.target.value;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.bg_color = color;
        if (m.widgetConfig.style.show_bg === undefined && m.widgetType === 'text') {
          m.widgetConfig.style.show_bg = true;
          m.widgetConfig.style.show_card = true;
        }
        return 'rebuild';
      }, { rebuild: true, skipInspector: true });
    });

    document.getElementById('btnResetWidgetBg')?.addEventListener('click', () => {
      const pal = ES.getPalette ? ES.getPalette(state.currentTheme) : {};
      const defaultBg = pal.bg_card || '#1A1A1E';
      const el = document.getElementById('propWidgetBgColor');
      if (el) {
        el.classList.remove('is-mixed');
        el.value = defaultBg;
      }
      gs.applyToActive((m) => {
        if (m.widgetConfig?.style) delete m.widgetConfig.style.bg_color;
        return 'rebuild';
      }, { rebuild: true });
    });

    document.getElementById('propWidgetBgOpacity')?.addEventListener('input', (e) => {
      const pct = Math.max(0, Math.min(100, parseInt(e.target.value, 10) || 0));
      const lbl = document.getElementById('propWidgetBgOpacityVal');
      if (lbl) lbl.textContent = `${pct}%`;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.bg_opacity = pct / 100;
        if (pct > 0 && m.widgetConfig.style.show_bg === undefined && m.widgetType === 'text') {
          m.widgetConfig.style.show_bg = true;
          m.widgetConfig.style.show_card = true;
        }
        return 'rebuild';
      }, { rebuild: true, skipInspector: true });
    });

    document.getElementById('propWidgetBorderEnabled')?.addEventListener('change', (e) => {
      const checked = e.target.checked;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.show_border = checked;
        if (checked && (!m.widgetConfig.style.border_width || m.widgetConfig.style.border_width <= 0)) {
          m.widgetConfig.style.border_width = 1;
        }
        m.widgetConfig.style.show_card = checked || Boolean(m.widgetConfig.style.show_bg);
        return 'rebuild';
      }, { rebuild: true });
    });

    document.getElementById('propWidgetBorderColor')?.addEventListener('input', (e) => {
      const color = e.target.value;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.border_color = color;
        if (m.widgetConfig.style.show_border === undefined && m.widgetType === 'text') {
          m.widgetConfig.style.show_border = true;
          m.widgetConfig.style.border_width = m.widgetConfig.style.border_width || 1;
          m.widgetConfig.style.show_card = true;
        }
        return 'rebuild';
      }, { rebuild: true, skipInspector: true });
    });

    document.getElementById('btnResetWidgetBorder')?.addEventListener('click', () => {
      const pal = ES.getPalette ? ES.getPalette(state.currentTheme) : {};
      const defaultBorder = pal.border_card || '#2E2E36';
      const el = document.getElementById('propWidgetBorderColor');
      if (el) {
        el.classList.remove('is-mixed');
        el.value = defaultBorder;
      }
      gs.applyToActive((m) => {
        if (m.widgetConfig?.style) delete m.widgetConfig.style.border_color;
        return 'rebuild';
      }, { rebuild: true });
    });

    document.getElementById('propWidgetBorderWidth')?.addEventListener('change', (e) => {
      const bw = parseInt(e.target.value, 10);
      if (isNaN(bw) || bw < 0 || bw > 20) return;
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.border_width = bw;
        m.widgetConfig.style.show_border = bw > 0;
        if (bw > 0) m.widgetConfig.style.show_card = true;
        return 'rebuild';
      }, { rebuild: true });
    });

    document.getElementById('propWidgetBorderStyle')?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val || val === gs.MIXED_VALUE) return;
      e.target.classList.remove('is-mixed');
      gs.applyToActive((m) => {
        m.widgetConfig.style = m.widgetConfig.style || {};
        m.widgetConfig.style.border_style = val;
        if (m.widgetConfig.style.show_border === undefined && m.widgetType === 'text') {
          m.widgetConfig.style.show_border = true;
          m.widgetConfig.style.border_width = m.widgetConfig.style.border_width || 1;
          m.widgetConfig.style.show_card = true;
        }
        return 'rebuild';
      }, { rebuild: true });
    });
  }

  function setupEventListeners() {
    bindToolbarEvents();
    bindCanvasPropsEvents();
    bindContextMenuEvents();
    bindWidgetCommonEvents();
    bindWidgetBorderBgEvents();
    bindPlotAndCursorEvents();
    bindTextAndMathEvents();
    bindMetricsTableEvents();
    bindSharedGroupStyleEvents();
    bindExportEvents();
  }

  ES.events = {
    setupKeyboardShortcuts,
    setupEventListeners,
  };
})();
