"""
Точка входа для автономного запуска Export Studio:
1. Как модуль: python -m export_studio
2. Напрямую по файлу: python export_studio/__main__.py
3. Из собранного исполняемого файла PyInstaller: ExportStudio.exe
"""

from __future__ import annotations

import json
import multiprocessing
import os
import sys
import tempfile
from typing import Any, Dict, Optional

# Обеспечиваем доступ к пакету export_studio при любом способе вызова
if not getattr(sys, "frozen", False):
    project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    if project_root not in sys.path:
        sys.path.insert(0, project_root)

from export_studio.gui.editor_window import (
    ExportStudioWindow,
    create_demo_snapshot,
    open_export_studio,
)
from export_studio.logging_setup import get_log_file_path, get_logger, setup_logging


def _show_fatal_error_dialog(message: str) -> None:
    """Показывает нативное окно ошибки в frozen Windows-сборке без консоли."""
    if not (getattr(sys, "frozen", False) and sys.platform.startswith("win")):
        return
    try:
        import ctypes

        ctypes.windll.user32.MessageBoxW(
            0,
            message,
            "Export Studio — Критическая ошибка",
            0x00000010,  # MB_ICONERROR
        )
    except Exception:
        pass


def run_self_check() -> Dict[str, Any]:
    """
    Выполняет неинтерактивную smoke-проверку окружения, ресурсов и движка рендеринга.
    Используется после сборки PyInstaller (`ExportStudio.exe --self-check`).
    """
    checks: Dict[str, Any] = {}
    errors = []

    # 1. Веб-интерфейс и ключевые модули
    try:
        index_path = ExportStudioWindow.get_web_entry_path()
        web_dir = os.path.dirname(index_path)
        required = [
            "index.html",
            os.path.join("static", "app.js"),
            os.path.join("static", "fabric.min.js"),
            os.path.join("static", "katex.min.js"),
            os.path.join("static", "js", "utils", "decimation.js"),
            os.path.join("static", "js", "core", "logger.js"),
            os.path.join("static", "js", "ui", "diagnostics-modal.js"),
        ]
        missing = [rel for rel in required if not os.path.exists(os.path.join(web_dir, rel))]
        checks["web_entry"] = {"path": index_path, "missing": missing, "ok": len(missing) == 0}
        if missing:
            errors.append(f"Отсутствуют веб-ассеты: {missing}")
    except Exception as exc:
        checks["web_entry"] = {"ok": False, "error": str(exc)}
        errors.append(f"web_entry: {exc}")

    # 2. Импорт pywebview и .NET runtime (pythonnet / clr_loader)
    import_results: Dict[str, str] = {}
    for mod_name in ("webview", "webview.platforms.winforms", "pythonnet", "clr_loader"):
        try:
            __import__(mod_name)
            import_results[mod_name] = "ok"
        except Exception as exc:
            import_results[mod_name] = f"error: {exc}"
            if mod_name in ("webview", "pythonnet", "clr_loader"):
                errors.append(f"import {mod_name}: {exc}")
    checks["imports"] = import_results

    # 3. Headless-рендер демо-снимка
    try:
        from export_studio.engine.presets import create_standard_scope_preset
        from export_studio.engine.renderer import StudioRenderer

        renderer = StudioRenderer()
        img = renderer.render(create_demo_snapshot(), create_standard_scope_preset())
        ok_size = img.size == (1920, 1080)
        checks["headless_render"] = {"ok": ok_size, "size": list(img.size)}
        if not ok_size:
            errors.append(f"Неверный размер рендера: {img.size}")
    except Exception as exc:
        checks["headless_render"] = {"ok": False, "error": str(exc)}
        errors.append(f"headless_render: {exc}")

    # 4. Диагностика и экспорт .zip во временную папку
    try:
        from export_studio.diagnostics import export_diagnostics_bundle
        from export_studio.gui.bridge import StudioBridgeApi

        api = StudioBridgeApi(snapshot=create_demo_snapshot())
        diag_info = api.get_diagnostics_info()
        with tempfile.TemporaryDirectory() as tmpdir:
            zip_path = os.path.join(tmpdir, "self_check_diag.zip")
            export_diagnostics_bundle(zip_path, anonymize=True, include_logs=True, log_dir=tmpdir)
            zip_ok = os.path.exists(zip_path) and os.path.getsize(zip_path) > 100
        checks["diagnostics"] = {"ok": bool(diag_info.get("success") and zip_ok)}
        if not checks["diagnostics"]["ok"]:
            errors.append("diagnostics bundle self-check failed")
    except Exception as exc:
        checks["diagnostics"] = {"ok": False, "error": str(exc)}
        errors.append(f"diagnostics: {exc}")

    return {
        "success": len(errors) == 0,
        "frozen": bool(getattr(sys, "frozen", False)),
        "executable": sys.executable,
        "checks": checks,
        "errors": errors,
    }


def _extract_flag_value(argv: list[str], flag: str) -> Optional[str]:
    if flag in argv:
        idx = argv.index(flag)
        if idx + 1 < len(argv):
            return argv[idx + 1]
    prefix = f"{flag}="
    for arg in argv:
        if arg.startswith(prefix):
            return arg[len(prefix):]
    return None


def main() -> int:
    multiprocessing.freeze_support()
    argv = sys.argv[1:]
    debug = "--debug" in argv or "-d" in argv
    self_check = "--self-check" in argv
    self_check_out = _extract_flag_value(argv, "--self-check-out")

    setup_logging(debug=debug, install_excepthook=True, console=debug)
    logger = get_logger("main")

    if self_check:
        logger.info("Запуск самопроверки Export Studio (--self-check)")
        result = run_self_check()
        payload = json.dumps(result, ensure_ascii=False, indent=2)
        if self_check_out:
            parent = os.path.dirname(os.path.abspath(self_check_out))
            if parent:
                os.makedirs(parent, exist_ok=True)
            with open(self_check_out, "w", encoding="utf-8") as f:
                f.write(payload)
        if sys.stdout is not None:
            print(payload)
        logger.info("Самопроверка завершена: success=%s", result["success"])
        return 0 if result["success"] else 1

    project_path = next(
        (arg for arg in argv if not arg.startswith("-") and arg.lower().endswith(".esproj")),
        None,
    )
    logger.info(
        "Запуск Export Studio (frozen=%s, debug=%s, project=%s)",
        bool(getattr(sys, "frozen", False)),
        debug,
        project_path or "demo",
    )
    try:
        open_export_studio(debug=debug, project_path=project_path)
        return 0
    except Exception as exc:
        logger.exception("Критическая ошибка при запуске Export Studio")
        log_file = get_log_file_path() or "~/.export_studio/logs/export_studio.log"
        _show_fatal_error_dialog(
            f"Не удалось запустить Export Studio:\n\n{exc}\n\nПодробности записаны в журнал:\n{log_file}"
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
