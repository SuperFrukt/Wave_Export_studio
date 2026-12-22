"""
Графический интерфейс Export Studio (ExportStudioWindow).

Управляет жизненным циклом нативного окна pywebview поверх локального
веб-интерфейса (Fabric.js + KaTeX) и двустороннего моста StudioBridgeApi.
"""

from __future__ import annotations
import copy
import os
import sys
from typing import Any, Dict, Optional

import numpy as np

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
from export_studio.template_schema import LayoutTemplate
from export_studio.engine.renderer import StudioRenderer
from export_studio.engine.presets import create_standard_scope_preset
from export_studio.gui.bridge import StudioBridgeApi
from export_studio.logging_setup import get_logger, setup_logging

logger = get_logger("gui.editor_window")


def create_demo_snapshot() -> ExportDataSnapshot:
    """Генерирует демонстрационный измерительный снимок для автономного запуска."""
    snapshot = ExportDataSnapshot(
        device=DeviceMetadata(
            vendor="Hantek",
            model="DSO2D10",
            serial="HTK-2026-X88",
            firmware="3.2.14",
            channels=2,
        ),
        session=SessionMetadata(
            title="Протокол испытаний аналогового тракта",
            operator="Ведущий инженер",
            dut_name="Усилитель звуковой частоты УЗЧ-01",
            notes="Гармонический сигнал 1 кГц, нагрузка 8 Ом",
        ),
    )

    # 1. Осциллограмма CH1 (Вход 1 кГц, 1.0 В)
    t = np.linspace(0, 0.003, 1500, dtype=np.float32)
    v1 = 1.0 * np.sin(2 * np.pi * 1000 * t).astype(np.float32)
    snapshot.add_trace(
        TraceData(
            trace_id="ch1",
            name="CH1 (Вход генератора)",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=t,
            y_data=v1,
            x_unit="с",
            y_unit="В",
            scale_x=0.0005,
            scale_y=0.5,
            color="#FFD700",
        )
    )

    # 2. Осциллограмма CH2 (Выход 2.2 В с легким насыщением)
    v2 = (
        2.2 * np.sin(2 * np.pi * 1000 * t - 0.2)
        + 0.08 * np.sin(4 * np.pi * 1000 * t)
    ).astype(np.float32)
    snapshot.add_trace(
        TraceData(
            trace_id="ch2",
            name="CH2 (Выход усилителя)",
            trace_type=TraceType.TIME_DOMAIN,
            x_data=t,
            y_data=v2,
            x_unit="с",
            y_unit="В",
            scale_x=0.0005,
            scale_y=1.0,
            color="#00E5FF",
        )
    )

    # 3. Спектр FFT
    freqs = np.linspace(0, 20000, 1000, dtype=np.float32)
    amps_db = (
        -80.0
        + 74.0 * np.exp(-((freqs - 1000) / 80) ** 2)
        + 42.0 * np.exp(-((freqs - 2000) / 80) ** 2)
        + 31.0 * np.exp(-((freqs - 3000) / 80) ** 2)
    ).astype(np.float32)
    snapshot.add_trace(
        TraceData(
            trace_id="fft_ch1",
            name="Спектр FFT (Выход)",
            trace_type=TraceType.FREQUENCY_DOMAIN,
            x_data=freqs,
            y_data=amps_db,
            x_unit="Гц",
            y_unit="дБВ",
            x_label="Частота",
            y_label="Амплитуда",
            color="#FF5252",
        )
    )

    # 4. Метрики
    snapshot.add_metric(
        MetricItem(key="vpp", title="Размах Vpp", value=4.42, unit="В", formatted_value="4.42 В")
    )
    snapshot.add_metric(
        MetricItem(key="vrms", title="СКЗ Vrms", value=1.56, unit="В", formatted_value="1.56 В")
    )
    snapshot.add_metric(
        MetricItem(key="freq", title="Частота", value=1000.0, unit="Гц", formatted_value="1.000 кГц")
    )
    snapshot.add_metric(
        MetricItem(
            key="thd",
            title="КНИ (THD)",
            value=0.032,
            unit="%",
            formatted_value="0.032 %",
            category=MetricCategory.DISTORTION,
        )
    )
    snapshot.add_metric(
        MetricItem(
            key="snr",
            title="ОСШ (SNR)",
            value=72.4,
            unit="дБ",
            formatted_value="72.4 дБ",
            category=MetricCategory.NOISE,
        )
    )

    # 5. Курсоры
    snapshot.add_cursor(
        CursorItem(
            cursor_id="x1",
            cursor_type=CursorType.X,
            value=0.0005,
            label="X1: 500 мкс",
            color="#00FFFF",
        )
    )
    snapshot.add_cursor(
        CursorItem(
            cursor_id="x2",
            cursor_type=CursorType.X,
            value=0.0015,
            label="X2: 1.50 мс",
            color="#00FFFF",
        )
    )

    return snapshot


class ExportStudioWindow:
    """
    Контроллер главного окна визуального редактора Export Studio на базе pywebview.
    Инкапсулирует состояние снимка, шаблона, движка рендеринга и моста StudioBridgeApi.
    """

    WINDOW_TITLE = "Export Studio — Мастер экспорта отчетов и изображений"

    def __init__(
        self,
        snapshot: Optional[ExportDataSnapshot] = None,
        template: Optional[LayoutTemplate] = None,
        parent: Optional[Any] = None,
        project_path: Optional[str] = None,
    ):
        # Параметр parent сохранён для обратной совместимости внешних вызовов.
        self._parent = parent
        if not logger.parent or not any(logger.parent.handlers for _ in (0,)):
            setup_logging(install_excepthook=False)
        loaded_editor_state: Dict[str, Any] = {}
        loaded_bundle = None
        if project_path and os.path.exists(project_path):
            from export_studio.project import ProjectBundle
            logger.info("Загрузка проекта при запуске: %s", project_path)
            loaded_bundle = ProjectBundle.load_from_file(project_path)
            self.snapshot = loaded_bundle.snapshot
            self.template = loaded_bundle.template
            loaded_editor_state = loaded_bundle.editor_state
        else:
            self.snapshot = snapshot or create_demo_snapshot()
            self.template = copy.deepcopy(template or create_standard_scope_preset())
            logger.info("Инициализация окна Export Studio (custom_snapshot=%s)", snapshot is not None)

        self.renderer = StudioRenderer()
        self.bridge_api = StudioBridgeApi(
            snapshot=self.snapshot,
            template=self.template,
            renderer=self.renderer,
            project_path=project_path if (project_path and os.path.exists(project_path)) else None,
        )
        if loaded_bundle is not None:
            self.bridge_api.snapshots = loaded_bundle.snapshots
            self.bridge_api.snapshot_names = loaded_bundle.snapshot_names
            self.bridge_api.active_snapshot_id = loaded_bundle.active_snapshot_id
        self.bridge_api.current_editor_state = loaded_editor_state
        self.webview_window: Optional[Any] = None

    @staticmethod
    def get_web_entry_path() -> str:
        """Возвращает абсолютный путь к точке входа локального веб-интерфейса (вкл. PyInstaller)."""
        candidates = []
        if getattr(sys, "frozen", False):
            meipass = getattr(sys, "_MEIPASS", None)
            if meipass:
                candidates.append(os.path.join(meipass, "export_studio", "web", "index.html"))
            exe_dir = os.path.dirname(os.path.abspath(sys.executable))
            candidates.append(os.path.join(exe_dir, "_internal", "export_studio", "web", "index.html"))
            candidates.append(os.path.join(exe_dir, "export_studio", "web", "index.html"))

        web_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "web"))
        candidates.append(os.path.join(web_dir, "index.html"))

        for path in candidates:
            if os.path.exists(path):
                return path
        return candidates[0]

    def run(self, debug: bool = False) -> None:
        """
        Запускает нативное окно приложения через pywebview с интерфейсом Fabric.js + KaTeX.
        """
        setup_logging(debug=debug, install_excepthook=True, console=debug)
        try:
            import webview
        except ImportError as exc:
            logger.exception("Не найден пакет pywebview")
            raise RuntimeError(
                "Для запуска графического интерфейса Export Studio требуется пакет pywebview (>=5.0.0)."
            ) from exc

        index_path = self.get_web_entry_path()
        if not os.path.exists(index_path):
            logger.error("Не найден файл веб-интерфейса студии: %s", index_path)
            raise FileNotFoundError(f"Не найден файл веб-интерфейса студии: {index_path}")

        self.bridge_api.snapshot = self.snapshot
        self.bridge_api.template = self.template

        win_width = 1400
        win_height = 880
        win_x = None
        win_y = None
        saved_res = self.bridge_api.get_ui_layout()
        saved_win = (saved_res.get("layout") or {}).get("window") if isinstance(saved_res, dict) else None
        if isinstance(saved_win, dict):
            raw_w = int(saved_win.get("width") or 1400)
            raw_h = int(saved_win.get("height") or 880)
            if raw_w >= 320 and raw_h >= 240:
                win_width = max(1050, raw_w)
                win_height = max(680, raw_h)
            if isinstance(saved_win.get("x"), (int, float)) and isinstance(saved_win.get("y"), (int, float)):
                cand_x = int(saved_win["x"])
                cand_y = int(saved_win["y"])
                # Защита от координат свёрнутого окна в Windows (например, -25600 / -32000)
                if -2000 <= cand_x <= 10000 and -2000 <= cand_y <= 10000:
                    win_x = cand_x
                    win_y = cand_y

        create_kwargs: dict[str, Any] = {
            "title": self.WINDOW_TITLE,
            "url": index_path,
            "js_api": self.bridge_api,
            "width": win_width,
            "height": win_height,
            "min_size": (1050, 680),
        }
        if win_x is not None and win_y is not None:
            create_kwargs["x"] = win_x
            create_kwargs["y"] = win_y

        window = webview.create_window(**create_kwargs)
        logger.info("Открытие окна pywebview: %sx%s (debug=%s)", win_width, win_height, debug)

        def _on_closing() -> None:
            try:
                w = int(window.width)
                h = int(window.height)
                x = int(window.x)
                y = int(window.y)
                if w >= 320 and h >= 240 and -2000 <= x <= 10000 and -2000 <= y <= 10000:
                    self.bridge_api.save_ui_layout({
                        "window": {
                            "width": w,
                            "height": h,
                            "x": x,
                            "y": y,
                        }
                    })
                logger.info("Закрытие окна Export Studio (%sx%s)", w, h)
            except Exception:
                logger.warning("Не удалось сохранить геометрию окна при закрытии", exc_info=True)

        if hasattr(window, "events") and hasattr(window.events, "closing"):
            window.events.closing += _on_closing

        self.bridge_api.set_window(window)
        self.webview_window = window
        webview.start(debug=debug)


def open_export_studio(
    snapshot: Optional[ExportDataSnapshot] = None,
    template: Optional[LayoutTemplate] = None,
    parent: Optional[Any] = None,
    run_window: bool = True,
    debug: bool = False,
    project_path: Optional[str] = None,
) -> ExportStudioWindow:
    """
    Точка входа для вызова студии из любого внешнего приложения или CLI.
    Запускает нативное окно через pywebview + Fabric.js.
    Параметр parent сохранён для обратной совместимости.
    """
    win = ExportStudioWindow(
        snapshot=snapshot,
        template=template,
        parent=parent,
        project_path=project_path,
    )
    if run_window:
        win.run(debug=debug)
    return win
