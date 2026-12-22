"""
Тесты движка рендеринга StudioRenderer и стандартных пресетов.
"""

import os
import tempfile
import unittest
import numpy as np
from PIL import Image

from export_studio.dto import (
    ExportDataSnapshot,
    TraceData,
    TraceType,
    CursorItem,
    CursorType,
    MetricItem,
    MetricCategory,
    DeviceMetadata,
    SessionMetadata,
)
from export_studio.template_schema import (
    ThemeMode,
    WidgetType,
    WidgetConfig,
    LayoutTemplate,
    CanvasConfig,
)
from export_studio.engine.renderer import StudioRenderer, calculate_auto_y_limits
from export_studio.engine.presets import (
    create_standard_scope_preset,
    create_scope_and_spectrum_preset,
    create_gost_print_preset,
)


class TestStudioRenderer(unittest.TestCase):
    def setUp(self):
        self.renderer = StudioRenderer()

        # Создаем тестовый снимок измерений
        self.snapshot = ExportDataSnapshot(
            device=DeviceMetadata(vendor="Hantek", model="DSO2D10", serial="SN99887766"),
            session=SessionMetadata(
                title="Тестовый прогон стенда",
                operator="А. С. Пушкин",
                dut_name="Предусилитель НЧ",
                notes="Испытание на гармоническом сигнале 1 кГц"
            )
        )

        # Сигнал CH1 (синус 1 кГц)
        t = np.linspace(0, 0.002, 1000, dtype=np.float32)
        v1 = 1.5 * np.sin(2 * np.pi * 1000 * t).astype(np.float32)
        self.snapshot.add_trace(TraceData(
            trace_id="ch1",
            name="CH1 (Вход)",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=t,
            y_data=v1,
            x_unit="с",
            y_unit="В",
            scale_x=0.0002,
            scale_y=0.5,
            color="#FFD700"
        ))

        # Сигнал CH2 (косинус 1 кГц со сдвигом)
        v2 = 0.8 * np.cos(2 * np.pi * 1000 * t).astype(np.float32)
        self.snapshot.add_trace(TraceData(
            trace_id="ch2",
            name="CH2 (Выход)",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=t,
            y_data=v2,
            x_unit="с",
            y_unit="В",
            scale_x=0.0002,
            scale_y=0.2,
            color="#00E5FF"
        ))

        # Спектр БПФ
        freqs = np.linspace(0, 10000, 500, dtype=np.float32)
        amps_db = (-60.0 + 50.0 * np.exp(-((freqs - 1000) / 100) ** 2)).astype(np.float32)
        self.snapshot.add_trace(TraceData(
            trace_id="fft_ch1",
            name="Спектр CH1",
            trace_type=TraceType.FREQUENCY_DOMAIN,
            x_data=freqs,
            y_data=amps_db,
            x_unit="Гц",
            y_unit="дБВ",
            x_label="Частота",
            y_label="Уровень",
            color="#FF5252"
        ))

        # Метрики
        self.snapshot.add_metric(MetricItem(key="vpp", title="Размах Vpp", value=3.0, unit="В", formatted_value="3.00 В"))
        self.snapshot.add_metric(MetricItem(key="vrms", title="СКЗ Vrms", value=1.06, unit="В", formatted_value="1.06 В"))
        self.snapshot.add_metric(MetricItem(key="freq", title="Частота", value=1000.0, unit="Гц", formatted_value="1.000 кГц"))
        self.snapshot.add_metric(MetricItem(key="thd", title="КНИ (THD)", value=0.045, unit="%", formatted_value="0.045 %", category=MetricCategory.DISTORTION))
        self.snapshot.add_metric(MetricItem(key="snr", title="ОСШ (SNR)", value=68.2, unit="дБ", formatted_value="68.2 дБ", category=MetricCategory.NOISE))

        # Курсоры
        self.snapshot.add_cursor(CursorItem(
            cursor_id="x1",
            cursor_type=CursorType.X,
            value=0.0005,
            label="X1 = 500 мкс",
            color="#00FFFF"
        ))
        self.snapshot.add_cursor(CursorItem(
            cursor_id="x2",
            cursor_type=CursorType.X,
            value=0.0015,
            label="X2 = 1.50 мс",
            color="#00FFFF"
        ))

    def test_render_standard_preset(self):
        """Проверка рендеринга стандартного пресета осциллографа."""
        preset = create_standard_scope_preset()
        img = self.renderer.render(self.snapshot, preset)

        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))
        self.assertEqual(img.mode, "RGBA")

    def test_render_scope_and_spectrum_preset(self):
        """Проверка комплексного пресета с математической формулой LaTeX и спектром."""
        preset = create_scope_and_spectrum_preset()
        img = self.renderer.render(self.snapshot, preset)

        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))

    def test_render_gost_print_preset(self):
        """Проверка светлого печатного пресета ГОСТ."""
        preset = create_gost_print_preset()
        img = self.renderer.render(self.snapshot, preset)

        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))

    def test_render_plot_custom_plot_bg(self):
        """Проверка кастомного цвета фона области графика style['plot_bg']."""
        preset = create_standard_scope_preset()
        plot_w = next(w for w in preset.widgets if w.widget_type == WidgetType.PLOT)
        plot_w.binding["trace_ids"] = []
        plot_w.binding["show_grid"] = False
        plot_w.binding["show_cursors"] = False
        plot_w.style["plot_bg"] = "#1A2B3C"

        img = self.renderer.render(self.snapshot, preset)
        x, y, w, h = plot_w.rect
        center_px = img.getpixel((x + w // 2, y + h // 2))
        self.assertEqual(center_px[:3], (0x1A, 0x2B, 0x3C))

    def test_render_widget_custom_border_and_bg_opacity(self):
        """Проверка кастомного контура (цвет, толщина, стиль) и полупрозрачного фона на виджетах."""
        preset = create_standard_scope_preset()
        # Настраиваем текстовый виджет с полупрозрачным красным фоном и пунктирным синим контуром
        text_w = next(w for w in preset.widgets if w.widget_type == WidgetType.TEXT)
        text_w.style["show_bg"] = True
        text_w.style["bg_color"] = "#FF0000"
        text_w.style["bg_opacity"] = 0.5
        text_w.style["show_border"] = True
        text_w.style["border_color"] = "#00FF00"
        text_w.style["border_width"] = 3
        text_w.style["border_style"] = "dashed"
        text_w.binding["template_string"] = ""

        img = self.renderer.render(self.snapshot, preset)
        x, y, w, h = text_w.rect
        # Внутри виджета должен быть смешан красный фон (50% поверх #121214 -> R > 100)
        inner_px = img.getpixel((x + w - 20, y + h // 2))
        self.assertGreater(inner_px[0], 100)
        self.assertLess(inner_px[1], 30)
        # На верхней границе (первый штрих) должен быть зеленый контур
        border_px = img.getpixel((x + 2, y + 1))
        self.assertGreater(border_px[1], 200)

    def test_render_plot_cursor_labels(self):
        """Проверка PlotSpec и рендеринга подписей курсоров (show_cursor_labels, cursor_font_size, cursor_label_y)."""
        from export_studio.template_schema import PlotSpec
        from export_studio.dto import CursorItem, CursorType

        spec = PlotSpec.from_binding({
            "show_cursors": True,
            "show_cursor_labels": True,
            "cursor_font_size": 11,
            "cursor_label_y": 0.75,
        })
        self.assertTrue(spec.show_cursor_labels)
        self.assertEqual(spec.cursor_font_size, 11)
        self.assertAlmostEqual(spec.cursor_label_y, 0.75)

        preset = create_standard_scope_preset()
        plot_w = next(w for w in preset.widgets if w.widget_type == WidgetType.PLOT)
        plot_w.binding["cursors"] = {}
        plot_w.binding["show_cursors"] = True
        plot_w.binding["show_cursor_labels"] = True
        plot_w.binding["cursor_font_size"] = 10
        plot_w.binding["cursor_label_y"] = 0.76
        self.snapshot.cursors["c1"] = CursorItem(
            cursor_id="c1",
            cursor_type=CursorType.X,
            value=0.0005,
            label="4,00 МГц: переходная точка",
            color="#00FFFF",
        )
        self.snapshot.cursors["c2"] = CursorItem(
            cursor_id="c2",
            cursor_type=CursorType.X,
            value=0.0015,
            label="8,00 МГц (спад)",
            color="#FF00FF",
        )
        img = self.renderer.render(self.snapshot, preset)
        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))

    def test_render_widget_custom_border_and_bg_opacity(self):
        """Проверка рендеринга контура (стиль/толщина/цвет) и прозрачности фона виджета."""
        preset = create_standard_scope_preset()
        text_w = next(w for w in preset.widgets if w.widget_type == WidgetType.TEXT)
        text_w.style["show_bg"] = True
        text_w.style["bg_color"] = "#FF0000"
        text_w.style["bg_opacity"] = 0.5
        text_w.style["show_border"] = True
        text_w.style["border_color"] = "#00FF00"
        text_w.style["border_width"] = 3
        text_w.style["border_style"] = "dashed"

        img = self.renderer.render(self.snapshot, preset)
        x, y, w, h = text_w.rect
        # Внутри виджета (правее текста) должен быть полупрозрачный красный поверх фона холста #121214
        sample_px = img.getpixel((x + w - 20, y + h // 2))
        self.assertGreater(sample_px[0], 100)
        self.assertLess(sample_px[0], 200)
        # На верхней границе должен встречаться зеленый контур (с учетом пунктира)
        top_border_pixels = [img.getpixel((px, y))[:3] for px in range(x + 2, x + 40)]
        self.assertTrue(any(g > 200 and r < 50 for r, g, _b in top_border_pixels))

    def test_export_to_bytes_and_file(self):
        """Проверка экспорта в байты PNG и сохранение во временный файл."""
        preset = create_standard_scope_preset()

        # Экспорт в память
        png_bytes = self.renderer.export_to_bytes(self.snapshot, preset, format="PNG")
        self.assertTrue(len(png_bytes) > 1000)

        # Экспорт во временный файл PNG
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
            tmp_path = tf.name

        try:
            saved_path = self.renderer.export_to_file(self.snapshot, preset, tmp_path)
            self.assertTrue(os.path.exists(saved_path))
            self.assertTrue(os.path.getsize(saved_path) > 1000)

            # Проверяем, что файл открывается как валидное изображение
            with Image.open(saved_path) as loaded_img:
                self.assertEqual(loaded_img.size, (1920, 1080))
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)

    def test_voltage_formatter_threshold(self):
        """Проверка: численно малые остатки floating point форматируются как 0 В, а не нановольты."""
        from export_studio.engine.formatters import format_voltage_si
        self.assertEqual(format_voltage_si(0.0), "0 В")
        self.assertEqual(format_voltage_si(-7.2e-8), "0 В")
        self.assertEqual(format_voltage_si(1.3e-7), "0 В")
        self.assertEqual(format_voltage_si(0.05), "50.00 мВ")
        self.assertEqual(format_voltage_si(2.5), "2.500 В")

    def test_cursor_info_channel_binding(self):
        """Проверка привязки курсоров к CH2 и рендеринга виджета CURSOR_INFO."""
        preset = create_standard_scope_preset()
        plot_w = next(w for w in preset.widgets if w.widget_type == WidgetType.PLOT)
        plot_w.binding["cursors"] = {
            "mode": "XY",
            "source": "ch2",
            "x1": 0.0005,
            "x2": 0.0015,
            "y1": -1.0,
            "y2": 1.0,
        }
        img = self.renderer.render(self.snapshot, preset)
        self.assertIsInstance(img, Image.Image)

    def test_render_plot_log_scale(self):
        """Проверка рендеринга графика с логарифмической шкалой log_x и log_y."""
        preset = create_standard_scope_preset()
        plot_w = next(w for w in preset.widgets if w.widget_type == WidgetType.PLOT)
        plot_w.binding["log_x"] = True
        plot_w.binding["log_y"] = True
        img = self.renderer.render(self.snapshot, preset)
        self.assertIsInstance(img, Image.Image)
        self.assertEqual(img.size, (1920, 1080))

    def test_calculate_auto_y_limits_bipolar_round_step(self):
        """Проверка автоматического расчета пределов оси Y: запас >= 10%, целый круглый шаг."""
        # Тест на демонстрационном сигнале CH2 (амплитуда 2.28 В)
        ymin, ymax, step = calculate_auto_y_limits(-2.28, 2.28)
        self.assertLessEqual(ymin, -2.28 * 1.10)
        self.assertGreaterEqual(ymax, 2.28 * 1.10)
        self.assertEqual(step, 1.0)
        self.assertEqual(ymin, -3.0)
        self.assertEqual(ymax, 3.0)
        # Проверяем кратность шагу
        self.assertEqual(ymin % step, 0.0)
        self.assertEqual(ymax % step, 0.0)
        self.assertEqual(int(step), step)

    def test_calculate_auto_y_limits_sine_1v(self):
        """Проверка расчета для стандартного синуса 1.0 В."""
        ymin, ymax, step = calculate_auto_y_limits(-1.0, 1.0)
        self.assertLessEqual(ymin, -1.10)
        self.assertGreaterEqual(ymax, 1.10)
        self.assertEqual(step, 1.0)
        self.assertEqual(ymin, -2.0)
        self.assertEqual(ymax, 2.0)

    def test_calculate_auto_y_limits_unipolar(self):
        """Проверка расчета для однополярного сигнала 0..3.3 В."""
        ymin, ymax, step = calculate_auto_y_limits(0.0, 3.3)
        self.assertEqual(ymin, 0.0)
        self.assertGreaterEqual(ymax, 3.3 * 1.10)
        self.assertEqual(step, 1.0)
        self.assertEqual(ymax, 4.0)

    def test_calculate_auto_y_limits_large_and_small(self):
        """Проверка расчета для больших (220 В) и малых (50 мВ) напряжений."""
        # Большие напряжения 220 В
        ymin, ymax, step = calculate_auto_y_limits(-220.0, 220.0)
        self.assertLessEqual(ymin, -220.0 * 1.10)
        self.assertGreaterEqual(ymax, 220.0 * 1.10)
        self.assertEqual(int(step), step)
        self.assertEqual(ymin % step, 0.0)
        self.assertEqual(ymax % step, 0.0)

        # Малые напряжения 50 мВ
        ymin_s, ymax_s, step_s = calculate_auto_y_limits(-0.05, 0.05)
        self.assertLessEqual(ymin_s, -0.055)
        self.assertGreaterEqual(ymax_s, 0.055)
        self.assertAlmostEqual(ymin_s / step_s, round(ymin_s / step_s), places=5)
        self.assertAlmostEqual(ymax_s / step_s, round(ymax_s / step_s), places=5)


    def test_parse_si_value_all_prefixes_and_layout_conflicts(self):
        """Проверка парсера parse_si_value со всеми СИ-приставками, опечатками и разрешением конфликтов раскладки."""
        from export_studio.engine.formatters import parse_si_value

        # 1. Разрешение конфликта 'г' (Гига) vs 'u' (Микро на той же клавише)
        self.assertEqual(parse_si_value("10г"), 10e9)
        self.assertEqual(parse_si_value("10Г"), 10e9)
        self.assertEqual(parse_si_value("10ГГц"), 10e9)
        self.assertEqual(parse_si_value("10u"), 10e-6)
        self.assertEqual(parse_si_value("10us"), 10e-6)
        self.assertEqual(parse_si_value("10мк"), 10e-6)
        self.assertEqual(parse_si_value("10мкс"), 10e-6)

        # 2. Разрешение регистра 'м' (милли, 10^-3) vs 'М' (мега, 10^6)
        self.assertEqual(parse_si_value("10м"), 10e-3)
        self.assertEqual(parse_si_value("10m"), 10e-3)
        self.assertEqual(parse_si_value("10мс"), 10e-3)
        self.assertEqual(parse_si_value("10ms"), 10e-3)
        self.assertEqual(parse_si_value("10М"), 10e6)
        self.assertEqual(parse_si_value("10M"), 10e6)
        self.assertEqual(parse_si_value("10мгц"), 10e6)
        self.assertEqual(parse_si_value("10mhz"), 10e6)
        self.assertEqual(parse_si_value("10meg"), 10e6)

        # 3. Опечатки раскладки клавиатуры
        # 'ь' -> 'm' (милли)
        self.assertEqual(parse_si_value("1.5ь"), 1.5e-3)
        self.assertEqual(parse_si_value("1.5ьс"), 1.5e-3)
        # 'r' -> 'к' (кило)
        self.assertEqual(parse_si_value("10r"), 10e3)
        # 'л' -> 'k' (кило)
        self.assertEqual(parse_si_value("10л"), 10e3)
        # 'y' -> 'н' (нано)
        self.assertEqual(parse_si_value("10y"), 10e-9)
        # 'зс' -> 'ps' (пико)
        self.assertEqual(parse_si_value("10зс"), 10e-12)

        # 4. Пико, Нано, Кило, Тера
        self.assertEqual(parse_si_value("10п"), 10e-12)
        self.assertEqual(parse_si_value("10p"), 10e-12)
        self.assertEqual(parse_si_value("10пс"), 10e-12)
        self.assertEqual(parse_si_value("10ps"), 10e-12)
        self.assertEqual(parse_si_value("10н"), 10e-9)
        self.assertEqual(parse_si_value("10n"), 10e-9)
        self.assertEqual(parse_si_value("10нс"), 10e-9)
        self.assertEqual(parse_si_value("10ns"), 10e-9)
        self.assertEqual(parse_si_value("10к"), 10e3)
        self.assertEqual(parse_si_value("10k"), 10e3)
        self.assertEqual(parse_si_value("10кгц"), 10e3)
        self.assertEqual(parse_si_value("10khz"), 10e3)
        self.assertEqual(parse_si_value("10Т"), 10e12)
        self.assertEqual(parse_si_value("10T"), 10e12)
        self.assertEqual(parse_si_value("10тгц"), 10e12)

        # 5. Запятые, знаки и базовые единицы
        self.assertEqual(parse_si_value("1,5мс"), 1.5e-3)
        self.assertEqual(parse_si_value("-2,28 В"), -2.28)
        self.assertEqual(parse_si_value("+5.5V"), 5.5)
        self.assertEqual(parse_si_value("100"), 100.0)
        self.assertIsNone(parse_si_value("invalid"))

    def test_custom_widget_renderer_seam(self):
        """Проверка подключаемости пользовательского рендерера через шов WidgetRenderer."""
        from export_studio.template_schema import LayoutTemplate, WidgetConfig, WidgetType

        called = []

        class StubTextRenderer:
            def render(self, ctx, widget):
                called.append((widget.widget_id, ctx.dpi))

        renderer = StudioRenderer()
        renderer.register_widget_renderer(WidgetType.TEXT, StubTextRenderer())

        tmpl = LayoutTemplate()
        tmpl.add_widget(WidgetConfig(widget_id="stub_txt", widget_type=WidgetType.TEXT, rect=(10, 10, 100, 40)))
        img = renderer.render(self.snapshot, tmpl)

        self.assertIsNotNone(img)
        self.assertEqual(called, [("stub_txt", tmpl.canvas.dpi)])

    def test_clipboard_adapter_seam(self):
        """Проверка изоляции Win32 буфера обмена за швом ClipboardAdapter."""
        from export_studio.engine.presets import create_standard_scope_preset

        captured = []

        class StubClipboard:
            def copy_image(self, image):
                captured.append(image.size)
                return True

        renderer = StudioRenderer(clipboard_adapter=StubClipboard())
        ok = renderer.copy_to_clipboard(self.snapshot, create_standard_scope_preset())

        self.assertTrue(ok)
        self.assertEqual(len(captured), 1)
        self.assertEqual(captured[0], (1920, 1080))

    def test_invalid_latex_fallback_does_not_crash(self):
        """Проверка: синтаксически битый LaTeX не роняет рендеринг и рисует текст-заглушку."""
        from export_studio.template_schema import LayoutTemplate, WidgetConfig, WidgetType

        renderer = StudioRenderer()
        tmpl = LayoutTemplate()
        tmpl.add_widget(
            WidgetConfig(
                widget_id="broken_math",
                widget_type=WidgetType.MATH,
                rect=(20, 20, 300, 100),
                binding={"latex": r"\frac{1}{"},
            )
        )
        img = renderer.render(self.snapshot, tmpl)
        self.assertEqual(img.size, (1920, 1080))

    def test_default_font_path_respected(self):
        """Проверка: переданный default_font_path используется в get_font первым."""
        renderer = StudioRenderer(default_font_path="arial.ttf")
        font = renderer.get_font(size=16)
        self.assertIsNotNone(font)
        self.assertIn(("arial.ttf", 16), renderer._font_cache)

    def test_metrics_table_renders_metrics_and_metadata_variables(self):
        """Проверка: виджет METRICS_TABLE поддерживает как метрики, так и переменные метаданных."""
        from export_studio.template_schema import LayoutTemplate, WidgetConfig, WidgetType

        renderer = StudioRenderer()
        tmpl = LayoutTemplate()
        tmpl.add_widget(
            WidgetConfig(
                widget_id="tbl_mixed",
                widget_type=WidgetType.METRICS_TABLE,
                rect=(20, 20, 500, 400),
                title="ПАРАМЕТРЫ И МЕТАДАННЫЕ",
                binding={"fields": ["vpp", "device.model", "session.operator"]},
            )
        )
        img = renderer.render(self.snapshot, tmpl)
        self.assertEqual(img.size, (1920, 1080))


if __name__ == "__main__":
    unittest.main()
