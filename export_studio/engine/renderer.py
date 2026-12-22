"""
Движок рендеринга (StudioRenderer) для Export Studio.

Координирует композитинг холста, кэширование шрифтов, отрисовку карточек виджетов
и диспетчеризацию через подключаемый шов WidgetRenderer, а также экспорт в файлы,
байты и буфер обмена через ClipboardAdapter.
"""

from __future__ import annotations
import base64
import io
import logging
import os
import time
from typing import Dict, Optional, Tuple

import matplotlib
matplotlib.use("Agg")  # Headless бэкенд без GUI
from PIL import Image, ImageDraw, ImageFont

from export_studio.dto import ExportDataSnapshot
from export_studio.engine.clipboard import ClipboardAdapter, Win32ClipboardAdapter
from export_studio.engine.signal_scale import calculate_auto_y_limits
from export_studio.engine.themes import ThemePalette, get_theme_palette
from export_studio.engine.widget_renderers import (
    RenderContext,
    WidgetRenderer,
    create_default_widget_renderers,
)
from export_studio.template_schema import LayoutTemplate, WidgetConfig, WidgetType

logger = logging.getLogger(__name__)


class StudioRenderer:
    """
    Автономный масштабируемый движок рендеринга отчетов и изображений.
    """

    def __init__(
        self,
        default_font_path: Optional[str] = None,
        widget_renderers: Optional[Dict[WidgetType, WidgetRenderer]] = None,
        clipboard_adapter: Optional[ClipboardAdapter] = None,
    ):
        self.default_font_path = default_font_path
        self._font_cache: Dict[Tuple[str, int], ImageFont.FreeTypeFont] = {}
        self._widget_renderers: Dict[WidgetType, WidgetRenderer] = (
            dict(widget_renderers) if widget_renderers is not None else create_default_widget_renderers()
        )
        self._clipboard: ClipboardAdapter = clipboard_adapter or Win32ClipboardAdapter()

    def register_widget_renderer(self, widget_type: WidgetType, renderer: WidgetRenderer) -> None:
        """Регистрирует или заменяет рендерер для указанного типа виджета."""
        self._widget_renderers[widget_type] = renderer

    def get_font(self, size: int = 14, bold: bool = False) -> ImageFont.ImageFont:
        """Получение шрифта с кэшированием."""
        candidates = []
        if self.default_font_path:
            candidates.append(self.default_font_path)
        candidates.extend(
            ["segoeuib.ttf", "arialbd.ttf", "calibrib.ttf"]
            if bold
            else ["segoeui.ttf", "arial.ttf", "calibri.ttf"]
        )
        for font_name in candidates:
            cache_key = (font_name, size)
            if cache_key in self._font_cache:
                return self._font_cache[cache_key]
            try:
                font = ImageFont.truetype(font_name, size)
                self._font_cache[cache_key] = font
                return font
            except Exception:
                continue
        return ImageFont.load_default()

    def render(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        snapshots: Optional[Dict[str, ExportDataSnapshot]] = None,
    ) -> Image.Image:
        """
        Главный метод: рендерит полный снимок по шаблону в PIL.Image (RGBA).
        """
        t0 = time.perf_counter()
        canvas_cfg = template.canvas
        palette = get_theme_palette(canvas_cfg.theme)

        master_img = Image.new("RGBA", (canvas_cfg.width, canvas_cfg.height), palette.bg_canvas)
        draw = ImageDraw.Draw(master_img)

        ctx = RenderContext(
            master_img=master_img,
            draw=draw,
            snapshot=snapshot,
            template=template,
            palette=palette,
            variables=snapshot.get_variables_dict(),
            dpi=canvas_cfg.dpi,
            get_font=self.get_font,
            auto_y_limits_fn=calculate_auto_y_limits,
            snapshots=snapshots or {},
        )

        visible_count = 0
        for widget in sorted(template.widgets, key=lambda w: w.z_order):
            if not widget.visible:
                continue
            visible_count += 1
            self._render_widget_card(master_img, draw, widget, palette)
            renderer = self._widget_renderers.get(widget.widget_type)
            if renderer is not None:
                renderer.render(ctx, widget)

        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        logger.debug(
            "Headless-рендер завершён: %sx%s, виджетов=%s, время=%.1f мс",
            canvas_cfg.width,
            canvas_cfg.height,
            visible_count,
            elapsed_ms,
        )
        return master_img

    @staticmethod
    def _parse_hex_rgba(color: str, alpha_01: float) -> Tuple[int, int, int, int]:
        a = max(0, min(255, int(round(alpha_01 * 255))))
        s = (color or "").strip()
        if s.startswith("#"):
            h = s[1:]
            if len(h) == 3:
                h = "".join(c * 2 for c in h)
            if len(h) == 6:
                try:
                    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a
                except ValueError:
                    pass
        return 26, 26, 30, a

    @staticmethod
    def _draw_styled_border(
        draw: ImageDraw.ImageDraw,
        x: int,
        y: int,
        w: int,
        h: int,
        color: str,
        width: int,
        border_style: str,
        radius: int,
    ) -> None:
        if width <= 0:
            return
        style_key = (border_style or "solid").lower()
        if style_key in ("solid", "-"):
            if radius > 0:
                draw.rounded_rectangle([x, y, x + w, y + h], radius=radius, fill=None, outline=color, width=width)
            else:
                draw.rectangle([x, y, x + w, y + h], fill=None, outline=color, width=width)
            return

        if style_key in ("dotted", ":"):
            pattern = (max(2, width), max(4, width * 2))
        elif style_key in ("dashdot", "-."):
            pattern = (10, 4, max(2, width), 4)
        else:  # dashed / --
            pattern = (8, 5)

        edges = [
            ((x, y), (x + w, y)),
            ((x + w, y), (x + w, y + h)),
            ((x + w, y + h), (x, y + h)),
            ((x, y + h), (x, y)),
        ]
        for (x1, y1), (x2, y2) in edges:
            dx, dy = x2 - x1, y2 - y1
            length = (dx * dx + dy * dy) ** 0.5
            if length <= 0:
                continue
            ux, uy = dx / length, dy / length
            pos = 0.0
            idx = 0
            while pos < length:
                seg_len = pattern[idx % len(pattern)]
                end_pos = min(length, pos + seg_len)
                if idx % 2 == 0:
                    sx, sy = x1 + ux * pos, y1 + uy * pos
                    ex, ey = x1 + ux * end_pos, y1 + uy * end_pos
                    draw.line([(sx, sy), (ex, ey)], fill=color, width=width)
                pos = end_pos
                idx += 1

    def _render_widget_card(
        self,
        master_img: Image.Image,
        draw: ImageDraw.ImageDraw,
        widget: WidgetConfig,
        palette: ThemePalette,
    ) -> None:
        """Отрисовка фоновой плашки виджета со скруглением, прозрачностью и стилем рамки."""
        style = widget.style or {}
        default_card = widget.widget_type != WidgetType.TEXT
        show_card = bool(style.get("show_card", default_card))
        bg_enabled = bool(style.get("show_bg", show_card))
        raw_bw = style.get("border_width", 1)
        border_enabled = bool(style.get("show_border", show_card and (raw_bw is None or int(raw_bw) > 0)))
        bg_opacity = float(style.get("bg_opacity", 1.0 if bg_enabled else 0.0))
        bg_opacity = max(0.0, min(1.0, bg_opacity))

        has_bg = bg_enabled and bg_opacity > 0.0
        border_width = max(0, int(raw_bw if raw_bw is not None else 1)) if border_enabled else 0
        has_border = border_enabled and border_width > 0

        if not has_bg and not has_border and not show_card:
            return

        x, y, w, h = widget.rect
        bg_color = style.get("bg_color", palette.bg_widget)
        border_color = style.get("border_color", palette.border_widget)
        border_style = str(style.get("border_style", "solid"))
        radius = int(style.get("corner_radius", 6))

        if has_bg:
            if bg_opacity < 0.999:
                patch = Image.new("RGBA", (max(1, w + 2), max(1, h + 2)), (0, 0, 0, 0))
                p_draw = ImageDraw.Draw(patch)
                rgba = self._parse_hex_rgba(bg_color, bg_opacity)
                if radius > 0:
                    p_draw.rounded_rectangle([0, 0, w, h], radius=radius, fill=rgba)
                else:
                    p_draw.rectangle([0, 0, w, h], fill=rgba)
                master_img.alpha_composite(patch, (x, y))
            else:
                if radius > 0:
                    draw.rounded_rectangle([x, y, x + w, y + h], radius=radius, fill=bg_color)
                else:
                    draw.rectangle([x, y, x + w, y + h], fill=bg_color)

        if has_border:
            self._draw_styled_border(draw, x, y, w, h, border_color, border_width, border_style, radius)

        if widget.title and widget.widget_type != WidgetType.TEXT:
            is_plot = widget.widget_type == WidgetType.PLOT
            is_math = widget.widget_type == WidgetType.MATH
            if is_math:
                title_sz = 11
                title_text = widget.title.upper()
                title_align = "center"
                title_color = palette.text_secondary
                title_y = y + 10
            elif is_plot:
                title_sz = int(widget.style.get("title_font_size", 18))
                title_text = widget.title
                title_align = widget.style.get("title_align", "center")
                title_color = palette.text_primary
                title_y = y + 12
            else:
                title_sz = int(widget.style.get("title_font_size", 15))
                title_text = widget.title
                title_align = widget.style.get("title_align", "left")
                title_color = palette.text_secondary
                title_y = y + 12

            font = self.get_font(size=title_sz, bold=True)
            bbox = draw.textbbox((0, 0), title_text, font=font)
            title_w = bbox[2] - bbox[0]
            if title_align == "center":
                title_x = x + (w - title_w) // 2
            elif title_align == "right":
                title_x = x + w - title_w - 16
            else:
                title_x = x + 16
            draw.text((title_x, title_y), title_text, fill=title_color, font=font)

    # -------------------------------------------------------------
    # Методы экспорта в файлы и системный буфер
    # -------------------------------------------------------------

    @staticmethod
    def decode_data_url(data_url: str) -> Image.Image:
        """Декодирует data:image/...;base64,... в RGBA PIL.Image."""
        if not data_url or "," not in data_url:
            raise ValueError("Некорректный формат data URL изображения")
        _, b64_payload = data_url.split(",", 1)
        raw_bytes = base64.b64decode(b64_payload)
        with Image.open(io.BytesIO(raw_bytes)) as opened:
            return opened.convert("RGBA")

    @staticmethod
    def save_image(
        img: Image.Image,
        output_path: str,
        format: Optional[str] = None,
        dpi: int = 150,
    ) -> str:
        """Сохраняет готовый PIL.Image в файл (PNG, JPEG, PDF)."""
        ext = os.path.splitext(output_path)[1].lower()
        if not format:
            format = (
                "PNG"
                if ext == ".png"
                else ("JPEG" if ext in (".jpg", ".jpeg") else ("PDF" if ext == ".pdf" else "PNG"))
            )

        fmt_upper = format.upper()
        if fmt_upper == "PDF":
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "RGBA":
                rgb_img.paste(img, mask=img.split()[3])
            else:
                rgb_img.paste(img)
            rgb_img.save(output_path, "PDF", resolution=dpi)
        elif fmt_upper in ("JPG", "JPEG"):
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "RGBA":
                rgb_img.paste(img, mask=img.split()[3])
            else:
                rgb_img.paste(img)
            rgb_img.save(output_path, "JPEG", quality=95)
        else:
            img.save(output_path, "PNG")

        logger.info("Изображение сохранено: %s (format=%s, size=%sx%s)", output_path, fmt_upper, img.width, img.height)
        return output_path

    def export_image_data_url(
        self,
        data_url: str,
        output_path: str,
        format: Optional[str] = None,
        dpi: int = 150,
    ) -> str:
        """Сохраняет WYSIWYG-снимок холста (data URL) в файл (PNG, JPEG, PDF)."""
        img = self.decode_data_url(data_url)
        return self.save_image(img, output_path, format=format, dpi=dpi)

    def copy_image_data_url_to_clipboard(self, data_url: str) -> bool:
        """Копирует WYSIWYG-снимок холста (data URL) в системный буфер обмена."""
        img = self.decode_data_url(data_url)
        ok = self._clipboard.copy_image(img)
        if not ok:
            logger.warning("Не удалось скопировать WYSIWYG-изображение в буфер обмена")
        return ok

    def export_to_file(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        output_path: str,
        format: Optional[str] = None,
        snapshots: Optional[Dict[str, ExportDataSnapshot]] = None,
    ) -> str:
        """Рендерит и сохраняет изображение в файл (PNG, JPEG, PDF)."""
        img = self.render(snapshot, template, snapshots=snapshots)
        return self.save_image(img, output_path, format=format, dpi=template.canvas.dpi)

    def export_to_bytes(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        format: str = "PNG",
        snapshots: Optional[Dict[str, ExportDataSnapshot]] = None,
    ) -> bytes:
        """Рендерит изображение в байты (in-memory buffer)."""
        img = self.render(snapshot, template, snapshots=snapshots)
        buf = io.BytesIO()
        if format.upper() in ("JPG", "JPEG"):
            rgb_img = Image.new("RGB", img.size, (255, 255, 255))
            rgb_img.paste(img, mask=img.split()[3])
            rgb_img.save(buf, "JPEG", quality=95)
        else:
            img.save(buf, "PNG")
        return buf.getvalue()

    def copy_to_clipboard(
        self,
        snapshot: ExportDataSnapshot,
        template: LayoutTemplate,
        snapshots: Optional[Dict[str, ExportDataSnapshot]] = None,
    ) -> bool:
        """Копирует готовое изображение в системный буфер обмена через ClipboardAdapter."""
        img = self.render(snapshot, template, snapshots=snapshots)
        ok = self._clipboard.copy_image(img)
        if not ok:
            logger.warning("Не удалось скопировать отрендеренное изображение в буфер обмена")
        return ok
