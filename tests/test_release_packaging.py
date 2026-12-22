"""
Тесты совместимости с frozen-сборкой PyInstaller и механизма --self-check.
"""

import os
import sys
import tempfile
import unittest
from unittest.mock import patch

from export_studio.__main__ import run_self_check
from export_studio.gui.editor_window import ExportStudioWindow
from export_studio.logging_setup import get_logger, setup_logging, shutdown_logging


class TestReleasePackaging(unittest.TestCase):
    def tearDown(self):
        shutdown_logging()

    def test_get_web_entry_path_frozen_meipass(self):
        """В frozen-режиме get_web_entry_path() находит index.html внутри sys._MEIPASS."""
        with tempfile.TemporaryDirectory() as tmpdir:
            expected = os.path.join(tmpdir, "export_studio", "web", "index.html")
            os.makedirs(os.path.dirname(expected), exist_ok=True)
            with open(expected, "w", encoding="utf-8") as f:
                f.write("<!doctype html>")

            with (
                patch.object(sys, "frozen", True, create=True),
                patch.object(sys, "_MEIPASS", tmpdir, create=True),
            ):
                resolved = ExportStudioWindow.get_web_entry_path()
                self.assertEqual(os.path.normpath(resolved), os.path.normpath(expected))

    def test_setup_logging_windowed_stderr_none(self):
        """setup_logging(debug=True, console=True) не падает при sys.stderr is None (console=False)."""
        with tempfile.TemporaryDirectory() as tmpdir:
            with patch.object(sys, "stderr", None):
                setup_logging(log_dir=tmpdir, debug=True, console=True, install_excepthook=False)
                get_logger("frozen_test").info("проверка записи без stderr")
            shutdown_logging()

    def test_run_self_check_passes(self):
        """Самопроверка окружения и headless-рендера завершается успешно."""
        report = run_self_check()
        self.assertTrue(report["success"], f"self-check errors: {report.get('errors')}")
        self.assertTrue(report["checks"]["web_entry"]["ok"])
        self.assertTrue(report["checks"]["headless_render"]["ok"])
        self.assertTrue(report["checks"]["diagnostics"]["ok"])
        self.assertEqual(report["checks"]["headless_render"]["size"], [1920, 1080])


if __name__ == "__main__":
    unittest.main()
