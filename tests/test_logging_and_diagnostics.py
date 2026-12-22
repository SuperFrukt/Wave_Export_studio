"""
Тесты подсистемы логирования, экспорта диагностических архивов и добровольной отправки отчётов.
"""

import io
import json
import os
import tempfile
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlparse
import zipfile

from export_studio.diagnostics import (
    build_github_issue_url,
    build_mailto_url,
    build_markdown_report,
    collect_system_info,
    export_diagnostics_bundle,
    send_report_to_endpoint,
)
from export_studio.gui.bridge import StudioBridgeApi
from export_studio.gui.editor_window import create_demo_snapshot
from export_studio.logging_setup import (
    LOG_FILENAME,
    get_logger,
    get_ring_buffer,
    sanitize_text,
    setup_logging,
    shutdown_logging,
)


class TestLoggingAndDiagnostics(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.log_dir = self.tmpdir.name
        setup_logging(log_dir=self.log_dir, debug=False, install_excepthook=False, console=False)
        get_ring_buffer().clear()

    def tearDown(self):
        shutdown_logging()
        self.tmpdir.cleanup()

    def test_file_and_ring_buffer_logging_and_filtering(self):
        """Проверка записи в файл и кольцевой буфер, фильтрации по уровню/тексту и счётчиков."""
        log = get_logger("test_mod")
        log.debug("отладочное сообщение alpha")
        log.info("инфо сообщение beta")
        log.warning("предупреждение gamma")
        try:
            raise ValueError("тестовое исключение delta")
        except ValueError:
            log.exception("критическая ошибка")

        log_path = os.path.join(self.log_dir, LOG_FILENAME)
        self.assertTrue(os.path.exists(log_path))
        with open(log_path, "r", encoding="utf-8") as f:
            content = f.read()
        self.assertIn("отладочное сообщение alpha", content)
        self.assertIn("тестовое исключение delta", content)

        ring = get_ring_buffer()
        counts = ring.get_counts()
        self.assertEqual(counts["errors"], 1)
        self.assertEqual(counts["warnings"], 1)
        self.assertEqual(counts["buffered"], 4)

        only_err = ring.get_entries(min_level="ERROR")
        self.assertEqual(len(only_err), 1)
        self.assertIn("ValueError", only_err[0]["traceback"])

        by_search = ring.get_entries(min_level="DEBUG", search="gamma")
        self.assertEqual(len(by_search), 1)
        self.assertEqual(by_search[0]["level"], "WARNING")

    def test_sanitize_text_masks_user_paths_and_tokens(self):
        """Проверка маскирования имени пользователя в путях Windows/Unix и секретов."""
        raw = (
            r"Ошибка чтения C:\Users\SecretName\Documents\report.esproj "
            "или C:/Users/Alice/file.json и /home/bob/data.csv и /Users/carol/app.log "
            "Authorization: Bearer abc123xyz token=my_secret_token password='pw123'"
        )
        cleaned = sanitize_text(raw)
        self.assertNotIn("SecretName", cleaned)
        self.assertNotIn("Alice", cleaned)
        self.assertNotIn("/home/bob", cleaned)
        self.assertNotIn("/Users/carol", cleaned)
        self.assertNotIn("abc123xyz", cleaned)
        self.assertNotIn("my_secret_token", cleaned)
        self.assertNotIn("pw123", cleaned)
        self.assertIn("<REDACTED>", cleaned)

    def test_collect_system_info_and_markdown_report(self):
        """Проверка сбора системной сводки и формирования Markdown-отчёта."""
        get_logger("report_test").error("сбой экспорта в C:\\Users\\TestUser\\out.pdf")
        info = collect_system_info(anonymize=True)
        self.assertEqual(info["app_name"], "Export Studio")
        self.assertIn("dependencies", info)
        self.assertIn("numpy", info["dependencies"])
        self.assertEqual(info["session_counts"]["errors"], 1)

        md = build_markdown_report(title="Баг PDF", description="Не сохраняется", anonymize=True)
        self.assertIn("# Баг PDF", md)
        self.assertIn("Не сохраняется", md)
        self.assertIn("Последние ошибки", md)
        self.assertNotIn("TestUser", md)

    def test_export_diagnostics_zip_and_log(self):
        """Проверка экспорта .zip (с/без шаблона, с анонимизацией) и текстового .log."""
        get_logger("export_test").info(r"Открыт файл C:\Users\JohnDoe\test.esproj")
        zip_no_tmpl = os.path.join(self.log_dir, "bundle_no_tmpl.zip")
        saved = export_diagnostics_bundle(
            zip_no_tmpl,
            anonymize=True,
            include_logs=True,
            include_template=False,
            title="Тест",
            description="Проверка архива",
            log_dir=self.log_dir,
        )
        self.assertTrue(os.path.exists(saved))
        with zipfile.ZipFile(saved, "r") as zf:
            names = set(zf.namelist())
            self.assertIn("report.md", names)
            self.assertIn("system_info.json", names)
            self.assertIn(f"logs/{LOG_FILENAME}", names)
            self.assertNotIn("layout_template.json", names)
            log_text = zf.read(f"logs/{LOG_FILENAME}").decode("utf-8")
            self.assertNotIn("JohnDoe", log_text)

        zip_with_tmpl = os.path.join(self.log_dir, "bundle_with_tmpl.zip")
        export_diagnostics_bundle(
            zip_with_tmpl,
            anonymize=True,
            include_logs=True,
            include_template=True,
            template_dict={"template_id": "t1", "widgets": []},
            log_dir=self.log_dir,
        )
        with zipfile.ZipFile(zip_with_tmpl, "r") as zf:
            self.assertIn("layout_template.json", zf.namelist())

        txt_path = os.path.join(self.log_dir, "exported.log")
        export_diagnostics_bundle(txt_path, anonymize=True, include_logs=True, log_dir=self.log_dir)
        with open(txt_path, "r", encoding="utf-8") as f:
            raw_log = f.read()
        self.assertNotIn("JohnDoe", raw_log)
        self.assertIn("<USER>", raw_log)

    def test_github_issue_url_and_mailto_url(self):
        """Проверка формирования URL для GitHub Issue (с лимитом длины) и mailto."""
        long_desc = "ошибка " * 2000
        url = build_github_issue_url(
            title="Ошибка с длинным текстом",
            description=long_desc,
            repo_url="https://github.com/example/repo",
            max_body_chars=1200,
        )
        parsed = urlparse(url)
        self.assertEqual(parsed.scheme, "https")
        self.assertEqual(parsed.netloc, "github.com")
        self.assertEqual(parsed.path, "/example/repo/issues/new")
        qs = parse_qs(parsed.query)
        self.assertIn("title", qs)
        self.assertIn("body", qs)
        self.assertLessEqual(len(qs["body"][0]), 1400)

        mailto = build_mailto_url("dev@example.com", title="Сбой", description="Шаги")
        self.assertTrue(mailto.startswith("mailto:dev@example.com?"))

    def test_send_report_to_endpoint(self):
        """Проверка отправки отчёта по HTTP POST (успех 200, ошибка сети, отказ file://)."""
        bad_scheme = send_report_to_endpoint("file:///etc/passwd", title="Bad")
        self.assertFalse(bad_scheme["success"])

        fake_resp = MagicMock()
        fake_resp.status = 200
        fake_resp.read.return_value = b'{"ok": true}'
        fake_resp.__enter__.return_value = fake_resp
        fake_resp.__exit__.return_value = False

        with patch("export_studio.diagnostics.urllib_request.urlopen", return_value=fake_resp) as mock_open:
            ok = send_report_to_endpoint(
                "https://example.com/bug",
                title="Тест",
                description="Детали",
                include_template=True,
                template_dict={"template_id": "demo"},
            )
            self.assertTrue(ok["success"])
            self.assertEqual(ok["status"], 200)
            req = mock_open.call_args[0][0]
            body = json.loads(req.data.decode("utf-8"))
            self.assertEqual(body["title"], "Тест")
            self.assertEqual(body["template"]["template_id"], "demo")

        with patch("export_studio.diagnostics.urllib_request.urlopen", side_effect=OSError("no network")):
            fail = send_report_to_endpoint("https://example.com/bug", title="Тест")
            self.assertFalse(fail["success"])
            self.assertIn("no network", fail["error"])

    def test_bridge_logging_and_diagnostics_api(self):
        """Проверка всех методов логирования и диагностики StudioBridgeApi."""
        api = StudioBridgeApi(snapshot=create_demo_snapshot())

        res_evt = api.log_client_event("ERROR", "plot", "Сбой рендера JS", "Error: boom\n at plot.js:10")
        self.assertTrue(res_evt["success"])
        self.assertGreaterEqual(res_evt["counts"]["errors"], 1)

        recent = api.get_recent_logs(min_level="ERROR", search="boom")
        self.assertTrue(recent["success"])
        self.assertEqual(len(recent["entries"]), 1)
        self.assertEqual(recent["entries"][0]["source"], "web")

        diag = api.get_diagnostics_info()
        self.assertTrue(diag["success"])
        self.assertIn("github_url", diag)
        self.assertIn("system_info", diag)

        md_res = api.build_bug_report(title="Отчёт", description="Описание")
        self.assertTrue(md_res["success"])
        self.assertIn("Сбой рендера JS", md_res["report"])

        zip_path = os.path.join(self.log_dir, "bridge_diag.zip")
        exp_res = api.export_logs(file_path=zip_path, title="Из моста", include_template=True)
        self.assertTrue(exp_res["success"])
        self.assertTrue(os.path.exists(zip_path))

        with patch("export_studio.diagnostics.webbrowser.open", return_value=True) as mock_browser:
            gh_res = api.open_github_issue(title="Issue из моста", save_archive_first=False)
            self.assertTrue(gh_res["success"])
            mock_browser.assert_called_once()

        fake_resp = MagicMock()
        fake_resp.status = 201
        fake_resp.read.return_value = b"created"
        fake_resp.__enter__.return_value = fake_resp
        fake_resp.__exit__.return_value = False
        with patch("export_studio.diagnostics.urllib_request.urlopen", return_value=fake_resp):
            send_res = api.send_bug_report(endpoint_url="https://example.com/hook", title="Hook")
            self.assertTrue(send_res["success"])
            self.assertEqual(send_res["status"], 201)

        # clear_log_buffer очищает память, но не удаляет файл на диске
        cleared = api.clear_log_buffer()
        self.assertTrue(cleared["success"])
        self.assertEqual(cleared["counts"]["buffered"], 0)
        self.assertTrue(os.path.exists(os.path.join(self.log_dir, LOG_FILENAME)))


if __name__ == "__main__":
    unittest.main()
