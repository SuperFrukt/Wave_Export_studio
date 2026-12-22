"""
Управление файлами проектов Export Studio (.esproj) и историей недавних проектов.

Формат .esproj — самодостаточный ZIP-архив, объединяющий:
- manifest.json: метаданные и версия формата;
- template.json: декларативная схема макета (LayoutTemplate);
- snapshot.json: измерительный снимок (ExportDataSnapshot со сжатыми осциллограммами);
- editor_state.json: состояние редактора (зум, смещение, сетка);
- thumbnail.png: опциональная миниатюра предпросмотра.
"""

from __future__ import annotations

import json
import logging
import os
import zipfile
from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Any, Dict, List, Optional

from export_studio.dto import ExportDataSnapshot
from export_studio.template_schema import LayoutTemplate

PROJECT_FORMAT_VERSION = "1.0"
PROJECT_EXTENSION = ".esproj"
logger = logging.getLogger(__name__)


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


@dataclass
class ProjectMetadata:
    """Метаданные проекта Export Studio (manifest.json)."""

    format_version: str = PROJECT_FORMAT_VERSION
    name: str = "Новый проект"
    created_at: str = field(default_factory=_now_iso)
    updated_at: str = field(default_factory=_now_iso)
    widgets_count: int = 0
    traces_count: int = 0
    active_snapshot_id: str = "snap_1"
    snapshot_names: Dict[str, str] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> ProjectMetadata:
        raw_names = data.get("snapshot_names")
        names = {str(k): str(v) for k, v in raw_names.items()} if isinstance(raw_names, dict) else {}
        return cls(
            format_version=str(data.get("format_version", PROJECT_FORMAT_VERSION)),
            name=str(data.get("name") or "Новый проект"),
            created_at=str(data.get("created_at") or _now_iso()),
            updated_at=str(data.get("updated_at") or _now_iso()),
            widgets_count=int(data.get("widgets_count") or 0),
            traces_count=int(data.get("traces_count") or 0),
            active_snapshot_id=str(data.get("active_snapshot_id") or "snap_1"),
            snapshot_names=names,
        )


@dataclass
class ProjectBundle:
    """Полный контейнер проекта (.esproj)."""

    snapshot: ExportDataSnapshot
    template: LayoutTemplate
    metadata: ProjectMetadata = field(default_factory=ProjectMetadata)
    editor_state: Dict[str, Any] = field(default_factory=dict)
    thumbnail_bytes: Optional[bytes] = None
    snapshots: Dict[str, ExportDataSnapshot] = field(default_factory=dict)
    snapshot_names: Dict[str, str] = field(default_factory=dict)
    active_snapshot_id: str = "snap_1"

    def __post_init__(self) -> None:
        if not self.snapshots:
            sid = self.active_snapshot_id or "snap_1"
            self.active_snapshot_id = sid
            self.snapshots = {sid: self.snapshot}
            if sid not in self.snapshot_names:
                self.snapshot_names[sid] = self.snapshot.session.title or "Основной снимок"
        else:
            if self.active_snapshot_id not in self.snapshots:
                self.active_snapshot_id = next(iter(self.snapshots))
            self.snapshot = self.snapshots[self.active_snapshot_id]
            for sid, snap in self.snapshots.items():
                if sid not in self.snapshot_names:
                    self.snapshot_names[sid] = snap.session.title or sid

    def save_to_file(self, file_path: str) -> str:
        """Упаковывает проект в ZIP-архив .esproj и возвращает абсолютный путь."""
        abs_path = os.path.abspath(file_path)
        parent_dir = os.path.dirname(abs_path)
        if parent_dir:
            os.makedirs(parent_dir, exist_ok=True)

        base_name = os.path.splitext(os.path.basename(abs_path))[0]
        if base_name:
            self.metadata.name = base_name
        self.metadata.format_version = PROJECT_FORMAT_VERSION
        self.metadata.updated_at = _now_iso()
        self.metadata.widgets_count = len(self.template.widgets)
        self.metadata.traces_count = sum(len(s.traces) for s in self.snapshots.values())
        self.metadata.active_snapshot_id = self.active_snapshot_id
        self.metadata.snapshot_names = dict(self.snapshot_names)

        active_snap = self.snapshots.get(self.active_snapshot_id, self.snapshot)
        manifest_json = json.dumps(self.metadata.to_dict(), ensure_ascii=False, indent=2)
        template_json = self.template.to_json(indent=2)
        snapshot_json = json.dumps(
            active_snap.to_dict(compress_arrays=True),
            ensure_ascii=False,
        )
        editor_json = json.dumps(self.editor_state or {}, ensure_ascii=False, indent=2)

        with zipfile.ZipFile(abs_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json", manifest_json.encode("utf-8"))
            zf.writestr("template.json", template_json.encode("utf-8"))
            zf.writestr("snapshot.json", snapshot_json.encode("utf-8"))
            for sid, snap in self.snapshots.items():
                snap_payload = json.dumps(snap.to_dict(compress_arrays=True), ensure_ascii=False)
                zf.writestr(f"snapshots/{sid}.json", snap_payload.encode("utf-8"))
            zf.writestr("editor_state.json", editor_json.encode("utf-8"))
            if self.thumbnail_bytes:
                zf.writestr("thumbnail.png", self.thumbnail_bytes)

        logger.info(
            "Проект сохранён: %s (снимков=%s, виджетов=%s, размер=%s байт)",
            abs_path,
            len(self.snapshots),
            len(self.template.widgets),
            os.path.getsize(abs_path) if os.path.exists(abs_path) else 0,
        )
        return abs_path

    @classmethod
    def load_from_file(cls, file_path: str) -> ProjectBundle:
        """Читает и валидирует .esproj архив, восстанавливая снимки и макет."""
        abs_path = os.path.abspath(file_path)
        if not os.path.exists(abs_path):
            raise FileNotFoundError(f"Файл проекта не найден: {abs_path}")
        if not zipfile.is_zipfile(abs_path):
            raise ValueError(f"Файл не является корректным архивом проекта (.esproj): {abs_path}")

        with zipfile.ZipFile(abs_path, "r") as zf:
            names = set(zf.namelist())
            if "template.json" not in names or "snapshot.json" not in names:
                raise ValueError("Архив проекта повреждён: отсутствуют template.json или snapshot.json")

            manifest_data: Dict[str, Any] = {}
            if "manifest.json" in names:
                manifest_data = json.loads(zf.read("manifest.json").decode("utf-8"))
            metadata = ProjectMetadata.from_dict(manifest_data)
            if not manifest_data.get("name"):
                metadata.name = os.path.splitext(os.path.basename(abs_path))[0]

            template = LayoutTemplate.from_json(zf.read("template.json").decode("utf-8"))
            main_snapshot_dict = json.loads(zf.read("snapshot.json").decode("utf-8"))
            main_snapshot = ExportDataSnapshot.from_dict(main_snapshot_dict)

            snapshots: Dict[str, ExportDataSnapshot] = {}
            for entry in sorted(names):
                if entry.startswith("snapshots/") and entry.endswith(".json"):
                    sid = entry[len("snapshots/"):-len(".json")]
                    if sid:
                        s_dict = json.loads(zf.read(entry).decode("utf-8"))
                        snapshots[sid] = ExportDataSnapshot.from_dict(s_dict)

            active_id = metadata.active_snapshot_id or "snap_1"
            if not snapshots:
                snapshots = {active_id: main_snapshot}
            elif active_id not in snapshots:
                active_id = next(iter(snapshots))

            snapshot_names = dict(metadata.snapshot_names)
            for sid, snap in snapshots.items():
                if sid not in snapshot_names:
                    snapshot_names[sid] = snap.session.title or sid

            editor_state: Dict[str, Any] = {}
            if "editor_state.json" in names:
                loaded_state = json.loads(zf.read("editor_state.json").decode("utf-8"))
                if isinstance(loaded_state, dict):
                    editor_state = loaded_state

            thumbnail_bytes = zf.read("thumbnail.png") if "thumbnail.png" in names else None

        logger.info(
            "Проект загружен: %s (снимков=%s, виджетов=%s)",
            abs_path,
            len(snapshots),
            len(template.widgets),
        )
        return cls(
            snapshot=snapshots[active_id],
            template=template,
            metadata=metadata,
            editor_state=editor_state,
            thumbnail_bytes=thumbnail_bytes,
            snapshots=snapshots,
            snapshot_names=snapshot_names,
            active_snapshot_id=active_id,
        )


class RecentProjectsStore:
    """Хранилище списка недавних проектов (.esproj) на диске."""

    MAX_ITEMS = 10

    def __init__(self, store_path: Optional[str] = None) -> None:
        if store_path is None:
            store_dir = os.path.join(os.path.expanduser("~"), ".export_studio")
            store_path = os.path.join(store_dir, "recent_projects.json")
        self.store_path = store_path

    def _read_raw(self) -> List[Dict[str, str]]:
        if not os.path.exists(self.store_path):
            return []
        try:
            with open(self.store_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, list):
                return []
            return [item for item in data if isinstance(item, dict) and item.get("path")]
        except Exception:
            return []

    def _write_raw(self, items: List[Dict[str, str]]) -> None:
        parent = os.path.dirname(os.path.abspath(self.store_path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        with open(self.store_path, "w", encoding="utf-8") as f:
            json.dump(items[: self.MAX_ITEMS], f, ensure_ascii=False, indent=2)

    def list_recent(self, prune_missing: bool = True) -> List[Dict[str, str]]:
        """Возвращает список недавних проектов (по умолчанию отфильтровывает удалённые файлы)."""
        items = self._read_raw()
        if not prune_missing:
            return items[: self.MAX_ITEMS]

        valid = [it for it in items if os.path.exists(it["path"])]
        if len(valid) != len(items):
            self._write_raw(valid)
        return valid[: self.MAX_ITEMS]

    def add(self, file_path: str, name: Optional[str] = None) -> List[Dict[str, str]]:
        """Добавляет проект на верх списка недавних."""
        abs_path = os.path.abspath(file_path)
        proj_name = name or os.path.splitext(os.path.basename(abs_path))[0]
        entry = {
            "path": abs_path,
            "name": proj_name,
            "updated_at": _now_iso(),
        }
        existing = [it for it in self._read_raw() if os.path.abspath(it["path"]) != abs_path]
        updated = [entry] + existing
        self._write_raw(updated)
        return updated[: self.MAX_ITEMS]

    def clear(self) -> None:
        """Очищает список недавних проектов."""
        self._write_raw([])
