"""
Тесты производительности и точности (сохранение пиков/провалов) на больших объёмах данных (10M точек).
"""

import json
import time
import unittest

import numpy as np
from PIL import Image

from export_studio.dto import (
    DeviceMetadata,
    ExportDataSnapshot,
    SessionMetadata,
    TraceData,
    TraceType,
)
from export_studio.engine.decimation import (
    clear_stats_cache,
    compute_trace_stats,
    decimate_trace_m4,
    interpolate_trace_y,
)
from export_studio.engine.presets import create_standard_scope_preset
from export_studio.engine.renderer import StudioRenderer
from export_studio.gui.bridge import StudioBridgeApi
from export_studio.template_schema import WidgetType


class TestLargeDatasetRendering(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.n_10m = 10_000_000
        cls.x_10m = np.linspace(0.0, 1.0, cls.n_10m, dtype=np.float64)
        cls.y_10m = np.sin(2.0 * np.pi * 50.0 * cls.x_10m).astype(np.float32)

        # Одиночный узкий пик (+25.0)
        cls.peak_idx = 2_345_678
        cls.y_10m[cls.peak_idx] = 25.0

        # Одиночный узкий провал (-22.5)
        cls.trough_idx = 6_789_012
        cls.y_10m[cls.trough_idx] = -22.5

        # Двухотсчётный биполярный выброс (+18.0 и -17.0 рядом)
        cls.bipolar_idx = 8_500_000
        cls.y_10m[cls.bipolar_idx] = 18.0
        cls.y_10m[cls.bipolar_idx + 1] = -17.0

    def setUp(self):
        clear_stats_cache()

    def test_m4_decimation_10m_preserves_all_peaks_and_troughs(self):
        """M4 на 10M точках сохраняет одиночные пики, провалы, биполярный выброс и монотонность X."""
        t0 = time.perf_counter()
        res = decimate_trace_m4(self.x_10m, self.y_10m, target_buckets=2000)
        elapsed = time.perf_counter() - t0

        self.assertTrue(res.is_decimated)
        self.assertEqual(res.total_points, self.n_10m)
        self.assertEqual(res.window_points, self.n_10m)
        self.assertLessEqual(len(res.x), 2000 * 4 + 16)
        self.assertLess(elapsed, 0.5, f"M4 на 10M точках заняла слишком много времени: {elapsed:.3f}s")

        # Монотонность X сохранена
        self.assertTrue(bool(np.all(res.x[:-1] <= res.x[1:])))

        # Все впрыснутые экстремумы присутствуют в результате
        self.assertIn(25.0, res.y)
        self.assertIn(-22.5, res.y)
        self.assertIn(18.0, res.y)
        self.assertIn(-17.0, res.y)

        # Координаты X экстремумов совпадают с исходными
        pos_peak = int(np.argmax(res.y))
        pos_trough = int(np.argmin(res.y))
        self.assertAlmostEqual(float(res.x[pos_peak]), float(self.x_10m[self.peak_idx]), places=12)
        self.assertAlmostEqual(float(res.x[pos_trough]), float(self.x_10m[self.trough_idx]), places=12)

    def test_viewport_zoom_window_returns_full_resolution(self):
        """Узкое окно внутри 10M точек возвращает исходное разрешение без децимации с соседями."""
        peak_x = float(self.x_10m[self.peak_idx])
        dx = 1e-4  # ~1000 точек + 2 соседа
        res = decimate_trace_m4(
            self.x_10m,
            self.y_10m,
            target_buckets=2000,
            x_min=peak_x - dx,
            x_max=peak_x + dx,
        )

        self.assertFalse(res.is_decimated)
        self.assertGreater(res.window_points, 1000)
        self.assertLess(res.window_points, 3000)
        self.assertLess(float(res.x[0]), peak_x - dx)
        self.assertGreater(float(res.x[-1]), peak_x + dx)
        self.assertIn(25.0, res.y)

    def test_log_x_and_log_y_preserve_decadal_peaks(self):
        """Логарифмические шкалы log_x и log_y сохраняют пики в разных декадах."""
        n = 1_000_000
        x = np.linspace(0.0, 1000.0, n, dtype=np.float64)
        y = np.full(n, 1.0, dtype=np.float32)

        # Неположительный участок в начале должен быть отсечён для log_x
        y[0] = -5.0
        # Пик в низкочастотной декаде (около x=2.0)
        low_idx = 2_000
        y[low_idx] = 50.0
        # Провал (положительный) в низкочастотной декаде
        low_trough_idx = 2_500
        y[low_trough_idx] = 0.01
        # Пик в высокочастотной декаде (около x=800.0)
        high_idx = 800_000
        y[high_idx] = 80.0
        # Неположительное значение в середине должно стать NaN-разрывом при log_y
        y[500_000] = -1.0

        res = decimate_trace_m4(x, y, target_buckets=1500, log_x=True, log_y=True)
        self.assertTrue(res.is_decimated)
        self.assertTrue(bool(np.all(x[x > 0][0] <= res.x[np.isfinite(res.x)])))
        self.assertTrue(bool(np.any(np.isnan(res.y))))
        fin_y = res.y[np.isfinite(res.y)]
        self.assertTrue(bool(np.all(fin_y > 0)))
        self.assertAlmostEqual(float(fin_y.max()), 80.0, places=3)
        self.assertTrue(bool(np.any(np.isclose(fin_y, 50.0, atol=1e-3))))
        self.assertAlmostEqual(float(fin_y.min()), 0.01, places=4)

    def test_nan_and_inf_in_same_bucket_preserve_peak_and_gap(self):
        """NaN/Inf внутри одного бакета с острым пиком не скрывают пик и сохраняют разрыв."""
        n = 100_000
        x = np.linspace(0.0, 1.0, n, dtype=np.float64)
        y = np.zeros(n, dtype=np.float32)

        # Пик, NaN и провал в одном бакете (1000 бакетов -> 100 точек на бакет)
        y[50_020] = 33.0
        y[50_030] = np.nan
        y[50_040] = -28.0
        y[50_050] = np.inf

        res = decimate_trace_m4(x, y, target_buckets=1000)
        self.assertTrue(res.is_decimated)
        self.assertTrue(res.stats.has_nonfinite)
        self.assertTrue(bool(np.any(np.isnan(res.y))))
        fin_y = res.y[np.isfinite(res.y)]
        self.assertAlmostEqual(float(fin_y.max()), 33.0, places=3)
        self.assertAlmostEqual(float(fin_y.min()), -28.0, places=3)

    def test_nonmonotonic_xy_lissajous_preserves_extrema(self):
        """Немонотонный X (Лиссажу, 500k точек) сохраняет экстремумы по X, Y и радиальный пик."""
        n = 500_000
        t = np.linspace(0.0, 20.0 * np.pi, n, dtype=np.float64)
        x = np.sin(3.0 * t).astype(np.float32)
        y = np.sin(4.0 * t).astype(np.float32)
        x[123_456] = 9.5
        y[234_567] = -8.5

        res = decimate_trace_m4(x, y, target_buckets=1000)
        self.assertTrue(res.is_decimated)
        self.assertFalse(res.stats.is_monotonic_x)
        self.assertLessEqual(len(res.x), 1000 * 6 + 12)
        self.assertAlmostEqual(float(res.x.max()), 9.5, places=3)
        self.assertAlmostEqual(float(res.y.min()), -8.5, places=3)

    def test_interpolate_trace_y_10m_fast_and_accurate(self):
        """interpolate_trace_y на 10M точках совпадает с np.interp и выполняется быстро."""
        # Прогреваем кэш статистики
        _ = compute_trace_stats(self.x_10m, self.y_10m)

        targets = [0.0, 0.123456789, 0.5, float(self.x_10m[self.peak_idx]), 1.0]
        t0 = time.perf_counter()
        got = [interpolate_trace_y(self.x_10m, self.y_10m, tgt) for tgt in targets]
        elapsed_ms = (time.perf_counter() - t0) * 1000.0

        self.assertLess(elapsed_ms, 50.0, f"Интерполяция 5 точек на 10M заняла {elapsed_ms:.2f} мс")
        for tgt, val in zip(targets, got):
            expected = float(np.interp(tgt, self.x_10m, self.y_10m))
            self.assertAlmostEqual(val, expected, places=5)

    def test_headless_renderer_10m_points_and_peak_visible(self):
        """Полный headless StudioRenderer.render() на 10M точках рисует валидный кадр с пиком."""
        snap = ExportDataSnapshot(
            device=DeviceMetadata(vendor="Test", model="Scope-10M"),
            session=SessionMetadata(title="Тест 10M точек"),
        )
        snap.add_trace(
            TraceData(
                trace_id="ch1",
                name="CH1 10M",
                trace_type=TraceType.TIME_DOMAIN,
                x_data=self.x_10m,
                y_data=self.y_10m,
                color="#FFD700",
            )
        )
        preset = create_standard_scope_preset()
        plot_w = next(w for w in preset.widgets if w.widget_type == WidgetType.PLOT)
        plot_w.binding["trace_ids"] = ["ch1"]
        plot_w.binding["cursors"] = {
            "items": [
                {"id": "x1", "axis": "X", "label": "X1", "value": float(self.x_10m[self.peak_idx]), "color": "#00FFFF"},
                {"id": "x2", "axis": "X", "label": "X2", "value": float(self.x_10m[self.trough_idx]), "color": "#00FFFF"},
            ]
        }

        renderer = StudioRenderer()
        t0 = time.perf_counter()
        img = renderer.render(snap, preset)
        elapsed = time.perf_counter() - t0

        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))
        self.assertLess(elapsed, 3.0, f"Рендеринг 10M точек занял слишком много времени: {elapsed:.3f}s")

        # Проверяем, что в верхней части области графика (где пик +25 В) есть жёлтые пиксели кривой
        px, py, pw, ph = plot_w.rect
        top_region = img.crop((px, py + 40, px + pw, py + int(ph * 0.45))).convert("RGB")
        arr = np.asarray(top_region)
        yellow_mask = (arr[:, :, 0] > 180) & (arr[:, :, 1] > 150) & (arr[:, :, 2] < 80)
        self.assertGreater(int(yellow_mask.sum()), 5, "Пик +25 В не виден в верхней части графика!")

    def test_bridge_api_10m_overview_and_lod_and_small_compat(self):
        """StudioBridgeApi отдаёт компактный строгий JSON M4-обзор для 10M и полный массив для малых кривых."""
        small_x = np.linspace(0.0, 1.0, 1000, dtype=np.float32)
        small_y = np.sin(2.0 * np.pi * small_x).astype(np.float32)

        snap = ExportDataSnapshot(
            device=DeviceMetadata(model="Bridge-10M"),
            session=SessionMetadata(title="Мост 10M"),
        )
        snap.add_trace(
            TraceData(trace_id="big", name="CH1 Big", trace_type=TraceType.TIME_DOMAIN, x_data=self.x_10m, y_data=self.y_10m)
        )
        snap.add_trace(
            TraceData(trace_id="small", name="CH2 Small", trace_type=TraceType.TIME_DOMAIN, x_data=small_x, y_data=small_y)
        )
        api = StudioBridgeApi(snapshot=snap)

        t0 = time.perf_counter()
        payload = api.get_snapshot_data()
        elapsed = time.perf_counter() - t0
        self.assertLess(elapsed, 1.0)

        # Строгий JSON (без NaN/Inf) размером < 1 МБ
        raw_json = json.dumps(payload, allow_nan=False)
        self.assertLess(len(raw_json), 1_000_000)

        big_tr = payload["traces"]["big"]
        self.assertEqual(big_tr["points_count"], self.n_10m)
        self.assertTrue(big_tr["is_decimated"])
        self.assertIn(25.0, big_tr["y_data"])
        self.assertIn(-22.5, big_tr["y_data"])

        # Малая кривая передаётся без децимации (100% обратная совместимость)
        small_tr = payload["traces"]["small"]
        self.assertEqual(small_tr["points_count"], 1000)
        self.assertFalse(small_tr["is_decimated"])
        self.assertEqual(len(small_tr["x_data"]), 1000)

        # get_snapshots_state также компактен и строг
        snaps_state = api.get_snapshots_state()
        snaps_json = json.dumps(snaps_state, allow_nan=False)
        self.assertLess(len(snaps_json), 1_000_000)

        # Динамический LOD для узкого окна возвращает полное разрешение окна
        peak_x = float(self.x_10m[self.peak_idx])
        lod = api.get_trace_lod(
            snapshot_id="snap_1",
            trace_id="big",
            xmin=peak_x - 5e-5,
            xmax=peak_x + 5e-5,
            width_px=1200,
        )
        self.assertTrue(lod["success"])
        self.assertFalse(lod["is_decimated"])
        self.assertIn(25.0, lod["y_data"])

        # Точная интерполяция через мост
        interp_res = api.get_trace_y_at_x(snapshot_id="snap_1", trace_id="big", x_value=peak_x)
        self.assertTrue(interp_res["success"])
        self.assertAlmostEqual(interp_res["y"], 25.0, places=4)


if __name__ == "__main__":
    unittest.main()
