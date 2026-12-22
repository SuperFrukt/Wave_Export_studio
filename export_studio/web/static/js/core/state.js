/**
 * Export Studio — Глобальное состояние редактора и палитры тем
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});

  const DEFAULT_PALETTES = {
    dark: {
      bg_canvas: '#121214', bg_card: '#1A1A1E', border_card: '#2E2E36',
      text_primary: '#FFFFFF', text_secondary: '#94A3B8',
      grid_major: '#33333F', grid_minor: '#23232B', axis_line: '#444452',
      plot_bg: '#0A0A0C',
      trace_colors: ['#FFD700', '#00E5FF', '#FF5252', '#69F0AE'],
    },
    light: {
      bg_canvas: '#F8F9FA', bg_card: '#FFFFFF', border_card: '#CBD5E1',
      text_primary: '#0F172A', text_secondary: '#334155',
      grid_major: '#CBD5E1', grid_minor: '#E2E8F0', axis_line: '#64748B',
      plot_bg: '#FFFFFF',
      trace_colors: ['#D97706', '#0284C7', '#DC2626', '#059669'],
    },
    print_bw: {
      bg_canvas: '#FFFFFF', bg_card: '#FFFFFF', border_card: '#000000',
      text_primary: '#000000', text_secondary: '#444444',
      grid_major: '#999999', grid_minor: '#DDDDDD', axis_line: '#000000',
      plot_bg: '#FFFFFF',
      trace_colors: ['#000000', '#444444', '#777777'],
    },
    blueprint: {
      bg_canvas: '#0B2545', bg_card: '#133C55', border_card: '#38BDF8',
      text_primary: '#E0F2FE', text_secondary: '#7DD3FC',
      grid_major: '#1E5F74', grid_minor: '#184D60', axis_line: '#38BDF8',
      plot_bg: '#081C30',
      trace_colors: ['#38BDF8', '#FACC15', '#F43F5E', '#4ADE80'],
    },
  };

  const state = {
    canvas: null,
    template: null,
    snapshot: null,
    snapshots: {}, // snapshot_id -> { snapshot_id, name, data }
    activeSnapshotId: 'snap_1',
    palettes: {},
    currentTheme: 'dark',
    selectedObject: null,
    isUpdatingUI: false,
    undoStack: [],
    redoStack: [],
    maxHistory: 50,
    guides: { x: null, y: null },
    zoomLevel: 1.0,
    plotCursors: {}, // plotId -> { x1, x2, y1, y2 }
    traceLodCache: {}, // Кэш динамических M4-срезов (LOD) для больших кривых
    traceLodInFlight: {}, // Текущие асинхронные запросы LOD к Python-мосту
    cursorExactYCache: {}, // Кэш точных значений Y(X) от Python-моста
    cursorExactYInFlight: {}, // Текущие запросы точного Y(X)
    _cursorExactTimers: {}, // Таймеры дебаунса при перетаскивании курсоров
    _isDraggingPlotCursor: false,
    clipboard: null, // Буфер обмена виджетов
    _pasteCount: 0,
    showGrid: true, // Отображение сетки
    gridSnap: true, // Привязка к сетке
    gridSize: 20, // Шаг сетки (px)
    isPanning: false, // Флаг панорамирования холста
    isSpacePressed: false, // Удержание клавиши Пробел
    currentProjectPath: null,
    currentProjectName: 'Без имени',
    isDirty: false,
    recentProjects: [],
    panX: 0,
    panY: 0,
    panStart: { clientX: 0, clientY: 0, panX: 0, panY: 0 },
  };

  function getPalette(themeName) {
    return state.palettes[themeName] || DEFAULT_PALETTES[themeName] || DEFAULT_PALETTES.dark;
  }

  function createDemoSnapshot() {
    const t = [];
    const v1 = [];
    const v2 = [];
    for (let i = 0; i < 600; i++) {
      const time = (i / 600) * 0.003;
      t.push(time);
      v1.push(Math.sin(2 * Math.PI * 1000 * time));
      v2.push(2.2 * Math.sin(2 * Math.PI * 1000 * time - 0.2));
    }
    return {
      device: { vendor: 'Hantek', model: 'DSO2D10', serial: 'HTK-2026-X88', firmware: '3.2.14' },
      session: { title: 'Протокол испытаний УЗЧ-01', operator: 'Ведущий инженер', dut_name: 'Усилитель УЗЧ-01' },
      traces: {
        ch1: { trace_id: 'ch1', name: 'CH1 (Вход генератора)', color: '#FFD700', x_data: t, y_data: v1, x_unit: 'с', y_unit: 'В', x_label: 'Время', y_label: 'Напряжение' },
        ch2: { trace_id: 'ch2', name: 'CH2 (Выход усилителя)', color: '#00E5FF', x_data: t, y_data: v2, x_unit: 'с', y_unit: 'В', x_label: 'Время', y_label: 'Напряжение' },
      },
      metrics: {
        vpp: { key: 'vpp', title: 'Размах Vpp', formatted_value: '4.42 В' },
        freq: { key: 'freq', title: 'Частота', formatted_value: '1.000 кГц' },
        thd: { key: 'thd', title: 'КНИ (THD)', formatted_value: '0.032 %' },
      },
      variables: {
        'device.vendor': 'Hantek', 'device.model': 'DSO2D10',
        'session.title': 'Протокол испытаний', 'session.operator': 'Ведущий инженер',
        'metric.vpp': '4.42 В', 'metric.freq': '1.000 кГц', 'metric.thd': '0.032 %',
        'date': new Date().toLocaleDateString('ru-RU'),
      },
    };
  }

  function showStatus(msg) {
    const el = document.getElementById('statusMessage');
    if (el) el.textContent = msg;
  }

  ES.DEFAULT_PALETTES = DEFAULT_PALETTES;
  ES.state = state;
  ES.getPalette = getPalette;
  ES.createDemoSnapshot = createDemoSnapshot;
  ES.showStatus = showStatus;
})();
