"""
Тесты структуры веб-ассетов Export Studio, синтаксиса JS-модулей и чистых утилит si-math.js.
"""

import os
import re
import shutil
import subprocess
import unittest


class TestExportStudioWebAssets(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
        cls.web_dir = os.path.join(cls.repo_root, "export_studio", "web")
        cls.index_path = os.path.join(cls.web_dir, "index.html")
        cls.static_dir = os.path.join(cls.web_dir, "static")

    def test_all_script_tags_exist_and_no_es_modules(self):
        """Проверка, что все <script src> в index.html существуют и не используют type='module'."""
        with open(self.index_path, "r", encoding="utf-8") as f:
            html = f.read()

        self.assertNotIn('type="module"', html, "ES Modules заблокированы по file:// в pywebview")
        self.assertNotIn("type='module'", html, "ES Modules заблокированы по file:// в pywebview")

        scripts = re.findall(r'<script\s+[^>]*src=["\']([^"\']+)["\']', html)
        self.assertGreater(len(scripts), 3)

        for src in scripts:
            rel_path = src.split("?", 1)[0]
            full_path = os.path.join(self.web_dir, rel_path.replace("/", os.sep))
            self.assertTrue(os.path.exists(full_path), f"Не найден скрипт из index.html: {full_path}")

    def test_js_modules_syntax_with_node(self):
        """Проверка синтаксиса всех неминифицированных JS-файлов через node --check."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        js_files = []
        for root, _, files in os.walk(self.static_dir):
            for name in files:
                if name.endswith(".js") and not name.endswith(".min.js"):
                    js_files.append(os.path.join(root, name))

        self.assertGreaterEqual(len(js_files), 10)
        for js_path in js_files:
            res = subprocess.run([node_bin, "--check", js_path], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, f"Синтаксическая ошибка в {js_path}: {res.stderr}")

    def test_si_math_utils_with_node(self):
        """Unit-тесты для чистых функций из static/js/utils/si-math.js."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        si_math_path = os.path.join(self.static_dir, "js", "utils", "si-math.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
const u = require({si_math_path!r});

// parseSIValue: стандартные СИ, запятые и опечатки раскладки
assert.equal(u.parseSIValue('1,5мс'), 0.0015);
assert.equal(u.parseSIValue('1.5ms'), 0.0015);
assert.equal(u.parseSIValue('1.5ь'), 0.0015);
assert.equal(u.parseSIValue('500мкс'), 0.0005);
assert.equal(u.parseSIValue('10к'), 10000);
assert.equal(u.parseSIValue('10r'), 10000);
assert.equal(u.parseSIValue('2М'), 2000000);
assert.equal(u.parseSIValue('1г'), 1e9);

// formatSi
assert.equal(u.formatSi(0.0015, 'с', 2), '1.50 мс');
assert.equal(u.formatSi(2500, 'Гц', 1), '2.5 кГц');

// calculateAutoYLimits
const lim = u.calculateAutoYLimits(-2, 2);
assert.ok(lim.ymin <= -2.2 && lim.ymax >= 2.2 && lim.step > 0);

// getTraceYAtX (линейная интерполяция)
const tr = {{ x_data: [0, 1, 2], y_data: [0, 10, 20] }};
assert.equal(u.getTraceYAtX(tr, 0.5), 5);
assert.equal(u.getTraceYAtX(tr, -1), 0);
assert.equal(u.getTraceYAtX(tr, 5), 20);

// replacePlaceholders
const txt = u.replacePlaceholders('Прибор: {{device.model}}', {{ variables: {{ 'device.model': 'DSO2D10' }} }});
assert.equal(txt, 'Прибор: DSO2D10');
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест упал:\n{res.stderr}")

    def test_commands_registry_with_node(self):
        """Unit-тесты для реестра команд static/js/core/commands.js."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        cmd_path = os.path.join(self.static_dir, "js", "core", "commands.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
const cmds = require({cmd_path!r});

let ran = 0;
let notified = 0;
const unsub = cmds.subscribe(() => {{ notified += 1; }});

cmds.register({{
  id: 'test.action',
  label: 'Тест',
  group: 'test',
  isEnabled: () => ran === 0,
  run: () => {{ ran += 1; }}
}});

assert.equal(cmds.get('test.action').label, 'Тест');
assert.equal(cmds.execute('test.action'), true);
assert.equal(ran, 1);
assert.equal(notified, 1);
// Повторный вызов заблокирован через isEnabled
assert.equal(cmds.execute('test.action'), false);
assert.equal(ran, 1);
unsub();
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест commands.js упал:\n{res.stderr}")

    def test_bridge_ui_layout_persistence(self):
        """Проверка сохранения и загрузки раскладки IDE-интерфейса через StudioBridgeApi."""
        import tempfile
        from export_studio.gui.bridge import StudioBridgeApi

        with tempfile.TemporaryDirectory() as tmpdir:
            layout_file = os.path.join(tmpdir, "ui_layout.json")
            bridge = StudioBridgeApi(ui_layout_path=layout_file)

            initial = bridge.get_ui_layout()
            self.assertTrue(initial["success"])
            self.assertIsNone(initial["layout"])

            sample_layout = {
                "docks": {"left": {"open": True, "activePanel": "layers", "size": 280}},
                "toolbar": {"hiddenGroups": ["align"], "groupPositions": {"presets": {"row": 0, "x": 8}}},
                "uiState": {"theme": "light", "showGrid": False, "gridSnap": True, "gridSize": 25},
            }
            saved = bridge.save_ui_layout(sample_layout)
            self.assertTrue(saved["success"])
            self.assertTrue(os.path.exists(layout_file))

            # Частичное сохранение геометрии окна не должно затирать docks/toolbar/uiState
            bridge.save_ui_layout({"window": {"width": 1600, "height": 900, "x": 50, "y": 40}})

            loaded = bridge.get_ui_layout()
            self.assertTrue(loaded["success"])
            self.assertEqual(loaded["layout"]["docks"], sample_layout["docks"])
            self.assertEqual(loaded["layout"]["uiState"], sample_layout["uiState"])
            self.assertEqual(loaded["layout"]["window"]["width"], 1600)

    def test_widget_config_group_id_roundtrip(self):
        """Проверка сохранения и восстановления group_id в WidgetConfig."""
        from export_studio.template_schema import WidgetConfig, WidgetType

        cfg = WidgetConfig(
            widget_id="w1",
            widget_type=WidgetType.TEXT,
            rect=(10, 20, 200, 50),
            group_id="grp_test_1",
        )
        d = cfg.to_dict()
        self.assertEqual(d["group_id"], "grp_test_1")
        restored = WidgetConfig.from_dict(d)
        self.assertEqual(restored.group_id, "grp_test_1")

    def test_toolbar_rows_and_x_collisions_with_node(self):
        """Unit-тесты нормализации дискретных рядов Y и разрешения коллизий по X в toolbar.js."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        tb_path = os.path.join(self.static_dir, "js", "ui", "toolbar.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
const tb = require({tb_path!r});

// 1. Схлопывание пустых рядов при сохранении порядка
const norm = tb.normalizeRows({{
  a: {{ row: 0, x: 10 }},
  b: {{ row: 3, x: 50 }},
  c: {{ row: 2, x: 20 }},
}}, ['a', 'b']);
assert.equal(norm.a.row, 0);
assert.equal(norm.b.row, 1);

// 2. Разрешение наложений по оси X внутри ряда
const resolved = tb.resolveRowCollisions([
  {{ id: 'g1', x: 10, width: 100 }},
  {{ id: 'g2', x: 60, width: 80 }},
], 'g1', 800);
assert.equal(resolved.g1, 10);
assert.ok(resolved.g2 >= 118); // 10 + 100 + 8 (GROUP_GAP)
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест toolbar.js упал:\n{res.stderr}")

    def test_group_selection_manager_with_node(self):
        """Unit-тесты анализа и пересечения параметров в static/js/ui/group-selection.js."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        gs_path = os.path.join(self.static_dir, "js", "ui", "group-selection.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
const gs = require({gs_path!r});

// 1. commonValue / commonBool / commonArrayMembership
assert.equal(gs.commonValue([{{ v: 10 }}, {{ v: 10 }}], x => x.v), 10);
assert.equal(gs.commonValue([{{ v: 10 }}, {{ v: 20 }}], x => x.v), '*');

assert.deepEqual(gs.commonBool([{{ b: true }}, {{ b: true }}], x => x.b), {{ value: true, mixed: false }});
assert.deepEqual(gs.commonBool([{{ b: true }}, {{ b: false }}], x => x.b), {{ value: false, mixed: true }});

assert.deepEqual(
  gs.commonArrayMembership([{{ a: ['ch1', 'ch2'] }}, {{ a: ['ch1'] }}], x => x.a, 'ch1'),
  {{ checked: true, indeterminate: false }}
);
assert.deepEqual(
  gs.commonArrayMembership([{{ a: ['ch1', 'ch2'] }}, {{ a: ['ch1'] }}], x => x.a, 'ch2'),
  {{ checked: false, indeterminate: true }}
);
assert.deepEqual(
  gs.commonArrayMembership([{{ a: ['ch1'] }}, {{ a: ['ch2'] }}], x => x.a, 'ch3'),
  {{ checked: false, indeterminate: false }}
);

// 2. Однотипное выделение (2 графика) -> isSingleType = true, все параметры графика
const twoPlots = gs.getSelectionSummary([
  {{ widgetType: 'plot' }},
  {{ widgetType: 'plot' }},
]);
assert.equal(twoPlots.isSingleType, true);
assert.equal(twoPlots.commonType, 'plot');
assert.deepEqual(twoPlots.sharedCapabilities, ['font_size', 'title_font_size', 'font_family']);

// 3. Разнотипное выделение (plot + text) -> пересечение: font_size и font_family
const plotAndText = gs.getSelectionSummary([
  {{ widgetType: 'plot' }},
  {{ widgetType: 'text' }},
]);
assert.equal(plotAndText.isSingleType, false);
assert.equal(plotAndText.commonType, null);
assert.deepEqual(plotAndText.sharedCapabilities, ['font_size', 'font_family']);

// 4. Разнотипное выделение (text + math) -> пересечение: font_size и color
const textAndMath = gs.getSelectionSummary([
  {{ widgetType: 'text' }},
  {{ widgetType: 'math' }},
]);
assert.deepEqual(textAndMath.sharedCapabilities, ['font_size', 'color']);

// 5. Чтение/запись общих параметров (font_size для plot и text)
const plotMock = {{ widgetType: 'plot', widgetConfig: {{ style: {{ axis_font_size: 16 }} }} }};
const textMock = {{ widgetType: 'text', widgetConfig: {{ style: {{ font_size: 16 }} }}, set(k, v) {{ this[k] = v; }} }};
assert.equal(gs.getSharedFontSize(plotMock), 16);
assert.equal(gs.getSharedFontSize(textMock), 16);
assert.equal(gs.setSharedFontSize(plotMock, 20), 'rebuild');
assert.equal(gs.setSharedFontSize(textMock, 20), 'direct');
assert.equal(plotMock.widgetConfig.style.axis_font_size, 20);
assert.equal(textMock.widgetConfig.style.font_size, 20);
assert.equal(textMock.fontSize, 20);
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест group-selection.js упал:\n{res.stderr}")

    def test_decimation_utils_with_node(self):
        """Unit-тесты для static/js/utils/decimation.js на 300k точках, лог-шкалах, NaN и XY."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        dec_path = os.path.join(self.static_dir, "js", "utils", "decimation.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
const dec = require({dec_path!r});

// 1. 300 000 точек без RangeError (spread stack overflow) и с сохранением всех пиков/провалов
const N = 300000;
const x = new Float64Array(N);
const y = new Float32Array(N);
for (let i = 0; i < N; i++) {{
  x[i] = i / (N - 1);
  y[i] = Math.sin(2 * Math.PI * 30 * x[i]);
}}
y[77777] = 25.0;
y[188888] = -22.5;
y[250000] = 18.0;
y[250001] = -17.0;

const bounds = dec.computeTraceBounds({{ x_data: x, y_data: y }});
assert.equal(bounds.points_count, N);
assert.equal(bounds.xmin, 0);
assert.equal(bounds.xmax, 1);
assert.ok(Math.abs(bounds.ymax - 25.0) < 1e-4);
assert.ok(Math.abs(bounds.ymin + 22.5) < 1e-4);
assert.equal(bounds.is_monotonic_x, true);

const m4 = dec.decimateM4(x, y, {{ targetBuckets: 1000 }});
assert.equal(m4.isDecimated, true);
assert.ok(m4.x.length <= 1000 * 4 + 8);
assert.ok(m4.y.includes(25.0));
assert.ok(m4.y.includes(-22.5));
assert.ok(m4.y.includes(18.0));
assert.ok(m4.y.includes(-17.0));

// 2. Узкое окно масштабирования возвращает полное разрешение без потерь
const peakX = x[77777];
const zoom = dec.decimateM4(x, y, {{ targetBuckets: 1000, xmin: peakX - 0.001, xmax: peakX + 0.001 }});
assert.equal(zoom.isDecimated, false);
assert.ok(zoom.y.includes(25.0));

// 3. LogX + LogY отсекает неположительные значения и сохраняет пик
const lx = new Array(20000);
const ly = new Array(20000);
for (let i = 0; i < 20000; i++) {{
  lx[i] = i - 10;
  ly[i] = 1.0;
}}
lx[500] = 490;
ly[500] = 42.0;
ly[1000] = -3.0;
const logRes = dec.decimateM4(lx, ly, {{ targetBuckets: 500, logX: true, logY: true }});
assert.equal(logRes.isDecimated, true);
assert.ok(logRes.y.includes(42.0));
assert.ok(logRes.y.includes(null));

// 4. NaN/null-разрыв в одном бакете с пиком не скрывает пик
const nx = new Array(10000);
const ny = new Array(10000);
for (let i = 0; i < 10000; i++) {{
  nx[i] = i;
  ny[i] = 0;
}}
ny[5002] = 31.0;
ny[5003] = null;
ny[5004] = -29.0;
const nanRes = dec.decimateM4(nx, ny, {{ targetBuckets: 200 }});
assert.ok(nanRes.y.includes(31.0));
assert.ok(nanRes.y.includes(-29.0));
assert.ok(nanRes.y.includes(null));

// 5. Немонотонный X (XY / Лиссажу) сохраняет экстремумы по X и Y
const M = 20000;
const xxy = new Array(M);
const yxy = new Array(M);
for (let i = 0; i < M; i++) {{
  const t = (i / M) * 10 * Math.PI;
  xxy[i] = Math.sin(3 * t);
  yxy[i] = Math.sin(4 * t);
}}
xxy[1234] = 9.5;
yxy[5678] = -8.5;
const xyRes = dec.decimateM4(xxy, yxy, {{ targetBuckets: 300 }});
assert.equal(xyRes.isDecimated, true);
assert.ok(xyRes.x.includes(9.5));
assert.ok(xyRes.y.includes(-8.5));
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест decimation.js упал:\n{res.stderr}")

    def test_cursor_exact_y_and_lod_cache_with_node(self):
        """Unit-тесты чтения LOD-среза и асинхронного уточнения Y(X) в plot.js + cursors.js."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        si_math_path = os.path.join(self.static_dir, "js", "utils", "si-math.js").replace("\\", "/")
        dec_path = os.path.join(self.static_dir, "js", "utils", "decimation.js").replace("\\", "/")
        plot_path = os.path.join(self.static_dir, "js", "widgets", "plot.js").replace("\\", "/")
        cursors_path = os.path.join(self.static_dir, "js", "widgets", "cursors.js").replace("\\", "/")

        js_test = f"""
const assert = require('node:assert/strict');
const fs = require('node:fs');

// Лёгкий стаб браузерного окружения для загрузки IIFE-модулей ExportStudio
globalThis.window = globalThis;
globalThis.document = {{ querySelector: () => null }};
const apiCalls = [];
let refreshCalls = 0;
globalThis.fabric = {{}};
globalThis.ExportStudio = {{
  state: {{
    snapshot: {{
      traces: {{
        ch1: {{
          trace_id: 'ch1',
          name: 'CH1',
          x_data: [0, 1, 2],
          y_data: [0, 0, 0],
          points_count: 100000,
          is_decimated: true,
          stats: {{ points_count: 100000, xmin: 0, xmax: 2, ymin: -1, ymax: 25, is_monotonic_x: true, is_descending_x: false, has_nonfinite: false }},
        }},
      }},
    }},
    snapshots: {{}},
    activeSnapshotId: 'snap_1',
    plotCursors: {{}},
    traceLodCache: {{}},
    traceLodInFlight: {{}},
    cursorExactYCache: {{}},
    cursorExactYInFlight: {{}},
    _cursorExactTimers: {{}},
    _isDraggingPlotCursor: false,
    template: {{ widgets: [] }},
    canvas: {{ getObjects: () => [] }},
  }},
  utils: {{}},
  resolveTraceRef(ref) {{
    return {{ snapshotId: 'snap_1', traceId: ref, trace: globalThis.ExportStudio.state.snapshot.traces[ref] || null }};
  }},
  refreshWidget() {{
    refreshCalls += 1;
  }},
}};
globalThis.window.pywebview = {{
  api: {{
    get_trace_y_at_x(snapId, traceId, xVal) {{
      apiCalls.push({{ snapId, traceId, xVal }});
      return Promise.resolve({{ success: true, y: 12.34 }});
    }},
  }},
}};

require({si_math_path!r});
require({dec_path!r});
eval(fs.readFileSync({plot_path!r}, 'utf8'));
eval(fs.readFileSync({cursors_path!r}, 'utf8'));

const ES = globalThis.ExportStudio;
const plotCfg = {{
  widget_id: 'main_plot',
  widget_type: 'plot',
  rect: [0, 0, 900, 500],
  style: {{ axis_font_size: 14 }},
  binding: {{ trace_ids: ['ch1'], auto_x: false, xmin: 0.4, xmax: 0.6 }},
}};
const plotObj = {{
  _currentLimits: {{ xmin: 0.4, xmax: 0.6, isLogX: false, isLogY: false, plotW: 800 }},
}};

// 1. Без LOD-кэша: возвращает обзорное значение (0) и асинхронно уточняет Y(X) через мост
const r1 = ES.cursors.resolveEffectiveCursorTrace('ch1', plotCfg, plotObj);
const yApprox = ES.cursors.evaluateCursorYAtX(r1, 0.5, 'main_plot', false);
assert.equal(yApprox, 0);
assert.equal(apiCalls.length, 1);

// 2. После разрешения промиса кэш обновлён и повторный вызов даёт точное значение 12.34 без нового IPC
setTimeout(() => {{
  const yExact = ES.cursors.evaluateCursorYAtX(r1, 0.5, 'main_plot', false);
  assert.equal(yExact, 12.34);
  assert.equal(apiCalls.length, 1);
  assert.ok(refreshCalls >= 0);

  // 3. При наличии точного зум-среза (is_decimated: false) в traceLodCache — берёт пик из LOD без IPC
  const lodKey = ES.plot.buildLodCacheKey('snap_1', 'ch1', plotCfg.binding, plotObj._currentLimits, 800);
  ES.state.traceLodCache[lodKey] = {{
    x_data: [0.4, 0.5, 0.6],
    y_data: [0, 25.0, 0],
    is_decimated: false,
  }};
  const cachedTrace = ES.plot.getCachedTraceForPlot('ch1', plotCfg, plotObj);
  assert.equal(cachedTrace.is_decimated, false);
  assert.equal(cachedTrace.y_data[1], 25.0);

  const r2 = ES.cursors.resolveEffectiveCursorTrace('ch1', plotCfg, plotObj);
  const yFromLod = ES.cursors.evaluateCursorYAtX(r2, 0.55, 'main_plot', false);
  assert.ok(Math.abs(yFromLod - 12.5) < 1e-9);
  assert.equal(apiCalls.length, 1); // IPC не вызывался, т.к. LOD уже имеет полное разрешение
}}, 0);
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест курсоров/LOD упал:\n{res.stderr}")

    def test_client_logger_with_node(self):
        """Unit-тесты для static/js/core/logger.js (буфер, форвардинг, защита от рекурсии)."""
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js не установлен в системе")

        logger_path = os.path.join(self.static_dir, "js", "core", "logger.js").replace("\\", "/")
        js_test = f"""
const assert = require('node:assert/strict');
globalThis.window = globalThis;
globalThis.document = {{
  getElementById: () => null,
}};
const forwarded = [];
globalThis.window.pywebview = {{
  api: {{
    log_client_event(level, source, message, details) {{
      forwarded.push({{ level, source, message, details }});
      // Имитация ошибки внутри IPC — не должна вызывать бесконечную рекурсию
      console.error('nested inside ipc');
      return Promise.resolve({{ success: true, counts: {{ errors: 1, warnings: 1 }} }});
    }},
  }},
}};
const logger = require({logger_path!r});
logger.init();
logger.warn('ui', 'тестовое предупреждение');
logger.error('plot', 'тестовая ошибка', 'stack trace');

const errs = logger.getLocalEntries('ERROR');
assert.equal(errs.length, 1);
assert.equal(errs[0].message, 'тестовая ошибка');

// nested console.error внутри forwarding не должен был породить ещё один forward
assert.equal(forwarded.length, 3); // init INFO + warn + error
assert.equal(forwarded[2].level, 'ERROR');
assert.equal(forwarded[2].source, 'plot');

logger.clearLocal();
assert.equal(logger.getCounts().buffered, 0);
"""
        res = subprocess.run([node_bin, "-e", js_test], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"JS unit-тест logger.js упал:\n{res.stderr}")


if __name__ == "__main__":
    unittest.main()
