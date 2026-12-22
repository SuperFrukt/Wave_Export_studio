"""
Подключаемые рендереры виджетов (WidgetRenderer) для StudioRenderer.

Каждый тип виджета инкапсулирован в отдельной реализации за единым швом
WidgetRenderer.render(ctx, widget), что изолирует Matplotlib, Mathtext и PIL-логику.
"""

from __future__ import annotations
import base64
import io
import logging
import os
import re
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Protocol, Tuple, runtime_checkable

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure
from matplotlib.ticker import FuncFormatter, MultipleLocator
import matplotlib.pyplot as plt

from export_studio.dto import (
    CursorType,
    ExportDataSnapshot,
    MetricItem,
    TraceData,
    TraceType,
)
from export_studio.engine.decimation import (
    compute_trace_stats,
    decimate_trace_m4,
    interpolate_trace_y,
)
from export_studio.engine.formatters import format_freq_si, format_time_si, format_voltage_si
from export_studio.engine.themes import ThemePalette, get_theme_palette
from export_studio.template_schema import (
    CursorInfoSpec,
    ImageSpec,
    LayoutTemplate,
    MathSpec,
    MetricsTableSpec,
    PlotSpec,
    ShapeSpec,
    TextSpec,
    ThemeMode,
    WidgetConfig,
    WidgetType,
)

logger = logging.getLogger(__name__)


def _resolve_plot_cursor_items(cursors_dict: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Возвращает список курсоров графика с авто-миграцией устаревшего mode/x1/x2/y1/y2."""
    if not isinstance(cursors_dict, dict):
        return []
    raw_items = cursors_dict.get("items")
    if isinstance(raw_items, list):
        return [it for it in raw_items if isinstance(it, dict)]

    mode = str(cursors_dict.get("mode", "OFF")).upper()
    color = cursors_dict.get("color", "#00FFFF")
    items: List[Dict[str, Any]] = []
    if mode in ("X", "XY"):
        items.append({"id": "x1", "axis": "X", "label": "X1", "value": float(cursors_dict.get("x1", 0.0)), "color": color, "line_style": "dashed", "visible": True})
        items.append({"id": "x2", "axis": "X", "label": "X2", "value": float(cursors_dict.get("x2", 0.0)), "color": color, "line_style": "dashed", "visible": True})
    if mode in ("Y", "XY"):
        items.append({"id": "y1", "axis": "Y", "label": "Y1", "value": float(cursors_dict.get("y1", 0.0)), "color": "#FF00FF", "line_style": "dashed", "visible": True})
        items.append({"id": "y2", "axis": "Y", "label": "Y2", "value": float(cursors_dict.get("y2", 0.0)), "color": "#FF00FF", "line_style": "dashed", "visible": True})
    return items


@dataclass
class RenderContext:
    """Общий контекст кадра, передаваемый рендереру виджета."""

    master_img: Image.Image
    draw: ImageDraw.ImageDraw
    snapshot: ExportDataSnapshot
    template: LayoutTemplate
    palette: ThemePalette
    variables: Dict[str, str]
    dpi: int
    get_font: Callable[[int, bool], ImageFont.ImageFont]
    auto_y_limits_fn: Callable[[float, float], Tuple[float, float, float]]
    snapshots: Dict[str, ExportDataSnapshot] = field(default_factory=dict)

    def resolve_snapshot(self, snapshot_id: Optional[str] = None) -> ExportDataSnapshot:
        if snapshot_id and snapshot_id in self.snapshots:
            return self.snapshots[snapshot_id]
        return self.snapshot

    def resolve_trace(self, trace_ref: str, default_snapshot_id: Optional[str] = None) -> Optional[TraceData]:
        if ":" in trace_ref:
            sid, tid = trace_ref.split(":", 1)
            snap = self.snapshots.get(sid)
            if snap and tid in snap.traces:
                return snap.traces[tid]
        snap = self.resolve_snapshot(default_snapshot_id)
        return snap.traces.get(trace_ref)


@runtime_checkable
class WidgetRenderer(Protocol):
    """Шов отрисовки отдельного виджета на мастер-холст."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        ...


class PlotWidgetRenderer:
    """Рендерер графиков (осциллограммы, спектры БПФ, АЧХ) через Matplotlib Agg."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        inner_pad = int(widget.style.get("inner_pad", 8))
        title_sz = int(widget.style.get("title_font_size", 18))
        top_offset = max(42, title_sz + 22) if widget.title else inner_pad
        plot_x = x + inner_pad
        plot_y = y + top_offset
        plot_w = max(10, w - 2 * inner_pad)
        plot_h = max(10, h - inner_pad - top_offset)

        spec = PlotSpec.from_binding(widget.binding)
        widget_snap_id = widget.binding.get("snapshot_id")
        hidden_set = set(widget.binding.get("hidden_trace_ids") or [])
        trace_styles = widget.binding.get("trace_styles") or {}
        traces: List[TraceData] = []
        trace_keys: List[str] = []
        for tid in spec.trace_ids:
            if tid in hidden_set:
                continue
            tr = ctx.resolve_trace(tid, widget_snap_id)
            if tr is not None:
                traces.append(tr)
                trace_keys.append(tid)

        fig = Figure(figsize=(plot_w / ctx.dpi, plot_h / ctx.dpi), dpi=ctx.dpi)
        try:
            fig.patch.set_alpha(0.0)

            ax = fig.add_subplot(111)
            plot_bg = widget.style.get("plot_bg") or ctx.palette.plot_bg
            ax.set_facecolor(plot_bg)

            for spine in ax.spines.values():
                spine.set_color(ctx.palette.plot_spine)
                spine.set_linewidth(0.8)

            axis_px = float(widget.style.get("axis_font_size", 14))
            px_to_pt = 72.0 / max(72, ctx.dpi)
            axis_pt = max(6.0, axis_px * px_to_pt)
            axis_bold = widget.style.get("axis_bold", True)
            ax.tick_params(colors=ctx.palette.text_secondary, labelsize=axis_pt)
            if axis_bold:
                for lbl in ax.get_xticklabels() + ax.get_yticklabels():
                    lbl.set_fontweight("bold")

            if spec.show_grid:
                ax.grid(
                    True,
                    color=ctx.palette.grid_color,
                    alpha=ctx.palette.grid_alpha,
                    linestyle=spec.grid_style,
                    linewidth=0.6,
                )

            is_log_x = spec.log_x
            is_log_y = spec.log_y
            x_min_req = spec.xmin if (not spec.auto_x and spec.xmin is not None) else None
            x_max_req = spec.xmax if (not spec.auto_x and spec.xmax is not None) else None
            target_buckets = max(1200, min(4000, int(round(plot_w * 1.5))))
            style_map = {"solid": "-", "dashed": "--", "dotted": ":", "dashdot": "-."}
            for tid_key, trace in zip(trace_keys, traces):
                custom_st = trace_styles.get(tid_key) or {}
                t_color = custom_st.get("color") or trace.color or ctx.palette.trace_colors.get(trace.trace_id, "#00E5FF")
                raw_ls = custom_st.get("line_style") or trace.line_style or "-"
                t_ls = style_map.get(raw_ls, raw_ls)
                dec = decimate_trace_m4(
                    trace.x_data,
                    trace.y_data,
                    target_buckets=target_buckets,
                    x_min=x_min_req,
                    x_max=x_max_req,
                    log_x=is_log_x,
                    log_y=is_log_y,
                )
                ax.plot(
                    dec.x,
                    dec.y,
                    color=t_color,
                    linewidth=trace.line_width,
                    linestyle=t_ls,
                    label=trace.name if spec.show_legend else None,
                )

            if is_log_x:
                try:
                    ax.set_xscale("log")
                except Exception:
                    pass
            if is_log_y:
                try:
                    ax.set_yscale("log")
                except Exception:
                    pass

            self._apply_limits(ax, spec, traces, ctx.auto_y_limits_fn)

            if traces:
                first_t = traces[0]
                is_freq_x = first_t.trace_type == TraceType.FREQUENCY_DOMAIN or first_t.x_unit in ("Гц", "Hz")
                x_unit = first_t.x_unit or ("Гц" if is_freq_x else "с")
                y_unit = first_t.y_unit or "В"

                def _fmt_x(val, _pos):
                    if not is_log_x and abs(val) < 1e-12:
                        return "0"
                    return format_freq_si(val) if is_freq_x else format_time_si(val)

                def _fmt_y(val, _pos):
                    if abs(val) < 1e-12:
                        return f"0 {y_unit}"
                    return format_voltage_si(val, y_unit)

                ax.xaxis.set_major_formatter(FuncFormatter(_fmt_x))
                ax.yaxis.set_major_formatter(FuncFormatter(_fmt_y))

                if spec.show_labels:
                    ax.set_xlabel(
                        first_t.x_label + (f" [{x_unit}]" if x_unit else ""),
                        color=ctx.palette.text_secondary,
                        fontsize=axis_pt,
                        fontweight="bold",
                    )
                    ax.set_ylabel(
                        first_t.y_label + (f" [{y_unit}]" if y_unit else ""),
                        color=ctx.palette.text_secondary,
                        fontsize=axis_pt,
                        fontweight="bold",
                    )

            self._draw_cursors(ax, spec, ctx.snapshot, px_to_pt, widget.binding.get("cursors"), traces=traces)

            if spec.show_legend and traces:
                leg_pt = max(6.0, min(14.0, axis_px) * px_to_pt)
                leg = ax.legend(
                    loc="upper right",
                    facecolor=ctx.palette.bg_widget,
                    edgecolor=ctx.palette.border_widget,
                    fontsize=leg_pt,
                )
                for text in leg.get_texts():
                    text.set_color(ctx.palette.text_primary)

            fig.tight_layout(pad=0.5)

            canvas = FigureCanvasAgg(fig)
            canvas.draw()
            rgba_buffer = canvas.buffer_rgba()
            plot_img = Image.frombuffer("RGBA", canvas.get_width_height(), rgba_buffer, "raw", "RGBA", 0, 1)
            plot_img = plot_img.resize((plot_w, plot_h), Image.Resampling.LANCZOS)
            ctx.master_img.paste(plot_img, (plot_x, plot_y), plot_img)
        finally:
            plt.close(fig)

    @staticmethod
    def _apply_limits(
        ax,
        spec: PlotSpec,
        traces: List[TraceData],
        auto_y_limits_fn: Callable[[float, float], Tuple[float, float, float]],
    ) -> None:
        if not spec.auto_x and spec.xmin is not None and spec.xmax is not None:
            f_xmin, f_xmax = spec.xmin, spec.xmax
            if spec.log_x:
                f_xmin = max(f_xmin, 1e-12) if f_xmin <= 0 else f_xmin
                f_xmax = f_xmin * 10 if f_xmax <= f_xmin else f_xmax
            ax.set_xlim(f_xmin, f_xmax)

        if not spec.auto_y and spec.ymin is not None and spec.ymax is not None:
            f_ymin, f_ymax = spec.ymin, spec.ymax
            if spec.log_y:
                f_ymin = max(f_ymin, 1e-12) if f_ymin <= 0 else f_ymin
                f_ymax = f_ymin * 10 if f_ymax <= f_ymin else f_ymax
            ax.set_ylim(f_ymin, f_ymax)
        elif not spec.log_y and traces:
            y_extremes = []
            for trace in traces:
                stats = compute_trace_stats(trace.x_data, trace.y_data)
                if stats.ymin is not None and stats.ymax is not None:
                    y_extremes.append(stats.ymin)
                    y_extremes.append(stats.ymax)
            if y_extremes:
                try:
                    f_ymin, f_ymax, f_step = auto_y_limits_fn(min(y_extremes), max(y_extremes))
                    ax.set_ylim(f_ymin, f_ymax)
                    ax.yaxis.set_major_locator(MultipleLocator(f_step))
                except Exception:
                    pass

    @staticmethod
    def _short_cursor_label(raw_label: str) -> str:
        """Извлекает короткую подпись до ':' или '('."""
        text = str(raw_label or "").strip()
        for sep in (":", "("):
            if sep in text:
                text = text.split(sep, 1)[0].strip()
        return text

    @staticmethod
    def _draw_cursors(
        ax,
        spec: PlotSpec,
        snapshot: ExportDataSnapshot,
        px_to_pt: float = 0.5,
        raw_cursors: Optional[Dict] = None,
        traces: Optional[List[TraceData]] = None,
    ) -> None:
        c_spec = spec.cursors
        default_badge_pt = max(6.0, 11.0 * px_to_pt)
        style_map = {"solid": "-", "dashed": "--", "dotted": ":", "dashdot": "-."}
        items = _resolve_plot_cursor_items(raw_cursors or {})
        visible_items = [it for it in items if it.get("visible", True)]

        first_t = traces[0] if traces else None
        is_freq_x = bool(first_t and (first_t.trace_type == TraceType.FREQUENCY_DOMAIN or first_t.x_unit in ("Гц", "Hz")))
        y_unit = (first_t.y_unit if first_t and first_t.y_unit else "В")

        if visible_items:
            x_idx = 0
            for it in visible_items:
                axis = str(it.get("axis", "X")).upper()
                val = float(it.get("value", 0.0))
                col = it.get("color") or ("#00FFFF" if axis == "X" else "#FF00FF")
                ls_raw = it.get("line_style", "dashed")
                ls = style_map.get(ls_raw, ls_raw)
                raw_lbl = str(it.get("label") or it.get("id") or axis)
                item_show = bool(it["show_label"]) if "show_label" in it else spec.show_cursor_labels
                item_pt = float(it.get("font_size") or (spec.cursor_font_size if item_show else default_badge_pt))
                short_lbl = PlotWidgetRenderer._short_cursor_label(raw_lbl) if item_show else raw_lbl

                badge_style = dict(boxstyle="round,pad=0.22", facecolor=col, edgecolor="none", alpha=0.9)
                if axis == "X":
                    ax.axvline(val, color=col, linestyle=ls, linewidth=c_spec.line_width, alpha=0.9)
                    if item_show:
                        fmt_val = format_freq_si(val) if is_freq_x else format_time_si(val)
                        lbl = short_lbl if (short_lbl and short_lbl[0].isdigit()) else f"{short_lbl}: {fmt_val}"
                        default_y = max(0.05, spec.cursor_label_y - 0.14 * (x_idx % 2))
                        y_rel = max(0.02, min(1.0, float(it.get("label_pos") or it.get("label_y") or default_y)))
                    else:
                        lbl = raw_lbl
                        y_rel = 1.0
                    ax.text(
                        val, y_rel, lbl,
                        transform=ax.get_xaxis_transform(),
                        color="#000000", fontsize=item_pt, fontweight="bold",
                        va="top", ha="center", bbox=badge_style,
                    )
                    x_idx += 1
                else:
                    ax.axhline(val, color=col, linestyle=ls, linewidth=c_spec.line_width, alpha=0.9)
                    if item_show:
                        fmt_val = format_voltage_si(val, y_unit)
                        lbl = short_lbl if (short_lbl and short_lbl[0].isdigit()) else f"{short_lbl}: {fmt_val}"
                        x_rel = max(0.02, min(1.0, float(it.get("label_pos") or 0.02)))
                    else:
                        lbl = raw_lbl
                        x_rel = 0.0
                    ax.text(
                        x_rel, val, lbl,
                        transform=ax.get_yaxis_transform(),
                        color="#000000", fontsize=item_pt, fontweight="bold",
                        va="center", ha="left", bbox=badge_style,
                    )

        elif spec.show_cursors:
            x_idx = 0
            for cursor in snapshot.cursors.values():
                if not cursor.visible:
                    continue
                if cursor.cursor_type in (CursorType.X, CursorType.PEAK):
                    ax.axvline(
                        cursor.value,
                        color=cursor.color,
                        linestyle=cursor.line_style,
                        linewidth=cursor.line_width,
                        alpha=0.9,
                    )
                    if spec.show_cursor_labels and cursor.label:
                        lbl = PlotWidgetRenderer._short_cursor_label(cursor.label)
                        y_rel = max(0.05, spec.cursor_label_y - 0.14 * (x_idx % 2))
                        badge_style = dict(boxstyle="round,pad=0.22", facecolor=cursor.color, edgecolor="none", alpha=0.9)
                        ax.text(
                            cursor.value, y_rel, lbl,
                            transform=ax.get_xaxis_transform(),
                            color="#000000", fontsize=float(spec.cursor_font_size), fontweight="bold",
                            va="top", ha="center", bbox=badge_style,
                        )
                        x_idx += 1
                elif cursor.cursor_type == CursorType.Y:
                    ax.axhline(
                        cursor.value,
                        color=cursor.color,
                        linestyle=cursor.line_style,
                        linewidth=cursor.line_width,
                        alpha=0.9,
                    )
                    if spec.show_cursor_labels and cursor.label:
                        lbl = PlotWidgetRenderer._short_cursor_label(cursor.label)
                        badge_style = dict(boxstyle="round,pad=0.22", facecolor=cursor.color, edgecolor="none", alpha=0.9)
                        ax.text(
                            0.02, cursor.value, lbl,
                            transform=ax.get_yaxis_transform(),
                            color="#000000", fontsize=float(spec.cursor_font_size), fontweight="bold",
                            va="center", ha="left", bbox=badge_style,
                        )


class TextWidgetRenderer:
    """Рендерер текстового блока с автоподстановкой плейсхолдеров."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        spec = TextSpec.from_binding(widget.binding, fallback_title=widget.title)
        raw_text = widget.style.get("text") if widget.binding.get("template_string") is None and widget.style.get("text") is not None else spec.template_string
        widget_snap = ctx.resolve_snapshot(widget.binding.get("snapshot_id"))
        vars_dict = widget_snap.get_variables_dict() if widget.binding.get("snapshot_id") else ctx.variables

        def repl(match):
            key = match.group(1).strip()
            return vars_dict.get(key, f"{{{key}}}")

        text = re.sub(r"\{([^}]+)\}", repl, raw_text)

        font_size = int(widget.style.get("font_size", 18))
        font_bold = (widget.style.get("font_weight") == "bold") or bool(widget.style.get("font_bold", False))
        font_color = widget.style.get("text_color") or widget.style.get("color", ctx.palette.text_primary)
        align = widget.style.get("alignment") or widget.style.get("align", "left")
        has_card = bool(widget.style.get("show_card", False)) or bool(widget.style.get("show_bg", False)) or bool(widget.style.get("show_border", False))
        pad = int(widget.style.get("pad", 8 if has_card else 0))

        font = ctx.get_font(font_size, font_bold)
        line_height = int(font_size * 1.25)
        curr_y = y + pad

        for line in text.split("\n"):
            bbox = ctx.draw.textbbox((0, 0), line, font=font)
            line_w = bbox[2] - bbox[0]
            if align == "center":
                curr_x = x + (w - line_w) // 2
            elif align == "right":
                curr_x = x + w - pad - line_w
            else:
                curr_x = x + pad

            ctx.draw.text((curr_x, curr_y), line, fill=font_color, font=font)
            curr_y += line_height


class MathWidgetRenderer:
    """Рендерер математической формулы LaTeX через Matplotlib mathtext."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        spec = MathSpec.from_binding(widget.binding)
        latex_str = widget.style.get("formula") or spec.latex
        font_size = int(widget.style.get("font_size", 22))
        color = widget.style.get("color", ctx.palette.text_primary)

        if not latex_str.startswith("$"):
            latex_str = f"${latex_str}$"

        content_top = 28 if widget.title else 8
        avail_h = max(20, h - content_top - 8)
        fig = Figure(figsize=(max(1.0, (w - 16) / 100), max(0.5, avail_h / 100)), dpi=120)
        try:
            fig.patch.set_alpha(0.0)
            ax = fig.add_subplot(111)
            ax.axis("off")
            ax.patch.set_alpha(0.0)
            ax.text(0.5, 0.5, latex_str, fontsize=font_size, color=color, ha="center", va="center", transform=ax.transAxes)

            canvas = FigureCanvasAgg(fig)
            canvas.draw()
            rgba_buffer = canvas.buffer_rgba()
            math_img = Image.frombuffer("RGBA", canvas.get_width_height(), rgba_buffer, "raw", "RGBA", 0, 1)

            bbox = math_img.getbbox()
            if bbox:
                math_img = math_img.crop(bbox)

            mw, mh = math_img.size
            if mw > 0 and mh > 0 and (mw > w - 16 or mh > avail_h):
                scale = min(max(1, w - 16) / mw, max(1, avail_h) / mh)
                math_img = math_img.resize(
                    (max(1, int(mw * scale)), max(1, int(mh * scale))),
                    Image.Resampling.LANCZOS,
                )
                mw, mh = math_img.size

            paste_x = x + (w - mw) // 2
            paste_y = y + content_top + (avail_h - mh) // 2
            ctx.master_img.paste(math_img, (paste_x, paste_y), math_img)
        except Exception:
            logger.warning("Ошибка рендеринга LaTeX-формулы '%s', использован текстовый fallback", spec.latex, exc_info=True)
            # Резервная текстовая отрисовка при синтаксической ошибке LaTeX
            font = ctx.get_font(min(font_size, 14), False)
            ctx.draw.text((x + 8, y + max(4, h // 2 - 8)), spec.latex, fill=color, font=font)
        finally:
            plt.close(fig)


class ImageWidgetRenderer:
    """Рендерер произвольной картинки (логотипа, схемы, фото DUT)."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        spec = ImageSpec.from_binding(widget.binding)
        image_id = spec.image_id
        file_path = spec.path
        inner_pad = int(widget.style.get("inner_pad", 6))

        src_img: Optional[Image.Image] = None
        if image_id and image_id in ctx.snapshot.images:
            val = ctx.snapshot.images[image_id]
            if val.startswith("data:image") and "," in val:
                _, b64_data = val.split(",", 1)
                try:
                    with Image.open(io.BytesIO(base64.b64decode(b64_data))) as opened:
                        src_img = opened.convert("RGBA")
                except Exception:
                    src_img = None
            elif os.path.exists(val):
                with Image.open(val) as opened:
                    src_img = opened.convert("RGBA")

        if src_img is None and file_path and os.path.exists(file_path):
            with Image.open(file_path) as opened:
                src_img = opened.convert("RGBA")

        if src_img is None or src_img.width <= 0 or src_img.height <= 0:
            return
        target_w = max(1, w - 2 * inner_pad)
        target_h = max(1, h - 2 * inner_pad)

        if spec.scale_mode == "fit":
            src_ratio = src_img.width / src_img.height
            target_ratio = target_w / target_h
            if src_ratio > target_ratio:
                new_w = target_w
                new_h = max(1, int(target_w / src_ratio))
            else:
                new_h = target_h
                new_w = max(1, int(target_h * src_ratio))
            resized = src_img.resize((new_w, new_h), Image.Resampling.LANCZOS)
            paste_x = x + inner_pad + (target_w - new_w) // 2
            paste_y = y + inner_pad + (target_h - new_h) // 2
        else:
            resized = src_img.resize((target_w, target_h), Image.Resampling.LANCZOS)
            paste_x = x + inner_pad
            paste_y = y + inner_pad

        ctx.master_img.paste(resized, (paste_x, paste_y), resized)


class MetricsTableWidgetRenderer:
    """Рендерер таблицы измеренных характеристик сигнала и метаданных."""

    VARIABLE_LABELS: Dict[str, str] = {
        "device.vendor": "Производитель",
        "device.model": "Модель прибора",
        "device.serial": "Серийный №",
        "device.firmware": "Прошивка",
        "session.title": "Протокол",
        "session.operator": "Оператор",
        "session.dut": "Объект (DUT)",
        "session.notes": "Примечание",
        "timestamp": "Время снимка",
        "date": "Дата",
    }

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        pad = int(widget.style.get("pad", 12))
        spec = MetricsTableSpec.from_binding(widget.binding)
        fields = spec.fields
        widget_snap = ctx.resolve_snapshot(widget.binding.get("snapshot_id"))
        vars_dict = widget_snap.get_variables_dict() if widget.binding.get("snapshot_id") else ctx.variables

        rows: List[Tuple[str, str]] = []
        if "fields" in widget.binding:
            for key in fields:
                if key in widget_snap.metrics:
                    item = widget_snap.metrics[key]
                    label = f"{item.title} ({item.channel_or_source})" if item.channel_or_source else item.title
                    rows.append((label, item.formatted_value))
                elif key in vars_dict:
                    label = self.VARIABLE_LABELS.get(key, key)
                    rows.append((label, str(vars_dict[key])))
        else:
            for item in widget_snap.metrics.values():
                label = f"{item.title} ({item.channel_or_source})" if item.channel_or_source else item.title
                rows.append((label, item.formatted_value))

        if not rows:
            return

        font_sz = int(widget.style.get("font_size", 14))
        title_sz = int(widget.style.get("title_font_size", 15))
        font_header = ctx.get_font(font_sz, True)
        font_cell = ctx.get_font(font_sz, False)
        font_val = ctx.get_font(font_sz, True)

        start_y = y + (pad + title_sz + 10 if widget.title else pad)
        row_h = max(22, int(font_sz * 1.75))
        header_h = max(24, int(font_sz * 1.9))

        ctx.draw.rectangle([x + pad, start_y, x + w - pad, start_y + header_h], fill=ctx.palette.table_header_bg)
        hdr_text_y = start_y + max(2, (header_h - font_sz) // 2)
        ctx.draw.text((x + pad + 8, hdr_text_y), "Параметр", fill=ctx.palette.table_header_text, font=font_header)
        hdr_val_bbox = ctx.draw.textbbox((0, 0), "Значение", font=font_header)
        hdr_val_w = hdr_val_bbox[2] - hdr_val_bbox[0]
        ctx.draw.text((x + w - pad - hdr_val_w - 8, hdr_text_y), "Значение", fill=ctx.palette.table_header_text, font=font_header)

        curr_y = start_y + header_h + 2
        is_dark = ctx.palette == get_theme_palette(ThemeMode.DARK)
        for idx, (label, val_text) in enumerate(rows):
            if curr_y + row_h > y + h - pad:
                break
            row_bg = ctx.palette.table_row_alt if idx % 2 == 1 else ctx.palette.bg_widget
            ctx.draw.rectangle([x + pad, curr_y, x + w - pad, curr_y + row_h], fill=row_bg)

            row_text_y = curr_y + max(2, (row_h - font_sz) // 2)
            ctx.draw.text((x + pad + 8, row_text_y), label, fill=ctx.palette.text_primary, font=font_cell)

            bbox = ctx.draw.textbbox((0, 0), val_text, font=font_val)
            val_w = bbox[2] - bbox[0]
            val_color = "#00E5FF" if is_dark else ctx.palette.text_primary
            ctx.draw.text((x + w - pad - val_w - 8, row_text_y), val_text, fill=val_color, font=font_val)

            curr_y += row_h


def _ensure_readable_color(hex_color: str, is_light_bg: bool, fallback: str = "#0F172A") -> str:
    """Затемняет слишком светлые цвета (желтый, циан и т.п.) на светлом фоне для читаемости."""
    if not is_light_bg or not hex_color or not isinstance(hex_color, str):
        return hex_color or fallback
    s = hex_color.strip()
    if not s.startswith("#"):
        return hex_color
    h = s[1:]
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    if len(h) != 6:
        return hex_color
    try:
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except ValueError:
        return hex_color
    lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
    if lum <= 0.36:
        return hex_color
    scale = 0.34 / lum
    nr = max(0, min(255, round(r * scale)))
    ng = max(0, min(255, round(g * scale)))
    nb = max(0, min(255, round(b * scale)))
    return f"#{nr:02X}{ng:02X}{nb:02X}"


class CursorInfoWidgetRenderer:
    """Рендерер карточки курсорных измерений с привязкой к целевому графику."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        pad = int(widget.style.get("pad", 16))
        spec = CursorInfoSpec.from_binding(widget.binding)
        target_plot_id = spec.plot_id

        target_plot = ctx.template.find_widget(target_plot_id) if target_plot_id else None
        if not target_plot:
            for tw in ctx.template.widgets:
                if tw.widget_type == WidgetType.PLOT:
                    target_plot = tw
                    break

        info_sz = int(widget.style.get("font_size", 16))
        title_sz = int(widget.style.get("title_font_size", 15))
        curr_y = y + (14 + title_sz + 10 if widget.title else 14)
        font_line = ctx.get_font(info_sz, True)

        lines_to_draw: List[Tuple[str, str]] = []

        if target_plot:
            plot_spec = PlotSpec.from_binding(target_plot.binding)
            plot_snap_id = target_plot.binding.get("snapshot_id") or widget.binding.get("snapshot_id")
            plot_snap = ctx.resolve_snapshot(plot_snap_id)
            c_spec = plot_spec.cursors
            c_mode = c_spec.mode
            c_source = c_spec.source or (plot_spec.trace_ids[0] if plot_spec.trace_ids else None)

            bound_trace = ctx.resolve_trace(c_source, plot_snap_id) if c_source else None
            if bound_trace is None and c_source and plot_snap.traces:
                for tid, tr in plot_snap.traces.items():
                    if tid.lower() == str(c_source).lower() or (tr.name and tr.name.lower() == str(c_source).lower()):
                        bound_trace = tr
                        break
            if bound_trace is None:
                for tid in plot_spec.trace_ids:
                    tr = ctx.resolve_trace(tid, plot_snap_id)
                    if tr is not None:
                        bound_trace = tr
                        break

            all_items = _resolve_plot_cursor_items(target_plot.binding.get("cursors") or {})
            has_filter = isinstance(widget.binding.get("cursor_ids"), list)
            enabled_ids = set(widget.binding["cursor_ids"]) if has_filter else None
            shown_items = [
                it for it in all_items
                if it.get("visible", True) and (enabled_ids is None or it.get("id") in enabled_ids)
            ]
            raw_deltas = widget.binding.get("deltas")
            if raw_deltas is None and not has_filter:
                raw_deltas = []
                x_curs = [it for it in shown_items if str(it.get("axis", "X")).upper() == "X"]
                y_curs = [it for it in shown_items if str(it.get("axis", "X")).upper() == "Y"]
                if len(x_curs) >= 2:
                    raw_deltas.append({"cursor_a": x_curs[0].get("id"), "cursor_b": x_curs[1].get("id"), "auto": True})
                if len(y_curs) >= 2:
                    raw_deltas.append({"cursor_a": y_curs[0].get("id"), "cursor_b": y_curs[1].get("id"), "auto": True})

            if shown_items or (isinstance(raw_deltas, list) and len(raw_deltas) > 0):
                source_name = bound_trace.name if bound_trace else (c_source.upper() if c_source else "CH1")
                source_color = (bound_trace.color if bound_trace and bound_trace.color else ctx.palette.text_secondary)
                lines_to_draw.append((f"Канал: {source_name}", source_color))

                is_freq = (bound_trace.trace_type == TraceType.FREQUENCY_DOMAIN) if bound_trace else False
                y_unit = bound_trace.y_unit if bound_trace and bound_trace.y_unit else "В"

                def _resolve_item_trace(it: Dict) -> Tuple[Optional[TraceData], str]:
                    src = it.get("source")
                    if not src:
                        return bound_trace, ""
                    tr = ctx.resolve_trace(src, plot_snap_id)
                    if tr is None and plot_snap.traces:
                        for tid_k, tr_v in plot_snap.traces.items():
                            if tid_k.lower() == str(src).lower() or (tr_v.name and tr_v.name.lower() == str(src).lower()):
                                tr = tr_v
                                break
                    tag = f" [{tr.name if tr else str(src).upper()}]"
                    return (tr or bound_trace), tag

                for it in shown_items:
                    axis = str(it.get("axis", "X")).upper()
                    val = float(it.get("value", 0.0))
                    lbl = str(it.get("label") or it.get("id") or axis)
                    it_trace, src_tag = _resolve_item_trace(it)
                    it_freq = (it_trace.trace_type == TraceType.FREQUENCY_DOMAIN) if it_trace else is_freq
                    it_y_unit = it_trace.y_unit if it_trace and it_trace.y_unit else y_unit
                    if axis == "X":
                        fmt_x = format_freq_si(val) if it_freq else format_time_si(val)
                        y_at = (
                            interpolate_trace_y(it_trace.x_data, it_trace.y_data, val)
                            if it_trace and len(it_trace.x_data) > 0
                            else None
                        )
                        y_str = f" (Y: {format_voltage_si(float(y_at), it_y_unit)})" if y_at is not None else ""
                        lines_to_draw.append((f"{lbl}{src_tag}: {fmt_x}{y_str}", it.get("color") or "#00FFFF"))
                    else:
                        lines_to_draw.append((f"{lbl}{src_tag}: {format_voltage_si(val, it_y_unit)}", it.get("color") or "#FF00FF"))

                is_light_theme = ctx.template.canvas.theme in (ThemeMode.LIGHT, ThemeMode.PRINT_BW)
                dx_color = "#0369A1" if is_light_theme else "#38BDF8"
                dy_color = "#BE123C" if is_light_theme else "#F43F5E"

                for d in (raw_deltas or []):
                    ca = next((c for c in all_items if c.get("id") == d.get("cursor_a")), None)
                    cb = next((c for c in all_items if c.get("id") == d.get("cursor_b")), None)
                    if not ca or not cb:
                        continue
                    ax_a = str(ca.get("axis", "X")).upper()
                    ax_b = str(cb.get("axis", "X")).upper()
                    tr_a, _ = _resolve_item_trace(ca)
                    tr_b, _ = _resolve_item_trace(cb)
                    pair_tag = "" if d.get("auto") else f"({cb.get('label') or cb.get('id')}-{ca.get('label') or ca.get('id')})"
                    va = float(ca.get("value", 0.0))
                    vb = float(cb.get("value", 0.0))
                    if ax_a == "X" and ax_b == "X":
                        dx = abs(vb - va)
                        fmt_dx = format_freq_si(dx) if is_freq else format_time_si(dx)
                        inv_dx = (1.0 / dx) if dx > 1e-12 else 0.0
                        fmt_inv = format_time_si(inv_dx) if is_freq else format_freq_si(inv_dx)
                        lines_to_draw.append((f"ΔX{pair_tag}: {fmt_dx}", dx_color))
                        if not is_freq:
                            lines_to_draw.append((f"1/ΔX{pair_tag}: {fmt_inv}", dx_color))
                        if tr_a and tr_b and len(tr_a.x_data) > 0 and len(tr_b.x_data) > 0:
                            ya = interpolate_trace_y(tr_a.x_data, tr_a.y_data, va)
                            yb = interpolate_trace_y(tr_b.x_data, tr_b.y_data, vb)
                            if ya is not None and yb is not None:
                                lines_to_draw.append((f"ΔY{pair_tag}: {format_voltage_si(abs(yb - ya), y_unit)}", dy_color))
                    elif ax_a == "Y" and ax_b == "Y":
                        dy = abs(vb - va)
                        lines_to_draw.append((f"ΔY{pair_tag}: {format_voltage_si(dy, y_unit)}", dy_color))
                    else:
                        ya = va if ax_a == "Y" else (interpolate_trace_y(tr_a.x_data, tr_a.y_data, va) if tr_a and len(tr_a.x_data) > 0 else None)
                        yb = vb if ax_b == "Y" else (interpolate_trace_y(tr_b.x_data, tr_b.y_data, vb) if tr_b and len(tr_b.x_data) > 0 else None)
                        if ya is not None and yb is not None:
                            lines_to_draw.append((f"ΔY{pair_tag}: {format_voltage_si(abs(yb - ya), y_unit)}", dy_color))
            elif ctx.snapshot.cursors:
                for cursor in ctx.snapshot.cursors.values():
                    label = cursor.label or f"{cursor.cursor_id}:"
                    lines_to_draw.append((f"{label} {cursor.value:.4g}", cursor.color))
            else:
                lines_to_draw.append(("Курсоры не активны", ctx.palette.text_secondary))
        else:
            for cursor in ctx.snapshot.cursors.values():
                label = cursor.label or f"{cursor.cursor_id}:"
                lines_to_draw.append((f"{label} {cursor.value:.4g}", cursor.color))

        if not lines_to_draw:
            lines_to_draw.append(("Курсоры не активны", ctx.palette.text_secondary))

        is_light_theme = ctx.template.canvas.theme in (ThemeMode.LIGHT, ThemeMode.PRINT_BW)
        line_spacing = max(18, round(info_sz * 1.5))
        for text_line, col in lines_to_draw:
            if curr_y + line_spacing > y + h - 8:
                break
            safe_col = _ensure_readable_color(col, is_light_theme, ctx.palette.text_primary)
            ctx.draw.text((x + pad, curr_y), text_line, fill=safe_col, font=font_line)
            curr_y += line_spacing


class ShapeWidgetRenderer:
    """Рендерер декоративной рамки, линии или плашки."""

    def render(self, ctx: RenderContext, widget: WidgetConfig) -> None:
        x, y, w, h = widget.rect
        shape_kind = ShapeSpec.from_binding(widget.binding).shape
        color = widget.style.get("color", ctx.palette.border_widget)
        thickness = int(widget.style.get("thickness", 2))

        if shape_kind == "separator_h":
            ctx.draw.line([x, y + h // 2, x + w, y + h // 2], fill=color, width=thickness)
        elif shape_kind == "separator_v":
            ctx.draw.line([x + w // 2, y, x + w // 2, y + h], fill=color, width=thickness)
        elif shape_kind == "box":
            ctx.draw.rectangle([x, y, x + w, y + h], outline=color, width=thickness)


def create_default_widget_renderers() -> Dict[WidgetType, WidgetRenderer]:
    """Создает стандартный реестр рендереров для всех встроенных типов виджетов."""
    return {
        WidgetType.PLOT: PlotWidgetRenderer(),
        WidgetType.TEXT: TextWidgetRenderer(),
        WidgetType.MATH: MathWidgetRenderer(),
        WidgetType.IMAGE: ImageWidgetRenderer(),
        WidgetType.METRICS_TABLE: MetricsTableWidgetRenderer(),
        WidgetType.CURSOR_INFO: CursorInfoWidgetRenderer(),
        WidgetType.SHAPE: ShapeWidgetRenderer(),
    }
