"""
Архитектурный мост (StudioBridgeApi) между Python и JavaScript для Export Studio.

Обеспечивает двустороннее взаимодействие между движком рендеринга на Python
и интерактивным визуальным редактором на pywebview + Fabric.js.
"""

from __future__ import annotations
import base64
import copy
import json
import os
import sys
from typing import Any, Dict, List, Optional, Union

from export_studio.project import (
    PROJECT_EXTENSION,
    ProjectBundle,
    ProjectMetadata,
    RecentProjectsStore,
)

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
from export_studio.engine.decimation import (
    array_to_json_list,
    compute_trace_stats,
    decimate_trace_m4,
    interpolate_trace_y,
)
from export_studio.engine.renderer import StudioRenderer
from export_studio.engine.presets import (
    BUILTIN_PRESETS,
    get_preset,
    create_standard_scope_preset,
    create_scope_and_spectrum_preset,
    create_gost_print_preset,
)
from export_studio.engine.themes import get_theme_palette, THEMES, ThemePalette
from export_studio.engine.signal_scale import (
    calculate_auto_y_limits as _calc_auto_y_limits,
    parse_si_value as _parse_si_value,
)
from export_studio.logging_setup import (
    get_log_dir,
    get_log_file_path,
    get_logger,
    get_ring_buffer,
)
from export_studio.diagnostics import (
    build_markdown_report,
    collect_system_info,
    default_diagnostics_filename,
    export_diagnostics_bundle,
    load_diagnostics_config,
    open_github_issue_in_browser,
    open_logs_directory,
    send_report_to_endpoint,
)

logger = get_logger("gui.bridge")


class StudioBridgeApi:
    """
    Класс моста Python ↔ JavaScript, передаваемый в webview.create_window(..., js_api=api).
    Предоставляет методы для получения снимка данных, чтения и сохранения шаблонов,
    экспорта в файлы и буфер обмена Windows.
    """

    BASE_WINDOW_TITLE = "Export Studio — Мастер экспорта отчетов и изображений"
    BRIDGE_DECIMATE_THRESHOLD = 8000
    BRIDGE_OVERVIEW_BUCKETS = 2000

    def __init__(
        self,
        snapshot: Optional[ExportDataSnapshot] = None,
        template: Optional[LayoutTemplate] = None,
        renderer: Optional[StudioRenderer] = None,
        window: Optional[Any] = None,
        ui_layout_path: Optional[str] = None,
        recent_projects_path: Optional[str] = None,
        project_path: Optional[str] = None,
    ):
        self.snapshot = snapshot
        self.snapshots: Dict[str, ExportDataSnapshot] = {}
        self.snapshot_names: Dict[str, str] = {}
        self.active_snapshot_id: str = "snap_1"
        if snapshot is not None:
            self.snapshots["snap_1"] = snapshot
            self.snapshot_names["snap_1"] = snapshot.session.title or "Основной снимок"

        self.template = copy.deepcopy(template or create_standard_scope_preset())
        self.renderer = renderer or StudioRenderer()
        self._webview_window = window
        self.ui_layout_path = ui_layout_path or os.path.join(
            os.path.expanduser("~"), ".export_studio", "ui_layout.json"
        )
        self.recent_projects = RecentProjectsStore(store_path=recent_projects_path)
        self.current_project_path: Optional[str] = os.path.abspath(project_path) if project_path else None
        self.current_editor_state: Dict[str, Any] = {}
        self._trace_overview_cache: Dict[tuple, Dict[str, Any]] = {}

    def set_window(self, window: Any) -> None:
        """Сохранение ссылки на окно pywebview для диалогов."""
        self._webview_window = window

    # ── 1. ДАННЫЕ СНИМКА И ШАБЛОНА ──────────────────────────────────────────

    def _serialize_trace_for_js(self, trace: TraceData) -> Dict[str, Any]:
        """Сериализует кривую для Fabric.js с M4-обзором для больших массивов."""
        import numpy as np

        stats = compute_trace_stats(trace.x_data, trace.y_data)
        data: Dict[str, Any] = {
            "trace_id": trace.trace_id,
            "name": trace.name,
            "trace_type": trace.trace_type.value,
            "x_unit": trace.x_unit,
            "y_unit": trace.y_unit,
            "x_label": trace.x_label,
            "y_label": trace.y_label,
            "color": trace.color,
            "line_width": trace.line_width,
            "line_style": trace.line_style,
            "scale_x": trace.scale_x,
            "scale_y": trace.scale_y,
            "offset_x": trace.offset_x,
            "offset_y": trace.offset_y,
            "metadata": trace.metadata,
            "points_count": stats.points_count,
            "stats": stats.to_dict(),
        }

        if stats.points_count <= self.BRIDGE_DECIMATE_THRESHOLD:
            data["x_data"] = array_to_json_list(trace.x_data)
            data["y_data"] = array_to_json_list(trace.y_data)
            data["rendered_points_count"] = stats.points_count
            data["is_decimated"] = False
            return data

        x_arr = np.asarray(trace.x_data)
        y_arr = np.asarray(trace.y_data)
        try:
            x_ptr = int(x_arr.__array_interface__["data"][0])
            y_ptr = int(y_arr.__array_interface__["data"][0])
            cache_key = (
                trace.trace_id,
                x_ptr,
                y_ptr,
                stats.points_count,
                str(x_arr.dtype),
                str(y_arr.dtype),
                stats.xmin,
                stats.xmax,
                stats.ymin,
                stats.ymax,
                self.BRIDGE_OVERVIEW_BUCKETS,
            )
        except Exception:
            cache_key = None

        cached = self._trace_overview_cache.get(cache_key) if cache_key is not None else None
        if cached is None:
            dec = decimate_trace_m4(
                x_arr,
                y_arr,
                target_buckets=self.BRIDGE_OVERVIEW_BUCKETS,
            )
            cached = {
                "x_data": array_to_json_list(dec.x),
                "y_data": array_to_json_list(dec.y),
                "rendered_points_count": int(len(dec.x)),
                "is_decimated": bool(dec.is_decimated),
            }
            if cache_key is not None:
                if len(self._trace_overview_cache) >= 64:
                    oldest_key = next(iter(self._trace_overview_cache))
                    self._trace_overview_cache.pop(oldest_key, None)
                self._trace_overview_cache[cache_key] = cached

        data["x_data"] = cached["x_data"]
        data["y_data"] = cached["y_data"]
        data["rendered_points_count"] = cached["rendered_points_count"]
        data["is_decimated"] = cached["is_decimated"]
        return data

    def _serialize_snapshot(self, snap: ExportDataSnapshot) -> Dict[str, Any]:
        return {
            "version": "1.0",
            "device": snap.device.to_dict(),
            "session": snap.session.to_dict(),
            "traces": {k: self._serialize_trace_for_js(t) for k, t in snap.traces.items()},
            "cursors": {k: c.to_dict() for k, c in snap.cursors.items()},
            "metrics": {k: m.to_dict() for k, m in snap.metrics.items()},
            "images": snap.images,
            "variables": snap.get_variables_dict(),
        }

    def _resolve_trace_ref(self, snapshot_id: Optional[str], trace_id: str) -> Optional[TraceData]:
        """Разрешает ссылку на кривую (обычную 'ch1' или кросс-снимочную 'snap_2:ch1')."""
        ref = str(trace_id or "")
        if not ref:
            return None
        if ":" in ref:
            sid, tid = ref.split(":", 1)
            snap = self.snapshots.get(sid)
            return snap.traces.get(tid) if snap else None
        if snapshot_id and snapshot_id in self.snapshots:
            return self.snapshots[snapshot_id].traces.get(ref)
        if self.snapshot is not None:
            return self.snapshot.traces.get(ref)
        return None

    def get_trace_lod(
        self,
        snapshot_id: Optional[str] = None,
        trace_id: str = "",
        xmin: Optional[float] = None,
        xmax: Optional[float] = None,
        width_px: float = 1600,
        log_x: bool = False,
        log_y: bool = False,
    ) -> Dict[str, Any]:
        """
        Возвращает M4-децимированный (или полный для узкого окна) фрагмент кривой
        для заданного видимого диапазона X и ширины графика в пикселях.
        """
        import math

        trace = self._resolve_trace_ref(snapshot_id, trace_id)
        if trace is None:
            return {"success": False, "error": f"Кривая '{trace_id}' не найдена"}

        def _opt_float(val: Any) -> Optional[float]:
            if val is None or val == "":
                return None
            try:
                fv = float(val)
                return fv if math.isfinite(fv) else None
            except (TypeError, ValueError):
                return None

        try:
            w_val = float(width_px) if width_px is not None else 1600.0
            if not math.isfinite(w_val) or w_val <= 0:
                w_val = 1600.0
        except (TypeError, ValueError):
            w_val = 1600.0

        target_buckets = max(256, min(4096, int(round(w_val * 1.5))))
        try:
            dec = decimate_trace_m4(
                trace.x_data,
                trace.y_data,
                target_buckets=target_buckets,
                x_min=_opt_float(xmin),
                x_max=_opt_float(xmax),
                log_x=bool(log_x),
                log_y=bool(log_y),
            )
            logger.debug(
                "LOD запрос: snapshot=%s, trace=%s, window=%s/%s, rendered=%s, decimated=%s",
                snapshot_id,
                trace_id,
                dec.window_points,
                dec.total_points,
                len(dec.x),
                dec.is_decimated,
            )
            return {
                "success": True,
                "x_data": array_to_json_list(dec.x),
                "y_data": array_to_json_list(dec.y),
                "points_count": dec.total_points,
                "window_points_count": dec.window_points,
                "rendered_points_count": int(len(dec.x)),
                "is_decimated": bool(dec.is_decimated),
            }
        except Exception as e:
            logger.exception("Ошибка расчёта LOD для кривой '%s'", trace_id)
            return {"success": False, "error": str(e)}

    def get_trace_y_at_x(
        self,
        snapshot_id: Optional[str] = None,
        trace_id: str = "",
        x_value: float = 0.0,
    ) -> Dict[str, Any]:
        """Возвращает точное интерполированное значение Y(x) по исходному массиву кривой."""
        trace = self._resolve_trace_ref(snapshot_id, trace_id)
        if trace is None:
            return {"success": False, "error": f"Кривая '{trace_id}' не найдена"}
        try:
            y_val = interpolate_trace_y(trace.x_data, trace.y_data, float(x_value))
            return {"success": True, "y": y_val}
        except Exception as e:
            logger.exception("Ошибка интерполяции Y(x) для кривой '%s'", trace_id)
            return {"success": False, "error": str(e)}

    def get_snapshot_data(self) -> Dict[str, Any]:
        """
        Передает данные активного снимка ExportDataSnapshot в JS в несжатом виде для Fabric.js.
        Включает массивы отсчетов кривых, курсоры, метрики и словарь плейсхолдеров.
        """
        if self.snapshot is None:
            return {"error": "Снимок данных не загружен", "traces": {}, "variables": {}}
        return self._serialize_snapshot(self.snapshot)

    def get_snapshots_state(self) -> Dict[str, Any]:
        """Возвращает полный реестр снимков проекта и ID активного снимка."""
        return {
            "active_snapshot_id": self.active_snapshot_id,
            "snapshots": {
                sid: {
                    "snapshot_id": sid,
                    "name": self.snapshot_names.get(sid) or snap.session.title or sid,
                    "data": self._serialize_snapshot(snap),
                }
                for sid, snap in self.snapshots.items()
            },
        }

    def add_snapshot(
        self,
        snapshot: ExportDataSnapshot,
        name: Optional[str] = None,
        make_active: bool = False,
    ) -> str:
        """Добавляет новый снимок в реестр проекта и возвращает его snapshot_id."""
        idx = 1
        while f"snap_{idx}" in self.snapshots:
            idx += 1
        sid = f"snap_{idx}"
        self.snapshots[sid] = snapshot
        self.snapshot_names[sid] = name or snapshot.session.title or f"Снимок {idx}"
        if make_active or self.snapshot is None:
            self.active_snapshot_id = sid
            self.snapshot = snapshot
        return sid

    def add_snapshot_from_file(self, file_path: Optional[str] = None) -> Dict[str, Any]:
        """Импортирует один или несколько снимков из файла (.esproj, .json, .csv, .tsv, .txt)."""
        if not file_path and self._webview_window:
            import webview
            res = self._webview_window.create_file_dialog(
                webview.OPEN_DIALOG,
                file_types=(
                    "Снимки и проекты (*.esproj;*.json;*.csv;*.tsv;*.txt)",
                    "Проекты Export Studio (*.esproj)",
                    "JSON снимки (*.json)",
                    "Таблицы данных (*.csv;*.tsv;*.txt)",
                    "Все файлы (*.*)",
                ),
            )
            if res:
                file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path:
            return {"success": False, "canceled": True}

        try:
            from export_studio.snapshot_io import load_snapshots_from_file

            loaded_items = load_snapshots_from_file(file_path)
            added_ids: List[str] = []
            for name, snap in loaded_items:
                sid = self.add_snapshot(snap, name=name, make_active=False)
                added_ids.append(sid)
            logger.info("Импорт снимков из файла '%s': добавлено %s", file_path, added_ids)
            return {
                "success": True,
                "added_ids": added_ids,
                "snapshots_state": self.get_snapshots_state(),
            }
        except Exception as e:
            logger.exception("Ошибка импорта снимка из файла: %s", file_path)
            return {"success": False, "error": str(e)}

    def set_active_snapshot(self, snapshot_id: str) -> Dict[str, Any]:
        """Назначает основной снимок проекта по умолчанию."""
        if snapshot_id not in self.snapshots:
            return {"success": False, "error": f"Снимок '{snapshot_id}' не найден"}
        self.active_snapshot_id = snapshot_id
        self.snapshot = self.snapshots[snapshot_id]
        logger.info("Активный снимок изменён на '%s'", snapshot_id)
        return {"success": True, "snapshots_state": self.get_snapshots_state()}

    def rename_snapshot(self, snapshot_id: str, new_name: str) -> Dict[str, Any]:
        """Переименовывает снимок в проекте."""
        if snapshot_id not in self.snapshots:
            return {"success": False, "error": f"Снимок '{snapshot_id}' не найден"}
        clean = str(new_name or "").strip()
        if not clean:
            return {"success": False, "error": "Имя снимка не может быть пустым"}
        self.snapshot_names[snapshot_id] = clean
        logger.info("Снимок '%s' переименован в '%s'", snapshot_id, clean)
        return {"success": True, "snapshots_state": self.get_snapshots_state()}

    def delete_snapshot(self, snapshot_id: str) -> Dict[str, Any]:
        """Удаляет снимок из проекта (нельзя удалить последний оставшийся снимок)."""
        if snapshot_id not in self.snapshots:
            return {"success": False, "error": f"Снимок '{snapshot_id}' не найден"}
        if len(self.snapshots) <= 1:
            return {"success": False, "error": "Нельзя удалить последний снимок в проекте"}

        del self.snapshots[snapshot_id]
        self.snapshot_names.pop(snapshot_id, None)
        self._trace_overview_cache.clear()
        if self.active_snapshot_id == snapshot_id:
            self.active_snapshot_id = next(iter(self.snapshots))
            self.snapshot = self.snapshots[self.active_snapshot_id]

        logger.info("Снимок '%s' удалён из проекта", snapshot_id)
        return {"success": True, "snapshots_state": self.get_snapshots_state()}

    def get_template(self) -> Dict[str, Any]:
        """Возвращает текущую схему LayoutTemplate в виде словаря."""
        if self.template is None:
            self.template = create_standard_scope_preset()
        return self.template.to_dict()

    def save_template(self, template_json_or_dict: Union[str, Dict[str, Any]]) -> Dict[str, Any]:
        """
        Принимает обновленную конфигурацию шаблона из JavaScript редактора.
        """
        try:
            if isinstance(template_json_or_dict, str):
                d = json.loads(template_json_or_dict)
            else:
                d = template_json_or_dict

            self.template = LayoutTemplate.from_dict(d)
            logger.debug("Шаблон обновлён: %s (виджетов=%s)", self.template.template_id, len(self.template.widgets))
            return {"success": True, "template_id": self.template.template_id}
        except Exception as e:
            logger.exception("Ошибка валидации/сохранения шаблона")
            return {"success": False, "error": str(e)}

    # ── 2. ПРЕСЕТЫ И ТЕМЫ ───────────────────────────────────────────────────

    def get_presets(self) -> List[Dict[str, Any]]:
        """Возвращает список всех встроенных пресетов шаблонов."""
        presets = []
        for pid, tmpl in BUILTIN_PRESETS.items():
            tmpl_obj = tmpl() if callable(tmpl) else tmpl
            presets.append({
                "preset_id": pid,
                "name": tmpl_obj.name,
                "description": tmpl_obj.description,
                "template": tmpl_obj.to_dict(),
            })
        return presets

    def get_theme_palettes(self) -> Dict[str, Any]:
        """Возвращает цветовую информацию по всем доступным темам."""
        palettes = {}
        for theme_key, pal in THEMES.items():
            key_str = theme_key.value if hasattr(theme_key, "value") else str(theme_key)
            palettes[key_str] = {
                "name": pal.name,
                "bg_canvas": pal.bg_canvas,
                "bg_card": pal.bg_widget,
                "border_card": pal.border_widget,
                "text_primary": pal.text_primary,
                "text_secondary": pal.text_secondary,
                "grid_major": pal.grid_color,
                "grid_minor": pal.grid_color,
                "axis_line": pal.plot_spine,
                "plot_bg": pal.plot_bg,
                "trace_colors": list(pal.trace_colors.values()) if isinstance(pal.trace_colors, dict) else list(pal.trace_colors),
            }
        return palettes

    # ── 3. ДИАЛОГИ СОХРАНЕНИЯ И ЗАГРУЗКИ ШАБЛОНОВ ────────────────────────────

    def save_template_file(
        self,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        file_path: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Сохраняет шаблон в JSON файл (через диалог или по указанному пути).
        """
        if template_data is not None:
            res = self.save_template(template_data)
            if not res.get("success"):
                return res

        if not file_path:
            if self._webview_window:
                import webview
                file_types = ("Файлы шаблонов (*.json)", "Все файлы (*.*)")
                res = self._webview_window.create_file_dialog(
                    webview.SAVE_DIALOG,
                    save_filename="template.json",
                    file_types=file_types
                )
                if res:
                    file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path:
            return {"success": False, "canceled": True}

        try:
            with open(file_path, "w", encoding="utf-8") as f:
                f.write(self.template.to_json(indent=2))
            logger.info("Шаблон сохранён в файл: %s", file_path)
            return {"success": True, "path": file_path}
        except Exception as e:
            logger.exception("Ошибка сохранения шаблона в файл: %s", file_path)
            return {"success": False, "error": str(e)}

    def load_template_file(self, file_path: Optional[str] = None) -> Dict[str, Any]:
        """
        Загружает шаблон из JSON файла (через диалог или по пути).
        """
        if not file_path:
            if self._webview_window:
                import webview
                file_types = ("Файлы шаблонов (*.json)", "Все файлы (*.*)")
                res = self._webview_window.create_file_dialog(
                    webview.OPEN_DIALOG,
                    file_types=file_types
                )
                if res:
                    file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path or not os.path.exists(file_path):
            return {"success": False, "canceled": True}

        try:
            with open(file_path, "r", encoding="utf-8") as f:
                self.template = LayoutTemplate.from_json(f.read())
            logger.info("Шаблон загружен из файла: %s", file_path)
            return {"success": True, "template": self.template.to_dict(), "path": file_path}
        except Exception as e:
            logger.exception("Ошибка загрузки шаблона из файла: %s", file_path)
            return {"success": False, "error": str(e)}

    # ── 3B. УПРАВЛЕНИЕ ПРОЕКТАМИ (.esproj) ───────────────────────────────────

    def get_project_info(self) -> Dict[str, Any]:
        """Возвращает сведения о текущем открытом проекте."""
        name = (
            os.path.splitext(os.path.basename(self.current_project_path))[0]
            if self.current_project_path
            else "Без имени"
        )
        return {
            "path": self.current_project_path,
            "name": name,
            "editor_state": self.current_editor_state,
        }

    def set_project_dirty(self, is_dirty: bool = False, project_name: Optional[str] = None) -> Dict[str, Any]:
        """Обновляет заголовок окна pywebview с индикатором несохранённых изменений (*)."""
        name = project_name or (
            os.path.splitext(os.path.basename(self.current_project_path))[0]
            if self.current_project_path
            else "Без имени"
        )
        suffix = " *" if is_dirty else ""
        title = f"{self.BASE_WINDOW_TITLE} — {name}{suffix}"
        if self._webview_window and hasattr(self._webview_window, "set_title"):
            try:
                self._webview_window.set_title(title)
            except Exception:
                pass
        return {"success": True, "title": title}

    def new_project(self, preset_id: Optional[str] = None) -> Dict[str, Any]:
        """Сбрасывает текущий проект к новому макету (выбранный пресет или стандартный)."""
        self.current_project_path = None
        self.current_editor_state = {}
        self._trace_overview_cache.clear()
        if preset_id and preset_id in BUILTIN_PRESETS:
            self.template = copy.deepcopy(get_preset(preset_id))
        else:
            self.template = copy.deepcopy(create_standard_scope_preset())
        self.set_project_dirty(False, "Без имени")
        logger.info("Создан новый проект (preset=%s)", preset_id or "default")
        return {
            "success": True,
            "path": None,
            "name": "Без имени",
            "template": self.template.to_dict(),
            "snapshot": self.get_snapshot_data(),
            "snapshots_state": self.get_snapshots_state(),
        }

    def _decode_thumbnail_bytes(self, thumbnail_data_url: Optional[str]) -> Optional[bytes]:
        if not thumbnail_data_url or "," not in thumbnail_data_url:
            return None
        try:
            _, b64_payload = thumbnail_data_url.split(",", 1)
            return base64.b64decode(b64_payload)
        except Exception:
            return None

    def _write_project_bundle(
        self,
        target_path: str,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        editor_state: Optional[Dict[str, Any]] = None,
        thumbnail_data_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        if template_data is not None:
            res = self.save_template(template_data)
            if not res.get("success"):
                return res
        if self.snapshot is None:
            return {"success": False, "error": "Нет измерительного снимка для сохранения проекта"}

        if not target_path.lower().endswith(PROJECT_EXTENSION):
            target_path = f"{target_path}{PROJECT_EXTENSION}"

        thumb_bytes = self._decode_thumbnail_bytes(thumbnail_data_url)
        self.current_editor_state = dict(editor_state) if isinstance(editor_state, dict) else {}
        bundle = ProjectBundle(
            snapshot=self.snapshot,
            template=self.template,
            metadata=ProjectMetadata(
                name=os.path.splitext(os.path.basename(target_path))[0]
            ),
            editor_state=self.current_editor_state,
            thumbnail_bytes=thumb_bytes,
            snapshots=self.snapshots,
            snapshot_names=self.snapshot_names,
            active_snapshot_id=self.active_snapshot_id,
        )
        saved_path = bundle.save_to_file(target_path)
        self.current_project_path = saved_path
        self.recent_projects.add(saved_path, bundle.metadata.name)
        self.set_project_dirty(False, bundle.metadata.name)
        return {
            "success": True,
            "path": saved_path,
            "name": bundle.metadata.name,
            "recent": self.recent_projects.list_recent(),
        }

    def save_project(
        self,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        editor_state: Optional[Dict[str, Any]] = None,
        thumbnail_data_url: Optional[str] = None,
        file_path: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Сохраняет проект в текущий файл или открывает диалог «Сохранить как»."""
        target = file_path or self.current_project_path
        if not target:
            return self.save_project_as(
                template_data=template_data,
                editor_state=editor_state,
                thumbnail_data_url=thumbnail_data_url,
            )
        try:
            return self._write_project_bundle(target, template_data, editor_state, thumbnail_data_url)
        except Exception as e:
            logger.exception("Ошибка сохранения проекта: %s", target)
            return {"success": False, "error": str(e)}

    def save_project_as(
        self,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        editor_state: Optional[Dict[str, Any]] = None,
        thumbnail_data_url: Optional[str] = None,
        file_path: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Сохраняет проект в новый файл .esproj через диалог выбора файла."""
        if not file_path and self._webview_window:
            import webview
            default_name = (
                os.path.basename(self.current_project_path)
                if self.current_project_path
                else "export_project.esproj"
            )
            res = self._webview_window.create_file_dialog(
                webview.SAVE_DIALOG,
                save_filename=default_name,
                file_types=("Проект Export Studio (*.esproj)", "Все файлы (*.*)"),
            )
            if res:
                file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path:
            return {"success": False, "canceled": True}

        try:
            return self._write_project_bundle(file_path, template_data, editor_state, thumbnail_data_url)
        except Exception as e:
            logger.exception("Ошибка сохранения проекта как: %s", file_path)
            return {"success": False, "error": str(e)}

    def open_project(self, file_path: Optional[str] = None) -> Dict[str, Any]:
        """Открывает проект .esproj (по пути или через диалог) и загружает снимок и макет."""
        if not file_path and self._webview_window:
            import webview
            res = self._webview_window.create_file_dialog(
                webview.OPEN_DIALOG,
                file_types=("Проект Export Studio (*.esproj)", "Все файлы (*.*)"),
            )
            if res:
                file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path:
            return {"success": False, "canceled": True}

        try:
            bundle = ProjectBundle.load_from_file(file_path)
            self.snapshots = bundle.snapshots
            self.snapshot_names = bundle.snapshot_names
            self.active_snapshot_id = bundle.active_snapshot_id
            self.snapshot = bundle.snapshot
            self.template = bundle.template
            self._trace_overview_cache.clear()
            self.current_project_path = os.path.abspath(file_path)
            self.current_editor_state = bundle.editor_state
            self.recent_projects.add(self.current_project_path, bundle.metadata.name)
            self.set_project_dirty(False, bundle.metadata.name)
            return {
                "success": True,
                "path": self.current_project_path,
                "name": bundle.metadata.name,
                "template": self.template.to_dict(),
                "snapshot": self.get_snapshot_data(),
                "snapshots_state": self.get_snapshots_state(),
                "editor_state": bundle.editor_state,
                "recent": self.recent_projects.list_recent(),
            }
        except Exception as e:
            logger.exception("Ошибка открытия проекта: %s", file_path)
            return {"success": False, "error": str(e)}

    def get_recent_projects(self) -> Dict[str, Any]:
        """Возвращает список недавних проектов."""
        return {"success": True, "recent": self.recent_projects.list_recent()}

    def clear_recent_projects(self) -> Dict[str, Any]:
        """Очищает список недавних проектов."""
        self.recent_projects.clear()
        return {"success": True, "recent": []}

    # ── 4. ЭКСПОРТ И БУФЕР ОБМЕНА ───────────────────────────────────────────

    def export_file(
        self,
        format: str = "png",
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        output_path: Optional[str] = None,
        image_data_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Рендерит снимок по шаблону (или использует WYSIWYG-снимок холста image_data_url)
        и сохраняет в файл (PNG, JPEG, PDF).
        """
        if template_data is not None:
            res = self.save_template(template_data)
            if not res.get("success"):
                return res

        if self.snapshot is None and not image_data_url:
            return {"success": False, "error": "Нет снимка данных для экспорта"}

        fmt = format.lower()
        if not output_path:
            if self._webview_window:
                import webview
                ext_map = {
                    "png": ("Изображение PNG (*.png)", "*.png"),
                    "jpg": ("Изображение JPEG (*.jpg;*.jpeg)", "*.jpg;*.jpeg"),
                    "jpeg": ("Изображение JPEG (*.jpg;*.jpeg)", "*.jpg;*.jpeg"),
                    "pdf": ("Документ PDF (*.pdf)", "*.pdf"),
                }
                desc, pattern = ext_map.get(fmt, ("Файл (*.*)", "*.*"))
                res = self._webview_window.create_file_dialog(
                    webview.SAVE_DIALOG,
                    save_filename=f"export_report.{fmt}",
                    file_types=(desc, "Все файлы (*.*)")
                )
                if res:
                    output_path = res[0] if isinstance(res, (list, tuple)) else res

        if not output_path:
            return {"success": False, "canceled": True}

        try:
            if image_data_url:
                dpi = self.template.canvas.dpi if self.template else 150
                saved_path = self.renderer.export_image_data_url(
                    image_data_url, output_path, format=fmt, dpi=dpi
                )
            else:
                saved_path = self.renderer.export_to_file(
                    self.snapshot, self.template, output_path, format=fmt, snapshots=self.snapshots
                )
            logger.info("Экспорт выполнен (%s, wysiwyg=%s): %s", fmt, bool(image_data_url), saved_path)
            return {"success": True, "path": saved_path}
        except Exception as e:
            logger.exception("Ошибка экспорта файла (%s): %s", fmt, output_path)
            return {"success": False, "error": str(e)}

    def copy_to_clipboard(
        self,
        template_data: Optional[Union[str, Dict[str, Any]]] = None,
        image_data_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Копирует WYSIWYG-снимок холста (или отрендеренный шаблон) в буфер обмена Windows.
        """
        if template_data is not None:
            res = self.save_template(template_data)
            if not res.get("success"):
                return res

        if self.snapshot is None and not image_data_url:
            return {"success": False, "error": "Нет снимка данных для экспорта"}

        try:
            if image_data_url:
                ok = self.renderer.copy_image_data_url_to_clipboard(image_data_url)
            else:
                ok = self.renderer.copy_to_clipboard(
                    self.snapshot, self.template, snapshots=self.snapshots
                )
            logger.info("Копирование в буфер обмена (wysiwyg=%s): ok=%s", bool(image_data_url), ok)
            return {"success": ok, "message": "Скопировано в буфер обмена" if ok else "Ошибка буфера"}
        except Exception as e:
            logger.exception("Ошибка копирования в буфер обмена")
            return {"success": False, "error": str(e)}

    # ── 5. ПРЕОБРАЗОВАНИЕ СИГНАЛОВ И ШКАЛ ───────────────────────────────────

    def parse_si_value(self, value: Union[str, float, int, None]) -> Dict[str, Any]:
        """Разбирает инженерную величину с СИ-приставкой через единый Python-парсер."""
        parsed = _parse_si_value(value)
        return {"success": parsed is not None, "value": parsed}

    def calculate_auto_y_limits(
        self,
        min_val: float,
        max_val: float,
        margin_percent: float = 0.10,
        target_divs: int = 6,
    ) -> Dict[str, Any]:
        """Возвращает округлённые пределы оси Y и шаг сетки через signal_scale."""
        try:
            ymin, ymax, step = _calc_auto_y_limits(float(min_val), float(max_val), float(margin_percent), int(target_divs))
            return {"ymin": ymin, "ymax": ymax, "step": step}
        except (TypeError, ValueError) as exc:
            return {"success": False, "error": str(exc)}

    # ── 6. КОНФИГУРАЦИЯ IDE-ИНТЕРФЕЙСА ──────────────────────────────────────

    def get_ui_layout(self) -> Dict[str, Any]:
        """Возвращает сохранённую раскладку панелей и тулбара пользователя."""
        try:
            if not os.path.exists(self.ui_layout_path):
                return {"success": True, "layout": None}
            with open(self.ui_layout_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            return {"success": True, "layout": data if isinstance(data, dict) else None}
        except Exception as e:
            logger.exception("Ошибка чтения раскладки UI: %s", self.ui_layout_path)
            return {"success": False, "error": str(e), "layout": None}

    def save_ui_layout(self, layout_data: Union[str, Dict[str, Any]]) -> Dict[str, Any]:
        """Сохраняет раскладку панелей, тулбара, состояние интерфейса и окна в JSON-файл."""
        try:
            data = json.loads(layout_data) if isinstance(layout_data, str) else layout_data
            if not isinstance(data, dict):
                return {"success": False, "error": "Раскладка должна быть JSON-объектом"}

            # Сохраняем существующие поля (например, window), если они не переданы из JS
            existing: Dict[str, Any] = {}
            if os.path.exists(self.ui_layout_path):
                try:
                    with open(self.ui_layout_path, "r", encoding="utf-8") as rf:
                        loaded = json.load(rf)
                        if isinstance(loaded, dict):
                            existing = loaded
                except Exception:
                    existing = {}

            merged = {**existing, **data}
            parent_dir = os.path.dirname(self.ui_layout_path)
            if parent_dir:
                os.makedirs(parent_dir, exist_ok=True)
            with open(self.ui_layout_path, "w", encoding="utf-8") as f:
                json.dump(merged, f, ensure_ascii=False, indent=2)
            return {"success": True, "path": self.ui_layout_path}
        except Exception as e:
            logger.exception("Ошибка сохранения раскладки UI: %s", self.ui_layout_path)
            return {"success": False, "error": str(e)}

    # ── 7. ЛОГИРОВАНИЕ, ЭКСПОРТ ЛОГОВ И ОТПРАВКА ОТЧЁТОВ ────────────────────

    def log_client_event(
        self,
        level: str = "INFO",
        source: str = "web",
        message: str = "",
        details: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Принимает событие/ошибку из JS-интерфейса и записывает в единый журнал."""
        import logging

        lvl_map = {
            "DEBUG": logging.DEBUG,
            "INFO": logging.INFO,
            "WARN": logging.WARNING,
            "WARNING": logging.WARNING,
            "ERROR": logging.ERROR,
            "CRITICAL": logging.CRITICAL,
        }
        lvl_no = lvl_map.get(str(level or "INFO").upper(), logging.INFO)
        clean_src = str(source or "web").replace(" ", "_")[:40]
        web_logger = get_logger(f"web.{clean_src}")
        extra = {"log_source": "web"}
        if details:
            extra["details"] = str(details)
        web_logger.log(lvl_no, "%s", str(message or ""), extra=extra)
        return {"success": True, "counts": get_ring_buffer().get_counts()}

    def get_recent_logs(
        self,
        min_level: str = "DEBUG",
        search: str = "",
        limit: int = 400,
    ) -> Dict[str, Any]:
        """Возвращает последние записи из кольцевого буфера и статистику ошибок."""
        ring = get_ring_buffer()
        return {
            "success": True,
            "entries": ring.get_entries(min_level=min_level, search=search, limit=limit),
            "counts": ring.get_counts(),
            "log_file": get_log_file_path() or os.path.join(get_log_dir(), "export_studio.log"),
            "log_dir": get_log_dir(),
        }

    def clear_log_buffer(self) -> Dict[str, Any]:
        """Очищает только буфер отображения в памяти (файлы на диске не удаляются)."""
        get_ring_buffer().clear()
        return {"success": True, "counts": get_ring_buffer().get_counts()}

    def get_diagnostics_info(self) -> Dict[str, Any]:
        """Возвращает системную сводку и доступные каналы отправки отчёта."""
        cfg = load_diagnostics_config()
        return {
            "success": True,
            "system_info": collect_system_info(anonymize=True),
            "counts": get_ring_buffer().get_counts(),
            "log_dir": get_log_dir(),
            "log_file": get_log_file_path() or os.path.join(get_log_dir(), "export_studio.log"),
            "github_url": cfg["github_url"],
            "report_endpoint_url": cfg["report_endpoint_url"],
            "support_email": cfg["support_email"],
        }

    def export_logs(
        self,
        file_path: Optional[str] = None,
        title: str = "",
        description: str = "",
        anonymize: bool = True,
        include_logs: bool = True,
        include_template: bool = False,
    ) -> Dict[str, Any]:
        """Экспортирует диагностический архив (.zip) или объединённый лог (.log/.txt)."""
        if not file_path and self._webview_window:
            import webview
            res = self._webview_window.create_file_dialog(
                webview.SAVE_DIALOG,
                save_filename=default_diagnostics_filename(".zip"),
                file_types=(
                    "Диагностический архив (*.zip)",
                    "Файл журнала (*.log;*.txt)",
                    "Все файлы (*.*)",
                ),
            )
            if res:
                file_path = res[0] if isinstance(res, (list, tuple)) else res

        if not file_path:
            return {"success": False, "canceled": True}

        try:
            tmpl_dict = self.template.to_dict() if (include_template and self.template is not None) else None
            saved = export_diagnostics_bundle(
                output_path=file_path,
                anonymize=bool(anonymize),
                include_logs=bool(include_logs),
                include_template=bool(include_template),
                template_dict=tmpl_dict,
                title=title,
                description=description,
            )
            return {"success": True, "path": saved}
        except Exception as exc:
            logger.exception("Ошибка экспорта логов: %s", file_path)
            return {"success": False, "error": str(exc)}

    def open_logs_folder(self) -> Dict[str, Any]:
        """Открывает папку с файлами логов в системном проводнике."""
        return open_logs_directory()

    def build_bug_report(
        self,
        title: str = "",
        description: str = "",
        anonymize: bool = True,
        include_logs: bool = True,
    ) -> Dict[str, Any]:
        """Формирует Markdown-отчёт об ошибке для копирования в буфер обмена."""
        try:
            md = build_markdown_report(
                title=title,
                description=description,
                anonymize=bool(anonymize),
                include_system_info=True,
                include_logs=bool(include_logs),
            )
            return {"success": True, "report": md}
        except Exception as exc:
            logger.exception("Ошибка формирования Markdown-отчёта")
            return {"success": False, "error": str(exc)}

    def open_github_issue(
        self,
        title: str = "",
        description: str = "",
        anonymize: bool = True,
        save_archive_first: bool = False,
        include_template: bool = False,
        include_logs: bool = True,
    ) -> Dict[str, Any]:
        """Открывает предзаполненную страницу создания GitHub Issue в браузере."""
        archive_path = None
        if save_archive_first:
            try:
                target = os.path.join(get_log_dir(), default_diagnostics_filename(".zip"))
                tmpl_dict = self.template.to_dict() if (include_template and self.template is not None) else None
                archive_path = export_diagnostics_bundle(
                    output_path=target,
                    anonymize=bool(anonymize),
                    include_logs=bool(include_logs),
                    include_template=bool(include_template),
                    template_dict=tmpl_dict,
                    title=title,
                    description=description,
                )
            except Exception as exc:
                logger.exception("Не удалось предварительно сохранить архив логов")
                return {"success": False, "error": str(exc)}

        res = open_github_issue_in_browser(
            title=title,
            description=description,
            anonymize=bool(anonymize),
            include_logs=bool(include_logs),
        )
        if archive_path:
            res["archive_path"] = archive_path
        return res

    def send_bug_report(
        self,
        endpoint_url: Optional[str] = None,
        title: str = "",
        description: str = "",
        anonymize: bool = True,
        include_logs: bool = True,
        include_template: bool = False,
    ) -> Dict[str, Any]:
        """Добровольно отправляет отчёт об ошибке на HTTP/HTTPS endpoint."""
        cfg = load_diagnostics_config()
        target_url = str(endpoint_url or cfg.get("report_endpoint_url") or "").strip()
        if not target_url:
            return {"success": False, "error": "Не указан URL сервера для отправки отчёта"}
        tmpl_dict = self.template.to_dict() if (include_template and self.template is not None) else None
        return send_report_to_endpoint(
            endpoint_url=target_url,
            title=title,
            description=description,
            anonymize=bool(anonymize),
            include_logs=bool(include_logs),
            include_template=bool(include_template),
            template_dict=tmpl_dict,
        )


