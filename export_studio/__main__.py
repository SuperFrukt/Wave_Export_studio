"""
Точка входа для автономного запуска Export Studio:
1. Как модуль: python -m export_studio
2. Напрямую по файлу: python export_studio/__main__.py
"""

import os
import sys

# Обеспечиваем доступ к пакету export_studio при любом способе вызова
project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if project_root not in sys.path:
    sys.path.insert(0, project_root)

from export_studio.gui.editor_window import open_export_studio
from export_studio.logging_setup import get_logger, setup_logging


def main():
    debug = "--debug" in sys.argv or "-d" in sys.argv
    setup_logging(debug=debug, install_excepthook=True, console=debug)
    logger = get_logger("main")
    project_path = next(
        (arg for arg in sys.argv[1:] if not arg.startswith("-") and arg.lower().endswith(".esproj")),
        None,
    )
    logger.info("Запуск Export Studio (debug=%s, project=%s)", debug, project_path or "demo")
    open_export_studio(debug=debug, project_path=project_path)

if __name__ == "__main__":
    main()
