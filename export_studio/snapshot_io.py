"""
Импорт и экспорт измерительных снимков (ExportDataSnapshot) из разных форматов:
- .esproj (извлечение всех снимков из другого проекта Export Studio);
- .json (полный формат ExportDataSnapshot или упрощённый JSON для ручного/внешнего заполнения);
- .csv / .tsv / .txt (табличные данные осциллограмм/моделирования с автоопределением разделителя).
"""

from __future__ import annotations

import csv
import json
import logging
import os
import re
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from export_studio.dto import (
    DeviceMetadata,
    ExportDataSnapshot,
    MetricItem,
    SessionMetadata,
    TraceData,
    TraceType,
)

DEFAULT_TRACE_COLORS = ["#FFD700", "#00E5FF", "#FF5252", "#69F0AE", "#C084FC", "#FB923C"]
logger = logging.getLogger(__name__)


def _parse_header_name_and_unit(raw_col: str, default_unit: str) -> Tuple[str, str]:
    """Извлекает имя и единицу измерения из заголовка столбца вида 'CH1 [В]' или 'Время (с)'."""
    col = raw_col.strip()
    m = re.match(r"^(.*?)\s*[\[\(]([^\]\)]+)[\]\)]\s*$", col)
    if m:
        name = m.group(1).strip() or col
        unit = m.group(2).strip() or default_unit
        return name, unit
    return col, default_unit


def _load_simplified_json_snapshot(data: Dict[str, Any], fallback_name: str) -> ExportDataSnapshot:
    """
    Поддерживает упрощённый JSON-формат для внешней генерации из Python/скриптов:
    {
      "name": "Тест фильтра",
      "device": {"model": "..."},
      "session": {"title": "..."},
      "traces": {
        "ch1": {"name": "Вход", "x": [...], "y": [...], "x_unit": "с", "y_unit": "В"}
      },
      "metrics": {
        "vpp": {"title": "Размах", "value": 4.4, "unit": "В"}
      }
    }
    """
    # Если это стандартный ExportDataSnapshot (traces содержат x_data / x_data_b64)
    traces_raw = data.get("traces", {})
    is_standard = any(
        isinstance(v, dict) and ("x_data" in v or "x_data_b64" in v)
        for v in traces_raw.values()
    )
    if is_standard or ("version" in data and not traces_raw):
        snap = ExportDataSnapshot.from_dict(data)
        if not snap.session.title or snap.session.title == "Отчет об измерении":
            if data.get("name"):
                snap.session.title = str(data["name"])
        return snap

    device_d = data.get("device", {})
    session_d = data.get("session", {})
    device = DeviceMetadata(
        vendor=str(device_d.get("vendor", "")),
        model=str(device_d.get("model", "")),
        serial=str(device_d.get("serial", "")),
        firmware=str(device_d.get("firmware", "")),
    )
    session = SessionMetadata(
        title=str(session_d.get("title") or data.get("name") or fallback_name),
        operator=str(session_d.get("operator", "")),
        dut_name=str(session_d.get("dut_name", "")),
        dut_serial=str(session_d.get("dut_serial", "")),
        notes=str(session_d.get("notes", "")),
    )
    snap = ExportDataSnapshot(device=device, session=session, images=dict(data.get("images", {})))

    for idx, (tid, t_raw) in enumerate(traces_raw.items()):
        if not isinstance(t_raw, dict):
            continue
        x_vals = t_raw.get("x_data", t_raw.get("x", []))
        y_vals = t_raw.get("y_data", t_raw.get("y", []))
        ttype_raw = t_raw.get("trace_type", TraceType.TIME_DOMAIN.value)
        try:
            ttype = TraceType(ttype_raw)
        except ValueError:
            ttype = TraceType.TIME_DOMAIN
        snap.add_trace(
            TraceData(
                trace_id=str(tid),
                name=str(t_raw.get("name", tid)),
                trace_type=ttype,
                x_data=np.array(x_vals, dtype=np.float32),
                y_data=np.array(y_vals, dtype=np.float32),
                x_unit=str(t_raw.get("x_unit", "с")),
                y_unit=str(t_raw.get("y_unit", "В")),
                x_label=str(t_raw.get("x_label", "Время")),
                y_label=str(t_raw.get("y_label", "Напряжение")),
                color=t_raw.get("color") or DEFAULT_TRACE_COLORS[idx % len(DEFAULT_TRACE_COLORS)],
            )
        )

    for key, m_raw in data.get("metrics", {}).items():
        if isinstance(m_raw, dict):
            val = m_raw.get("value", "")
            unit = str(m_raw.get("unit", ""))
            fmt = m_raw.get("formatted_value") or (f"{val} {unit}".strip() if unit else str(val))
            snap.add_metric(
                MetricItem(
                    key=str(key),
                    title=str(m_raw.get("title", key)),
                    value=val,
                    unit=unit,
                    formatted_value=str(fmt),
                    channel_or_source=str(m_raw.get("channel_or_source", "")),
                )
            )
        else:
            snap.add_metric(
                MetricItem(
                    key=str(key),
                    title=str(key),
                    value=m_raw,
                    formatted_value=str(m_raw),
                )
            )

    return snap


def load_snapshot_from_csv(file_path: str) -> Tuple[str, ExportDataSnapshot]:
    """Читает табличный файл (.csv, .tsv, .txt) в ExportDataSnapshot."""
    abs_path = os.path.abspath(file_path)
    base_name = os.path.splitext(os.path.basename(abs_path))[0]

    with open(abs_path, "r", encoding="utf-8-sig") as f:
        lines = [ln for ln in f.read().splitlines() if ln.strip() and not ln.strip().startswith("#")]

    if not lines:
        raise ValueError("CSV/TXT файл пуст")

    sample = "\n".join(lines[:5])
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t ")
        delimiter = dialect.delimiter
    except csv.Error:
        delimiter = ";" if ";" in lines[0] else ("\t" if "\t" in lines[0] else ",")

    rows = list(csv.reader(lines, delimiter=delimiter))
    rows = [[cell.strip() for cell in r if cell.strip() != ""] for r in rows if any(c.strip() for c in r)]
    if not rows or len(rows[0]) < 2:
        raise ValueError("Ожидается минимум 2 столбца (X и Y)")

    # Проверяем, является ли первая строка заголовком
    def _is_float(val: str) -> bool:
        try:
            float(val.replace(",", "."))
            return True
        except ValueError:
            return False

    has_header = not all(_is_float(cell) for cell in rows[0][:2])
    if has_header:
        headers = rows[0]
        data_rows = rows[1:]
    else:
        headers = [f"col_{i}" for i in range(len(rows[0]))]
        data_rows = rows

    if not data_rows:
        raise ValueError("В файле отсутствуют числовые строки данных")

    col_count = min(len(headers), min(len(r) for r in data_rows))
    if col_count < 2:
        raise ValueError("Недостаточно числовых столбцов в таблице")

    parsed_cols: List[List[float]] = [[] for _ in range(col_count)]
    for r in data_rows:
        try:
            vals = [float(r[c].replace(",", ".")) for c in range(col_count)]
        except ValueError:
            continue
        for c in range(col_count):
            parsed_cols[c].append(vals[c])

    if not parsed_cols[0]:
        raise ValueError("Не удалось распознать числовые данные в CSV")

    x_name, x_unit = _parse_header_name_and_unit(headers[0], "с")
    x_arr = np.array(parsed_cols[0], dtype=np.float32)
    is_freq = any(tok in x_name.lower() or tok in x_unit.lower() for tok in ("freq", "част", "гц", "hz"))
    trace_type = TraceType.FREQUENCY_DOMAIN if is_freq else TraceType.TIME_DOMAIN

    snap = ExportDataSnapshot(
        device=DeviceMetadata(model="CSV Импорт"),
        session=SessionMetadata(title=base_name),
    )

    for idx in range(1, col_count):
        y_name, y_unit = _parse_header_name_and_unit(headers[idx], "В")
        tid = re.sub(r"[^a-zA-Z0-9_]+", "_", y_name.lower()).strip("_") or f"ch{idx}"
        if tid in snap.traces:
            tid = f"{tid}_{idx}"
        y_arr = np.array(parsed_cols[idx], dtype=np.float32)
        snap.add_trace(
            TraceData(
                trace_id=tid,
                name=y_name,
                trace_type=trace_type,
                x_data=x_arr,
                y_data=y_arr,
                x_unit=x_unit,
                y_unit=y_unit,
                x_label=x_name,
                y_label=y_name,
                color=DEFAULT_TRACE_COLORS[(idx - 1) % len(DEFAULT_TRACE_COLORS)],
            )
        )

    return base_name, snap


def load_snapshots_from_file(file_path: str) -> List[Tuple[str, ExportDataSnapshot]]:
    """
    Универсальный импорт одного или нескольких снимков из файла (.esproj, .json, .csv, .tsv, .txt).
    Возвращает список пар (display_name, ExportDataSnapshot).
    """
    abs_path = os.path.abspath(file_path)
    if not os.path.exists(abs_path):
        raise FileNotFoundError(f"Файл не найден: {abs_path}")

    ext = os.path.splitext(abs_path)[1].lower()
    base_name = os.path.splitext(os.path.basename(abs_path))[0]

    if ext == ".esproj":
        from export_studio.project import ProjectBundle

        bundle = ProjectBundle.load_from_file(abs_path)
        result: List[Tuple[str, ExportDataSnapshot]] = []
        for sid, snap in bundle.snapshots.items():
            sname = bundle.snapshot_names.get(sid) or snap.session.title or sid
            result.append((f"{base_name}: {sname}", snap))
        logger.info("Импортированы снимки из проекта %s: %s шт.", abs_path, len(result))
        return result

    if ext == ".json":
        with open(abs_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, dict):
            raise ValueError("JSON снимка должен быть объектом")
        snap = _load_simplified_json_snapshot(data, base_name)
        name = str(data.get("name") or snap.session.title or base_name)
        logger.info("Импортирован JSON-снимок: %s (кривых=%s)", abs_path, len(snap.traces))
        return [(name, snap)]

    if ext in (".csv", ".tsv", ".txt"):
        name, snap = load_snapshot_from_csv(abs_path)
        logger.info("Импортирован CSV-снимок: %s (кривых=%s)", abs_path, len(snap.traces))
        return [(name, snap)]

    logger.warning("Попытка импорта неподдерживаемого формата снимка: %s", abs_path)
    raise ValueError(f"Неподдерживаемый формат файла снимка: {ext}")


def save_snapshot_to_json(snapshot: ExportDataSnapshot, file_path: str) -> str:
    """Сохраняет отдельный снимок в JSON-файл."""
    abs_path = os.path.abspath(file_path)
    parent = os.path.dirname(abs_path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(abs_path, "w", encoding="utf-8") as f:
        json.dump(snapshot.to_dict(compress_arrays=True), f, ensure_ascii=False, indent=2)
    return abs_path
