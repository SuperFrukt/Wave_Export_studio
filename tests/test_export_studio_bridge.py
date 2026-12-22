"""
Тесты архитектурного моста (StudioBridgeApi) между Python и Fabric.js (pywebview).
"""

import os
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from export_studio.dto import (
    ExportDataSnapshot,
    TraceData,
    TraceType,
    CursorItem,
    CursorType,
    MetricItem,
)
from export_studio.template_schema import (
    LayoutTemplate,
    WidgetConfig,
    WidgetType,
    ThemeMode,
)
from export_studio.gui.bridge import StudioBridgeApi
from export_studio.gui.editor_window import ExportStudioWindow, create_demo_snapshot, open_export_studio


class TestExportStudioBridge(unittest.TestCase):
    def setUp(self):
        self.snapshot = create_demo_snapshot()
        self.api = StudioBridgeApi(snapshot=self.snapshot)

    def test_get_snapshot_data(self):
        """Проверка передачи данных измерительного снимка в JavaScript."""
        data = self.api.get_snapshot_data()
        self.assertIn("traces", data)
        self.assertIn("ch1", data["traces"])
        self.assertIn("ch2", data["traces"])
        # Проверяем, что массивы передаются как списки (не сжатые zlib) для прямого чтения Fabric.js
        self.assertIn("x_data", data["traces"]["ch1"])
        self.assertIn("y_data", data["traces"]["ch1"])
        self.assertIsInstance(data["traces"]["ch1"]["x_data"], list)
        self.assertGreater(len(data["traces"]["ch1"]["x_data"]), 10)

        # Проверяем наличие словаря переменных/плейсхолдеров
        self.assertIn("variables", data)
        self.assertEqual(data["variables"]["device.vendor"], "Hantek")
        self.assertEqual(data["variables"]["device.model"], "DSO2D10")

    def test_get_and_save_template(self):
        """Проверка чтения и сохранения шаблона оформления через мост."""
        template_dict = self.api.get_template()
        self.assertIn("template_id", template_dict)
        self.assertIn("widgets", template_dict)

        # Модифицируем шаблон и отправляем обратно через save_template
        template_dict["name"] = "Модифицированный шаблон"
        res = self.api.save_template(template_dict)
        self.assertTrue(res["success"])
        self.assertEqual(self.api.template.name, "Модифицированный шаблон")

    def test_get_presets_and_themes(self):
        """Проверка получения списка пресетов и цветовых палитр тем."""
        presets = self.api.get_presets()
        self.assertGreaterEqual(len(presets), 3)
        preset_ids = [p["preset_id"] for p in presets]
        self.assertIn("scope_standard", preset_ids)
        self.assertIn("scope_and_spectrum", preset_ids)
        self.assertIn("gost_print", preset_ids)

        palettes = self.api.get_theme_palettes()
        self.assertIn("dark", palettes)
        self.assertIn("light", palettes)
        self.assertIn("print_bw", palettes)
        self.assertIn("blueprint", palettes)
        self.assertIn("bg_canvas", palettes["dark"])
        for theme_name in ("dark", "light", "print_bw", "blueprint"):
            self.assertIn("plot_bg", palettes[theme_name])
            self.assertTrue(palettes[theme_name]["plot_bg"].startswith("#"))
        self.assertEqual(palettes["light"]["plot_bg"], "#FFFFFF")
        self.assertEqual(palettes["light"]["text_primary"], "#0F172A")
        self.assertEqual(palettes["light"]["text_secondary"], "#334155")

    def test_save_and_load_template_file(self):
        """Проверка сохранения и загрузки файла шаблона JSON."""
        with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as tf:
            temp_path = tf.name

        try:
            self.api.template.name = "Тестовый шаблон файла"
            save_res = self.api.save_template_file(file_path=temp_path)
            self.assertTrue(save_res["success"])
            self.assertTrue(os.path.exists(temp_path))

            # Сбрасываем имя и загружаем обратно
            self.api.template.name = "Другое имя"
            load_res = self.api.load_template_file(file_path=temp_path)
            self.assertTrue(load_res["success"])
            self.assertEqual(self.api.template.name, "Тестовый шаблон файла")
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    def test_export_file_png_and_pdf(self):
        """Проверка рендеринга и экспорта в PNG и PDF через мост."""
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf_png:
            png_path = tf_png.name
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tf_pdf:
            pdf_path = tf_pdf.name

        try:
            res_png = self.api.export_file(format="png", output_path=png_path)
            self.assertTrue(res_png["success"])
            self.assertGreater(os.path.getsize(png_path), 500)

            res_pdf = self.api.export_file(format="pdf", output_path=pdf_path)
            self.assertTrue(res_pdf["success"])
            self.assertGreater(os.path.getsize(pdf_path), 500)
        finally:
            for p in (png_path, pdf_path):
                if os.path.exists(p):
                    os.remove(p)

    def test_copy_to_clipboard(self):
        """Проверка вызова копирования в буфер обмена Windows через мост."""
        with patch.object(self.api.renderer, "copy_to_clipboard", return_value=True):
            res = self.api.copy_to_clipboard()
            self.assertTrue(res["success"])

    def test_open_export_studio_initialization(self):
        """Проверка инициализации open_export_studio без автоматического запуска цикла."""
        studio = open_export_studio(snapshot=self.snapshot, run_window=False)
        self.assertIsInstance(studio, ExportStudioWindow)
        self.assertIsNotNone(studio.bridge_api)
        self.assertEqual(studio.snapshot.device.model, "DSO2D10")

    def test_font_styling_persistence(self):
        """Проверка сохранения и чтения кастомных стилей шрифта (axis_font_size, title_font_size)."""
        tmpl = self.api.get_template()
        plot_w = next(w for w in tmpl["widgets"] if w["widget_type"] == "plot")
        plot_w["style"]["axis_font_size"] = 16
        plot_w["style"]["title_font_size"] = 22
        plot_w["style"]["font_family"] = "Consolas"
        plot_w["style"]["axis_bold"] = True

        saved = self.api.save_template(tmpl)
        self.assertTrue(saved)

        reloaded = self.api.get_template()
        reloaded_plot = next(w for w in reloaded["widgets"] if w["widget_type"] == "plot")
        self.assertEqual(reloaded_plot["style"]["axis_font_size"], 16)
        self.assertEqual(reloaded_plot["style"]["title_font_size"], 22)
        self.assertEqual(reloaded_plot["style"]["font_family"], "Consolas")
        self.assertTrue(reloaded_plot["style"]["axis_bold"])

    def test_plot_title_align_persistence(self):
        """Проверка сохранения и рендеринга выравнивания заголовка графика."""
        tmpl = self.api.get_template()
        plot_w = next(w for w in tmpl["widgets"] if w["widget_type"] == "plot")
        plot_w["style"]["title_align"] = "center"
        self.api.save_template(tmpl)

        reloaded = self.api.get_template()
        reloaded_plot = next(w for w in reloaded["widgets"] if w["widget_type"] == "plot")
        self.assertEqual(reloaded_plot["style"]["title_align"], "center")

    def test_cursor_binding_channel_persistence(self):
        """Проверка сохранения и чтения канала привязки и режима курсоров."""
        tmpl = self.api.get_template()
        plot_w = next(w for w in tmpl["widgets"] if w["widget_type"] == "plot")
        plot_w["binding"]["cursors"] = {
            "mode": "XY",
            "source": "ch2",
            "x1": 0.001,
            "x2": 0.002,
            "y1": -1.5,
            "y2": 1.5,
        }
        res = self.api.save_template(tmpl)
        self.assertTrue(res["success"])

        reloaded = self.api.get_template()
        reloaded_plot = next(w for w in reloaded["widgets"] if w["widget_type"] == "plot")
        cursors = reloaded_plot["binding"]["cursors"]
        self.assertEqual(cursors["mode"], "XY")
        self.assertEqual(cursors["source"], "ch2")
        self.assertEqual(cursors["x1"], 0.001)
        self.assertEqual(cursors["y2"], 1.5)

    def test_signal_scale_bridge_methods(self):
        """Проверка доступа к единому модулю масштабирования и СИ-парсинга через мост."""
        res_si = self.api.parse_si_value("500 мкс")
        self.assertTrue(res_si["success"])
        self.assertAlmostEqual(res_si["value"], 500e-6)

        res_bad = self.api.parse_si_value("invalid_text")
        self.assertFalse(res_bad["success"])
        self.assertIsNone(res_bad["value"])

        lim = self.api.calculate_auto_y_limits(-1.0, 1.0)
        self.assertEqual(lim["step"], 1.0)
        self.assertLessEqual(lim["ymin"], -1.1)
        self.assertGreaterEqual(lim["ymax"], 1.1)

    def test_invalid_template_data_propagates_error(self):
        """Проверка: ошибка валидации template_data прерывает экспорт/сохранение."""
        res = self.api.export_file(format="png", template_data="{broken_json")
        self.assertFalse(res["success"])
        self.assertIn("error", res)

        bad_lim = self.api.calculate_auto_y_limits("not_a_number", 1.0)
        self.assertFalse(bad_lim["success"])
        self.assertIn("error", bad_lim)

    def test_wysiwyg_image_data_url_export_and_clipboard(self):
        """Проверка WYSIWYG-экспорта (image_data_url) в PNG, PDF и буфер обмена."""
        import base64
        import io
        from unittest.mock import patch
        from PIL import Image

        img = Image.new("RGBA", (320, 180), (18, 18, 20, 255))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        data_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

        with tempfile.TemporaryDirectory() as tmpdir:
            png_path = os.path.join(tmpdir, "wysiwyg.png")
            pdf_path = os.path.join(tmpdir, "wysiwyg.pdf")

            res_png = self.api.export_file(format="png", output_path=png_path, image_data_url=data_url)
            self.assertTrue(res_png["success"])
            self.assertTrue(os.path.exists(png_path))
            with Image.open(png_path) as out_png:
                self.assertEqual(out_png.size, (320, 180))

            res_pdf = self.api.export_file(format="pdf", output_path=pdf_path, image_data_url=data_url)
            self.assertTrue(res_pdf["success"])
            self.assertTrue(os.path.exists(pdf_path))
            self.assertGreater(os.path.getsize(pdf_path), 500)

        with patch.object(self.api.renderer._clipboard, "copy_image", return_value=True) as mock_clip:
            res_clip = self.api.copy_to_clipboard(image_data_url=data_url)
            self.assertTrue(res_clip["success"])
            mock_clip.assert_called_once()
            self.assertEqual(mock_clip.call_args[0][0].size, (320, 180))


if __name__ == "__main__":
    unittest.main()

