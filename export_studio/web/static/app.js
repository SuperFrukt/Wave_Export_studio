/**
 * Export Studio — Interactive Fabric.js Web Editor Engine
 * Обеспечивает автономное интерактивное редактирование холста с 60+ FPS,
 * осями координат, интерактивными курсорами (X1, X2, Y1, Y2), зуммированием (Fit to Screen / Wheel Zoom),
 * масштабированием курсоров при изменении размера графика, редактированием названий кривых,
 * и универсальным парсером чисел с приставками СИ, запятыми и исправлением опечаток раскладки (ь -> m, r -> к).
 */

(function () {
  'use strict';

  const ES = window.ExportStudio;
  const {
    state,
    DEFAULT_PALETTES,
    createDemoSnapshot,
    getPalette,
    showStatus,
  } = ES;
  const {
    parseSIValue,
    parseEngineeringNumber,
    formatSi,
    calculateAutoYLimits,
    findTrace,
    formatFreq,
    getTraceYAtX,
    replacePlaceholders,
  } = ES.utils;
  const {
    initFabricCanvas,
    setZoomLevel,
    fitCanvasToViewport,
    startPanning,
    doPanning,
    stopPanning,
    applyPanTransform,
    resetPan,
    updateGridDisplay,
    toggleGridDisplay,
    toggleGridSnap,
  } = ES.viewport;
  const {
    toggleLockSelectedWidget,
    copySelected,
    paste,
    duplicateSelected,
    alignSelectedWidget,
    showContextMenu,
    hideContextMenu,
    onObjectScalingHandler,
    updatePlotCursorsDuringScaling,
    onObjectMovingHandler,
    shiftPlotCursors,
    handleSmartGuides,
    renderSmartGuides,
    onObjectModified,
  } = ES.interactions;
  const {
    VARIABLE_LABELS_RU,
    applyTemplateToCanvas,
    createFabricWidget,
    createTextWidget,
    resolveMetricsTableRows,
    createMetricsTableWidget,
    createMathWidget,
    syncObjectToTemplate,
    recalcZOrders,
  } = ES.widgets;
  const { createPlotWidget } = ES.plot;
  const {
    createPlotCursors,
    createSingleXCursor,
    createSingleYCursor,
    removePlotCursors,
    removeAllPlotCursors,
    handlePlotCursorMoving,
    createCursorInfoWidget,
    updateAllCursorInfoWidgets,
  } = ES.cursors;
  const {
    onObjectSelected,
    onSelectionCleared,
    showCanvasPropsPanel,
    updateInspectorFromSelectedObject,
    updateCursorReadouts,
    updateCursorInputFields,
    refreshWidget,
  } = ES.inspector;
  const {
    setupKeyboardShortcuts,
    setupEventListeners,
  } = ES.events;

  // ── ИНИЦИАЛИЗАЦИЯ И СВЯЗЬ С PYWEBVIEW ───────────────────────────────────────
  async function initApp() {
    state.palettes = DEFAULT_PALETTES;
    ES.logger?.init?.();
    document.getElementById('btnFooterLogs')?.addEventListener('click', () => {
      const counts = ES.logger?.getCounts?.();
      ES.diagnosticsModal?.open?.(counts?.errors > 0 ? 'report' : 'logs');
    });
    initFabricCanvas();
    ES.commands?.registerDefaultCommands?.();
    ES.inspector?.register?.();
    ES.layersPanel?.register?.();
    ES.snapshotPanel?.register?.();
    ES.menubar?.init?.();
    ES.toolbar?.init?.();
    setupEventListeners();
    setupKeyboardShortcuts();
    await ES.workbench?.init?.();

    if (window.pywebview?.api) {
      await loadDataFromBridge();
    } else {
      window.addEventListener('pywebviewready', async () => {
        await loadDataFromBridge();
      });
      setTimeout(() => {
        if (!state.snapshot) {
          loadFallbackData();
        }
      }, 500);
    }

    window.addEventListener('resize', () => {
      fitCanvasToViewport();
    });
  }

  async function loadDataFromBridge() {
    try {
      showStatus('Синхронизация с Python...');
      const bridge = window.pywebview.api;
      
      const [snapsState, tmpl, pals, projInfo, recentRes] = await Promise.all([
        bridge.get_snapshots_state?.().catch(() => null),
        bridge.get_template(),
        bridge.get_theme_palettes().catch(() => null),
        bridge.get_project_info?.().catch(() => null),
        bridge.get_recent_projects?.().catch(() => null),
      ]);

      state.traceLodCache = {};
      state.traceLodInFlight = {};
      state.cursorExactYCache = {};
      state.cursorExactYInFlight = {};
      if (snapsState?.snapshots) {
        applySnapshotsState(snapsState);
      } else {
        const snap = await bridge.get_snapshot_data();
        state.snapshot = snap;
        if (snap) {
          state.activeSnapshotId = 'snap_1';
          state.snapshots = {
            snap_1: {
              snapshot_id: 'snap_1',
              name: snap.session?.title || 'Основной снимок',
              data: snap,
            },
          };
        }
      }
      state.template = tmpl;
      if (pals && Object.keys(pals).length > 0) {
        state.palettes = pals;
      }
      if (tmpl?.canvas?.theme) {
        state.currentTheme = tmpl.canvas.theme;
      }
      if (projInfo) {
        state.currentProjectPath = projInfo.path || null;
        state.currentProjectName = projInfo.name || 'Без имени';
      }
      if (recentRes?.recent) {
        state.recentProjects = recentRes.recent;
      }

      await ES.workbench?.loadFromBridge?.();
      applyTemplateToCanvas(state.template);
      state.undoStack = [];
      state.redoStack = [];
      saveUndoState();
      setProjectDirty(false);
      updateSnapshotInfoUI();
      ES.snapshotPanel?.refresh?.();
      ES.layersPanel?.refresh?.();
      ES.commands?.refreshStates?.();
      if (projInfo?.editor_state && Object.keys(projInfo.editor_state).length > 0) {
        applyProjectEditorState(projInfo.editor_state);
      } else {
        fitCanvasToViewport();
      }
      showStatus('Готов к работе');
      ES.logger?.info?.('app', `Данные загружены (снимков: ${Object.keys(state.snapshots || {}).length}, проект: ${state.currentProjectName})`);
    } catch (e) {
      console.error('Ошибка загрузки данных через мост:', e);
      ES.logger?.error?.('bridge', `Ошибка загрузки данных через мост: ${e.message}`, e.stack);
      loadFallbackData();
    }
  }

  function loadFallbackData() {
    state.snapshot = createDemoSnapshot();
    state.activeSnapshotId = 'snap_1';
    state.snapshots = {
      snap_1: {
        snapshot_id: 'snap_1',
        name: state.snapshot.session?.title || 'Демо-снимок',
        data: state.snapshot,
      },
    };
    state.template = {
      template_id: 'preset_standard_scope',
      name: 'Стандартный шаблон',
      canvas: { width: 1920, height: 1080, theme: 'dark', grid_snap: true, grid_size: 20 },
      widgets: [
        {
          widget_id: 'header_text',
          widget_type: 'text',
          rect: [40, 20, 1100, 40],
          z_order: 1,
          style: { text: '{session.title} — {device.model}', font_size: 22, text_color: '#00E5FF', font_weight: 'bold' }
        },
        {
          widget_id: 'main_plot',
          widget_type: 'plot',
          title: 'ОСЦИЛЛОГРАММА (ВРЕМЕННАЯ ОБЛАСТЬ)',
          rect: [40, 80, 1340, 950],
          z_order: 2,
          style: { title_align: 'center', title_font_size: 18 },
          binding: {
            trace_ids: ['ch1', 'ch2'],
            auto_x: true, auto_y: true,
            cursors: { mode: 'XY', source: 'ch1', x1: 0.0005, x2: 0.0018, y1: -0.8, y2: 1.2 }
          }
        },
        {
          widget_id: 'cursor_info_1',
          widget_type: 'cursor_info',
          title: 'КУРСОРНЫЕ ИЗМЕРЕНИЯ',
          rect: [1410, 80, 470, 160],
          z_order: 3,
          binding: { plot_id: 'main_plot' }
        },
        {
          widget_id: 'formula_thd',
          widget_type: 'math',
          title: 'РАСЧЕТНАЯ ФОРМУЛА',
          rect: [1410, 260, 470, 140],
          z_order: 4,
          style: { formula: 'THD = \\frac{\\sqrt{U_2^2 + U_3^2 + \\dots}}{U_1} \\cdot 100\\%', font_size: 20, color: '#00E5FF' }
        }
      ]
    };
    applyTemplateToCanvas(state.template);
    saveUndoState();
    updateSnapshotInfoUI();
    ES.snapshotPanel?.refresh?.();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
    fitCanvasToViewport();
    showStatus('Режим автономной отладки');
  }


  // ── ИСТОРИЯ ДЕЙСТВИЙ (UNDO / REDO) ────────────────────────────────────────
  function setProjectDirty(dirty) {
    state.isDirty = Boolean(dirty);
    if (window.pywebview?.api?.set_project_dirty) {
      window.pywebview.api.set_project_dirty(state.isDirty, state.currentProjectName).catch(() => {});
    }
  }

  function saveUndoState() {
    if (!state.template) return;
    const jsonStr = JSON.stringify(state.template);
    if (state.undoStack.length > 0 && state.undoStack[state.undoStack.length - 1] === jsonStr) {
      return;
    }
    const hadHistory = state.undoStack.length > 0;
    state.undoStack.push(jsonStr);
    if (state.undoStack.length > state.maxHistory) state.undoStack.shift();
    state.redoStack = [];
    if (hadHistory) {
      setProjectDirty(true);
    }
    ES.commands?.refreshStates?.();
  }

  function undo() {
    if (state.undoStack.length <= 1) return;
    const current = state.undoStack.pop();
    state.redoStack.push(current);
    const prev = state.undoStack[state.undoStack.length - 1];
    state.template = JSON.parse(prev);
    applyTemplateToCanvas(state.template);
    fitCanvasToViewport();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
    showStatus('Действие отменено');
  }

  function redo() {
    if (state.redoStack.length === 0) return;
    const next = state.redoStack.pop();
    state.undoStack.push(next);
    state.template = JSON.parse(next);
    applyTemplateToCanvas(state.template);
    fitCanvasToViewport();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
    showStatus('Действие повторено');
  }

  // ── ДОБАВЛЕНИЕ И УДАЛЕНИЕ ВИДЖЕТОВ ─────────────────────────────────────────
  function addWidget(type) {
    if (!state.template) return;
    const wId = `${type}_${Date.now().toString(36)}`;
    const pal = getPalette(state.currentTheme);
    const isLightTheme = state.currentTheme === 'light' || state.currentTheme === 'print_bw';
    let newWidget = null;

    if (type === 'text') {
      newWidget = {
        widget_id: wId, widget_type: 'text',
        rect: [100, 100, 400, 40], z_order: state.template.widgets.length + 1,
        style: { text: 'Новая текстовая надпись', font_size: 18, text_color: pal.text_primary || '#F8FAFC' }
      };
    } else if (type === 'math') {
      newWidget = {
        widget_id: wId, widget_type: 'math',
        title: 'ФОРМУЛА',
        rect: [120, 120, 360, 120], z_order: state.template.widgets.length + 1,
        style: {
          formula: '\\Delta U = U_{\\max} - U_{\\min}',
          font_size: 22,
          color: isLightTheme ? (pal.text_primary || '#0F172A') : (pal.trace_colors?.[1] || '#00E5FF'),
        }
      };
    } else if (type === 'plot') {
      const allTraces = state.snapshot?.traces ? Object.keys(state.snapshot.traces) : [];
      newWidget = {
        widget_id: wId, widget_type: 'plot',
        title: 'ОСЦИЛЛОГРАММА СИГНАЛА',
        rect: [80, 80, 840, 520], z_order: state.template.widgets.length + 1,
        style: { title_align: 'center', title_font_size: 18 },
        binding: {
          trace_ids: allTraces.slice(0, 2),
          auto_x: true, auto_y: true,
          cursors: { mode: 'XY', source: allTraces[0] || 'ch1' }
        }
      };
    } else if (type === 'metrics_table') {
      const defaultFields = state.snapshot?.metrics ? Object.keys(state.snapshot.metrics) : [];
      newWidget = {
        widget_id: wId, widget_type: 'metrics_table',
        title: 'ПАРАМЕТРЫ И МЕТАДАННЫЕ',
        rect: [140, 140, 480, 360], z_order: state.template.widgets.length + 1,
        style: { show_card: true, font_size: 14, title_font_size: 15 },
        binding: { fields: defaultFields }
      };
    } else if (type === 'cursor_info') {
      const firstPlot = state.template.widgets.find(w => w.widget_type === 'plot');
      newWidget = {
        widget_id: wId, widget_type: 'cursor_info',
        title: 'КУРСОРНЫЕ ИЗМЕРЕНИЯ',
        rect: [140, 140, 360, 140], z_order: state.template.widgets.length + 1,
        binding: { plot_id: firstPlot ? firstPlot.widget_id : '' }
      };
    }

    if (newWidget) {
      state.template.widgets.push(newWidget);
      createFabricWidget(newWidget);
      saveUndoState();

      const fObj = state.canvas.getObjects().find(o => o.widgetId === wId);
      if (fObj) {
        state.canvas.setActiveObject(fObj);
        state.canvas.requestRenderAll();
      }
      showStatus(`Добавлен виджет ${type}`);
    }
  }

  function deleteSelectedWidget() {
    const active = state.canvas.getActiveObject();
    if (!active) return;

    if (active.type === 'activeSelection') {
      active.forEachObject(obj => {
        if (obj.widgetId) {
          if (obj.widgetType === 'plot') removePlotCursors(obj.widgetId);
          state.template.widgets = state.template.widgets.filter(w => w.widget_id !== obj.widgetId);
        }
        state.canvas.remove(obj);
      });
      state.canvas.discardActiveObject();
    } else if (active.widgetId) {
      if (active.widgetType === 'plot') removePlotCursors(active.widgetId);
      state.template.widgets = state.template.widgets.filter(w => w.widget_id !== active.widgetId);
      state.canvas.remove(active);
    }

    state.canvas.requestRenderAll();
    showCanvasPropsPanel();
    saveUndoState();
    showStatus('Виджет удален');
  }

  // ── ЭКСПОРТ И БУФЕР ОБМЕНА ────────────────────────────────────────────────
  function captureCanvasDataUrl(multiplier = 1.5) {
    if (!state.canvas) return null;
    const origW = state.template?.canvas?.width || 1920;
    const origH = state.template?.canvas?.height || 1080;
    const prevW = state.canvas.getWidth();
    const prevH = state.canvas.getHeight();
    const prevZoom = state.canvas.getZoom();
    const prevActive = state.canvas.getActiveObject();
    const prevGuides = { x: state.guides?.x ?? null, y: state.guides?.y ?? null };
    const prevActiveIds = prevActive
      ? (prevActive.type === 'activeSelection'
          ? prevActive.getObjects().filter((o) => o.widgetId).map((o) => o.widgetId)
          : (prevActive.widgetId ? [prevActive.widgetId] : []))
      : [];
    const prevGroupId = prevActive?.logicalGroupId || null;

    let dataUrl = null;
    try {
      if (state.guides) {
        state.guides.x = null;
        state.guides.y = null;
      }
      state.canvas.discardActiveObject();
      state.canvas.setDimensions({ width: origW, height: origH });
      state.canvas.setZoom(1);
      state.canvas.renderAll();

      dataUrl = state.canvas.toDataURL({
        format: 'png',
        multiplier,
      });
    } catch (err) {
      console.warn('WYSIWYG toDataURL fallback to Python renderer:', err);
      dataUrl = null;
    } finally {
      state.canvas.setDimensions({ width: prevW, height: prevH });
      state.canvas.setZoom(prevZoom);
      if (state.guides) {
        state.guides.x = prevGuides.x;
        state.guides.y = prevGuides.y;
      }
      if (prevGroupId && ES.interactions?.selectLogicalGroup) {
        ES.interactions.selectLogicalGroup(prevGroupId);
      } else if (prevActiveIds.length > 1) {
        const objs = prevActiveIds
          .map((id) => state.canvas.getObjects().find((o) => o.widgetId === id))
          .filter(Boolean);
        if (objs.length > 1) {
          state.canvas.setActiveObject(new fabric.ActiveSelection(objs, { canvas: state.canvas }));
        }
      } else if (prevActiveIds.length === 1) {
        const obj = state.canvas.getObjects().find((o) => o.widgetId === prevActiveIds[0]);
        if (obj) state.canvas.setActiveObject(obj);
      }
      state.canvas.requestRenderAll();
    }
    return dataUrl;
  }

  async function exportFile(fmt) {
    showStatus(`Экспорт в ${fmt.toUpperCase()}...`);
    const dataUrl = captureCanvasDataUrl(1.5);
    if (window.pywebview?.api) {
      try {
        const res = await window.pywebview.api.export_file(fmt, state.template, null, dataUrl);
        if (res.success) {
          ES.logger?.info?.('export', `Файл сохранён (${fmt}): ${res.path}`);
          showStatus(`Файл сохранен: ${res.path}`);
        } else if (res.canceled) {
          showStatus('Экспорт отменен');
        } else {
          ES.logger?.error?.('export', `Ошибка экспорта (${fmt}): ${res.error}`);
          showStatus(`Ошибка: ${res.error}`);
        }
      } catch (e) {
        ES.logger?.error?.('export', `Исключение при экспорте (${fmt}): ${e.message}`, e.stack);
        showStatus(`Ошибка экспорта: ${e.message}`);
      }
    } else if (dataUrl) {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `report.${fmt === 'pdf' ? 'png' : fmt}`;
      a.click();
      showStatus('Экспорт выполнен через браузер');
    }
  }

  async function copyClipboard() {
    showStatus('Копирование в буфер обмена...');
    const dataUrl = captureCanvasDataUrl(1.5);
    if (window.pywebview?.api) {
      try {
        const res = await window.pywebview.api.copy_to_clipboard(state.template, dataUrl);
        if (res.success) {
          showStatus('Скопировано в буфер обмена Windows!');
        } else {
          showStatus(`Ошибка: ${res.error || res.message}`);
        }
      } catch (e) {
        showStatus(`Ошибка: ${e.message}`);
      }
    } else {
      showStatus('Копирование доступно в приложении Export Studio');
    }
  }

  async function saveTemplateFile() {
    if (window.pywebview?.api) {
      const res = await window.pywebview.api.save_template_file(state.template);
      if (res.success) showStatus(`Шаблон сохранен: ${res.path}`);
    } else {
      const blob = new Blob([JSON.stringify(state.template, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'template.json';
      a.click();
    }
  }

  async function loadTemplateFile() {
    if (window.pywebview?.api) {
      const res = await window.pywebview.api.load_template_file();
      if (res.success && res.template) {
        state.template = res.template;
        applyTemplateToCanvas(state.template);
        saveUndoState();
        fitCanvasToViewport();
        showStatus('Шаблон успешно загружен');
      }
    }
  }

  // ── ПРОЕКТЫ (.esproj) ─────────────────────────────────────────────────────
  function collectProjectEditorState() {
    return {
      showGrid: Boolean(state.showGrid),
      gridSnap: Boolean(state.gridSnap),
      gridSize: Number(state.gridSize) || 20,
      zoomLevel: Number(state.zoomLevel) || 1.0,
    };
  }

  function applyProjectEditorState(edState) {
    if (!edState || typeof edState !== 'object') {
      fitCanvasToViewport();
      return;
    }
    if (typeof edState.showGrid === 'boolean') state.showGrid = edState.showGrid;
    if (typeof edState.gridSnap === 'boolean') state.gridSnap = edState.gridSnap;
    if (typeof edState.gridSize === 'number') state.gridSize = edState.gridSize;
    ES.viewport?.updateGridDisplay?.();
    if (typeof edState.zoomLevel === 'number' && edState.zoomLevel > 0.1) {
      ES.viewport?.setZoomLevel?.(edState.zoomLevel);
    } else {
      fitCanvasToViewport();
    }
  }

  async function newProject() {
    if (state.isDirty) {
      const proceed = window.confirm('Есть несохранённые изменения. Создать новый проект без сохранения?');
      if (!proceed) return;
    }
    if (window.pywebview?.api?.new_project) {
      const res = await window.pywebview.api.new_project();
      if (res.success && res.template) {
        state.currentProjectPath = null;
        state.currentProjectName = res.name || 'Без имени';
        state.traceLodCache = {};
        state.traceLodInFlight = {};
        state.cursorExactYCache = {};
        state.cursorExactYInFlight = {};
        if (res.snapshots_state) applySnapshotsState(res.snapshots_state);
        else if (res.snapshot) state.snapshot = res.snapshot;
        state.template = res.template;
        applyTemplateToCanvas(state.template);
        state.undoStack = [];
        state.redoStack = [];
        saveUndoState();
        setProjectDirty(false);
        updateSnapshotInfoUI();
        ES.snapshotPanel?.refresh?.();
        ES.layersPanel?.refresh?.();
        ES.commands?.refreshStates?.();
        fitCanvasToViewport();
        showStatus('Создан новый проект');
      }
    }
  }

  async function saveProject() {
    if (!window.pywebview?.api?.save_project) {
      showStatus('Сохранение проектов доступно в приложении Export Studio');
      return;
    }
    showStatus('Сохранение проекта...');
    const edState = collectProjectEditorState();
    const thumbUrl = captureCanvasDataUrl(0.35);
    const res = await window.pywebview.api.save_project(state.template, edState, thumbUrl);
    if (res.success) {
      state.currentProjectPath = res.path;
      state.currentProjectName = res.name || state.currentProjectName;
      if (res.recent) state.recentProjects = res.recent;
      setProjectDirty(false);
      showStatus(`Проект сохранён: ${res.path}`);
    } else if (res.canceled) {
      showStatus('Сохранение проекта отменено');
    } else {
      showStatus(`Ошибка сохранения проекта: ${res.error}`);
    }
  }

  async function saveProjectAs() {
    if (!window.pywebview?.api?.save_project_as) {
      showStatus('Сохранение проектов доступно в приложении Export Studio');
      return;
    }
    showStatus('Сохранение проекта как...');
    const edState = collectProjectEditorState();
    const thumbUrl = captureCanvasDataUrl(0.35);
    const res = await window.pywebview.api.save_project_as(state.template, edState, thumbUrl);
    if (res.success) {
      state.currentProjectPath = res.path;
      state.currentProjectName = res.name || state.currentProjectName;
      if (res.recent) state.recentProjects = res.recent;
      setProjectDirty(false);
      showStatus(`Проект сохранён: ${res.path}`);
    } else if (res.canceled) {
      showStatus('Сохранение проекта отменено');
    } else {
      showStatus(`Ошибка сохранения проекта: ${res.error}`);
    }
  }

  async function openProject(filePath = null) {
    if (!window.pywebview?.api?.open_project) {
      showStatus('Открытие проектов доступно в приложении Export Studio');
      return;
    }
    if (state.isDirty) {
      const proceed = window.confirm('Есть несохранённые изменения. Открыть другой проект без сохранения?');
      if (!proceed) return;
    }
    showStatus('Открытие проекта...');
    const res = await window.pywebview.api.open_project(filePath);
    if (res.success) {
      state.currentProjectPath = res.path || null;
      state.currentProjectName = res.name || 'Без имени';
      state.traceLodCache = {};
      state.traceLodInFlight = {};
      state.cursorExactYCache = {};
      state.cursorExactYInFlight = {};
      if (res.recent) state.recentProjects = res.recent;
      if (res.snapshots_state) applySnapshotsState(res.snapshots_state);
      else if (res.snapshot) state.snapshot = res.snapshot;
      if (res.template) state.template = res.template;
      if (res.template?.canvas?.theme) state.currentTheme = res.template.canvas.theme;

      applyTemplateToCanvas(state.template);
      state.undoStack = [];
      state.redoStack = [];
      saveUndoState();
      setProjectDirty(false);
      updateSnapshotInfoUI();
      ES.snapshotPanel?.refresh?.();
      ES.layersPanel?.refresh?.();
      ES.commands?.refreshStates?.();
      applyProjectEditorState(res.editor_state);
      showStatus(`Открыт проект: ${state.currentProjectName}`);
    } else if (res.canceled) {
      showStatus('Открытие проекта отменено');
    } else {
      showStatus(`Ошибка открытия проекта: ${res.error}`);
    }
  }

  async function clearRecentProjects() {
    if (window.pywebview?.api?.clear_recent_projects) {
      await window.pywebview.api.clear_recent_projects();
    }
    state.recentProjects = [];
    showStatus('Список недавних проектов очищен');
  }

  // ── МЕНЕДЖЕР СНИМКОВ ПРОЕКТА ──────────────────────────────────────────────
  function applySnapshotsState(snapshotsState) {
    if (!snapshotsState || !snapshotsState.snapshots) return;
    state.snapshots = snapshotsState.snapshots;
    state.activeSnapshotId = snapshotsState.active_snapshot_id || Object.keys(state.snapshots)[0] || 'snap_1';
    state.snapshot = state.snapshots[state.activeSnapshotId]?.data || state.snapshot;
  }

  function getWidgetSnapshot(cfg) {
    const sid = cfg?.binding?.snapshot_id;
    if (sid && state.snapshots?.[sid]?.data) {
      return state.snapshots[sid].data;
    }
    return state.snapshot;
  }

  function resolveTraceRef(traceRef, defaultSnapshotId) {
    const refStr = String(traceRef || '');
    if (refStr.includes(':')) {
      const idx = refStr.indexOf(':');
      const sid = refStr.slice(0, idx);
      const tid = refStr.slice(idx + 1);
      const snapEntry = state.snapshots?.[sid];
      return {
        snapshotId: sid,
        traceId: tid,
        trace: snapEntry?.data?.traces?.[tid] || null,
        snapshotName: snapEntry?.name || sid,
        isExternal: true,
      };
    }
    const sid = defaultSnapshotId || state.activeSnapshotId;
    const snap = (sid && state.snapshots?.[sid]?.data) ? state.snapshots[sid].data : state.snapshot;
    return {
      snapshotId: sid,
      traceId: refStr,
      trace: snap?.traces?.[refStr] || null,
      snapshotName: state.snapshots?.[sid]?.name || '',
      isExternal: false,
    };
  }

  async function addSnapshotFromFile(filePath = null) {
    if (!window.pywebview?.api?.add_snapshot_from_file) {
      showStatus('Импорт снимков доступен в приложении Export Studio');
      return;
    }
    showStatus('Импорт снимка...');
    const res = await window.pywebview.api.add_snapshot_from_file(filePath);
    if (res.success && res.snapshots_state) {
      applySnapshotsState(res.snapshots_state);
      setProjectDirty(true);
      ES.snapshotPanel?.refresh?.();
      const active = state.canvas?.getActiveObject?.();
      if (active) ES.inspector?.updateInspectorFromSelectedObject?.(active);
      showStatus(`Добавлено снимков: ${(res.added_ids || []).length}`);
    } else if (res.canceled) {
      showStatus('Импорт снимка отменён');
    } else {
      showStatus(`Ошибка импорта снимка: ${res.error}`);
    }
  }

  async function setActiveSnapshot(snapshotId) {
    if (!window.pywebview?.api?.set_active_snapshot) return;
    const res = await window.pywebview.api.set_active_snapshot(snapshotId);
    if (res.success && res.snapshots_state) {
      applySnapshotsState(res.snapshots_state);
      setProjectDirty(true);
      applyTemplateToCanvas(state.template);
      updateSnapshotInfoUI();
      ES.snapshotPanel?.refresh?.();
      ES.layersPanel?.refresh?.();
      showStatus(`Основной снимок: ${state.snapshots[snapshotId]?.name || snapshotId}`);
    }
  }

  async function renameSnapshot(snapshotId, newName) {
    if (!window.pywebview?.api?.rename_snapshot) return;
    const res = await window.pywebview.api.rename_snapshot(snapshotId, newName);
    if (res.success && res.snapshots_state) {
      applySnapshotsState(res.snapshots_state);
      setProjectDirty(true);
      ES.snapshotPanel?.refresh?.();
      const active = state.canvas?.getActiveObject?.();
      if (active) ES.inspector?.updateInspectorFromSelectedObject?.(active);
      showStatus(`Снимок переименован: ${newName}`);
    }
  }

  async function deleteSnapshot(snapshotId) {
    if (!window.pywebview?.api?.delete_snapshot) return;
    const res = await window.pywebview.api.delete_snapshot(snapshotId);
    if (res.success && res.snapshots_state) {
      state.traceLodCache = {};
      state.traceLodInFlight = {};
      state.cursorExactYCache = {};
      state.cursorExactYInFlight = {};
      applySnapshotsState(res.snapshots_state);
      // Очищаем ссылки на удалённый снимок в виджетах
      if (state.template?.widgets) {
        state.template.widgets.forEach((w) => {
          if (w.binding?.snapshot_id === snapshotId) {
            delete w.binding.snapshot_id;
          }
          if (Array.isArray(w.binding?.trace_ids)) {
            w.binding.trace_ids = w.binding.trace_ids.filter((tid) => !String(tid).startsWith(`${snapshotId}:`));
          }
        });
      }
      setProjectDirty(true);
      applyTemplateToCanvas(state.template);
      saveUndoState();
      updateSnapshotInfoUI();
      ES.snapshotPanel?.refresh?.();
      ES.layersPanel?.refresh?.();
      showStatus('Снимок удалён из проекта');
    } else if (res.error) {
      showStatus(res.error);
    }
  }

  function updateCanvasDimensions(w, h) {
    const origLbl = document.getElementById('canvasSizeLabel');
    if (origLbl) origLbl.textContent = `${w} × ${h} px`;
    const wIn = document.getElementById('canvasWidthInput');
    const hIn = document.getElementById('canvasHeightInput');
    if (wIn) wIn.value = w;
    if (hIn) hIn.value = h;
  }

  function updateThemeSelectorUI() {
    const sel = document.getElementById('selectTheme');
    if (sel) sel.value = state.currentTheme;
    document.body.className = `theme-${state.currentTheme}`;
  }

  function updateSnapshotInfoUI() {
    if (!state.snapshot) return;
    document.getElementById('snapDevice').textContent = `${state.snapshot.device?.vendor || ''} ${state.snapshot.device?.model || ''}`;
    document.getElementById('snapTitle').textContent = state.snapshot.session?.title || '-';
    document.getElementById('snapTracesCount').textContent = Object.keys(state.snapshot.traces || {}).length;
    document.getElementById('snapMetricsCount').textContent = Object.keys(state.snapshot.metrics || {}).length;
  }

  Object.assign(ES, {
    onObjectSelected,
    onSelectionCleared,
    updateInspectorFromSelectedObject,
    saveUndoState,
    undo,
    redo,
    addWidget,
    deleteSelectedWidget,
    createFabricWidget,
    syncObjectToTemplate,
    refreshWidget,
    handlePlotCursorMoving,
    updateCanvasDimensions,
    updateThemeSelectorUI,
    updateCursorReadouts,
    updateCursorInputFields,
    exportFile,
    copyClipboard,
    saveTemplateFile,
    loadTemplateFile,
    newProject,
    saveProject,
    saveProjectAs,
    openProject,
    clearRecentProjects,
    setProjectDirty,
    applySnapshotsState,
    getWidgetSnapshot,
    resolveTraceRef,
    addSnapshotFromFile,
    setActiveSnapshot,
    renameSnapshot,
    deleteSnapshot,
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
