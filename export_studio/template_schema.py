"""
Схема и структуры данных шаблонов компоновки (Layout Templates) для Export Studio.

Шаблон описывает визуальное оформление листа/холста, состав виджетов,
их координаты, геометрию, визуальные стили и привязки к данным из ExportDataSnapshot.
"""

from __future__ import annotations
from dataclasses import dataclass, field, asdict
from enum import Enum
import json
from typing import Any, Dict, List, Optional, Tuple, Union


class ThemeMode(str, Enum):
    """Цветовая тема холста и графиков."""
    DARK = "dark"              # Темная тема осциллографа (черный/темно-серый фон)
    LIGHT = "light"            # Светлая тема для отчетов и презентаций
    PRINT_BW = "print_bw"      # Черно-белая схема для печати на принтере
    BLUEPRINT = "blueprint"    # Синий инженерный чертеж


class WidgetType(str, Enum):
    """Типы виджетов, размещаемых на холсте."""
    PLOT = "plot"                    # График (осциллограмма, БПФ спектр, АЧХ/ФЧХ)
    TEXT = "text"                    # Текстовый блок с плейсхолдерами {metric.vpp}
    MATH = "math"                    # Формула LaTeX / Mathtext
    IMAGE = "image"                  # Картинка (логотип, фото DUT, схема)
    METRICS_TABLE = "metrics_table"  # Сводная таблица параметров сигнала
    CURSOR_INFO = "cursor_info"      # Панель курсорных измерений (X1, X2, dX, dY)
    SHAPE = "shape"                  # Разделительная рамка, прямоугольник, плашка


@dataclass
class PlotCursorSpec:
    """Типизированная конфигурация курсоров на графике."""
    mode: str = "OFF"
    source: Optional[str] = None
    x1: float = 0.0
    x2: float = 0.0
    y1: float = 0.0
    y2: float = 0.0
    color: str = "#00FFFF"
    line_style: str = "--"
    line_width: float = 1.2

    @classmethod
    def from_dict(cls, d: Optional[Dict[str, Any]]) -> PlotCursorSpec:
        d = d or {}
        return cls(
            mode=str(d.get("mode", "OFF")),
            source=d.get("source"),
            x1=float(d.get("x1", 0.0)),
            x2=float(d.get("x2", 0.0)),
            y1=float(d.get("y1", 0.0)),
            y2=float(d.get("y2", 0.0)),
            color=str(d.get("color", "#00FFFF")),
            line_style=str(d.get("line_style", "--")),
            line_width=float(d.get("line_width", 1.2)),
        )


@dataclass
class PlotSpec:
    """Типизированная спецификация виджета графика."""
    trace_ids: List[str] = field(default_factory=list)
    show_grid: bool = True
    grid_style: str = "--"
    log_x: bool = False
    log_y: bool = False
    auto_x: bool = True
    auto_y: bool = True
    xmin: Optional[float] = None
    xmax: Optional[float] = None
    ymin: Optional[float] = None
    ymax: Optional[float] = None
    show_labels: bool = True
    show_legend: bool = False
    show_cursors: bool = True
    show_cursor_labels: bool = False
    cursor_font_size: int = 9
    cursor_label_y: float = 0.96
    cursors: PlotCursorSpec = field(default_factory=PlotCursorSpec)

    @classmethod
    def from_binding(cls, binding: Dict[str, Any]) -> PlotSpec:
        trace_ids = list(binding.get("trace_ids", []))
        if not trace_ids and "trace_id" in binding:
            trace_ids = [binding["trace_id"]]

        def _opt_float(val: Any) -> Optional[float]:
            if val is None:
                return None
            try:
                return float(val)
            except (TypeError, ValueError):
                return None

        return cls(
            trace_ids=trace_ids,
            show_grid=bool(binding.get("show_grid", True)),
            grid_style=str(binding.get("grid_style", "--")),
            log_x=bool(binding.get("log_x", False)),
            log_y=bool(binding.get("log_y", False)),
            auto_x=bool(binding.get("auto_x", True)),
            auto_y=bool(binding.get("auto_y", True)),
            xmin=_opt_float(binding.get("xmin")),
            xmax=_opt_float(binding.get("xmax")),
            ymin=_opt_float(binding.get("ymin")),
            ymax=_opt_float(binding.get("ymax")),
            show_labels=bool(binding.get("show_labels", True)),
            show_legend=bool(binding.get("show_legend", False)),
            show_cursors=bool(binding.get("show_cursors", True)),
            show_cursor_labels=bool(binding.get("show_cursor_labels", False)),
            cursor_font_size=max(6, min(36, int(binding.get("cursor_font_size", 9) or 9))),
            cursor_label_y=max(0.05, min(1.0, float(binding.get("cursor_label_y", 0.96) if binding.get("cursor_label_y") is not None else 0.96))),
            cursors=PlotCursorSpec.from_dict(binding.get("cursors")),
        )


@dataclass
class TextSpec:
    """Типизированная спецификация текстового виджета."""
    template_string: str = "Текст"

    @classmethod
    def from_binding(cls, binding: Dict[str, Any], fallback_title: str = "") -> TextSpec:
        return cls(template_string=str(binding.get("template_string", fallback_title or "Текст")))


@dataclass
class MathSpec:
    """Типизированная спецификация формулы LaTeX."""
    latex: str = r"f(x) = \sin(2\pi f t)"

    @classmethod
    def from_binding(cls, binding: Dict[str, Any]) -> MathSpec:
        return cls(latex=str(binding.get("latex", r"f(x) = \sin(2\pi f t)")))


@dataclass
class ImageSpec:
    """Типизированная спецификация изображения."""
    image_id: Optional[str] = None
    path: Optional[str] = None
    scale_mode: str = "fit"

    @classmethod
    def from_binding(cls, binding: Dict[str, Any]) -> ImageSpec:
        return cls(
            image_id=binding.get("image_id"),
            path=binding.get("path"),
            scale_mode=str(binding.get("scale_mode", "fit")),
        )


@dataclass
class MetricsTableSpec:
    """Типизированная спецификация таблицы метрик."""
    fields: List[str] = field(default_factory=list)

    @classmethod
    def from_binding(cls, binding: Dict[str, Any]) -> MetricsTableSpec:
        return cls(fields=list(binding.get("fields", [])))


@dataclass
class CursorInfoSpec:
    """Типизированная спецификация карточки курсорных измерений."""
    plot_id: Optional[str] = None
    show_x: bool = True
    show_y: bool = True

    @classmethod
    def from_binding(cls, binding: Dict[str, Any]) -> CursorInfoSpec:
        return cls(
            plot_id=binding.get("plot_id"),
            show_x=bool(binding.get("show_x", True)),
            show_y=bool(binding.get("show_y", True)),
        )


@dataclass
class ShapeSpec:
    """Типизированная спецификация декоративной фигуры."""
    shape: str = "separator_h"

    @classmethod
    def from_binding(cls, binding: Dict[str, Any]) -> ShapeSpec:
        return cls(shape=str(binding.get("shape", "separator_h")))


WidgetSpec = Union[
    PlotSpec,
    TextSpec,
    MathSpec,
    ImageSpec,
    MetricsTableSpec,
    CursorInfoSpec,
    ShapeSpec,
]


@dataclass
class CanvasConfig:
    """Параметры рабочего листа/холста экспорта."""
    width: int = 1920                          # Ширина холста в пикселях
    height: int = 1080                         # Высота холста в пикселях
    dpi: int = 150                             # Разрешение при экспорте (150-300 DPI)
    theme: ThemeMode = ThemeMode.DARK          # Цветовая тема
    background_color: str = "#121212"          # HEX цвет фона
    grid_snap: bool = True                     # Привязка к координатной сетке редактора
    grid_size: int = 20                        # Шаг сетки редактора (пиксели)
    margin: Tuple[int, int, int, int] = (20, 20, 20, 20) # Отступы (L, T, R, B)

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["theme"] = self.theme.value
        return d

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> CanvasConfig:
        theme = ThemeMode(d.get("theme", ThemeMode.DARK.value))
        return cls(
            width=int(d.get("width", 1920)),
            height=int(d.get("height", 1080)),
            dpi=int(d.get("dpi", 150)),
            theme=theme,
            background_color=d.get("background_color", "#121212"),
            grid_snap=bool(d.get("grid_snap", True)),
            grid_size=int(d.get("grid_size", 20)),
            margin=tuple(d.get("margin", (20, 20, 20, 20))),
        )


@dataclass
class WidgetConfig:
    """Конфигурация одного виджета на холсте."""
    widget_id: str                             # Уникальный ID ("main_plot", "logo_img", "thd_formula")
    widget_type: WidgetType                    # Тип виджета
    rect: Tuple[int, int, int, int]            # [x, y, width, height] в пикселях
    z_order: int = 0                           # Порядок наложения (0 = нижний)
    visible: bool = True                       # Видимость
    title: str = ""                            # Заголовок рамки виджета (если нужен)
    locked: bool = False                       # Защита от перемещения и изменения размеров
    group_id: Optional[str] = None             # ID логической группы виджетов
    style: Dict[str, Any] = field(default_factory=dict) # Стили (шрифт, цвета, рамка, паддинг)
    binding: Dict[str, Any] = field(default_factory=dict) # Настройки привязки к данным

    def __post_init__(self) -> None:
        if len(self.rect) != 4:
            raise ValueError(f"Widget '{self.widget_id}' rect должен содержать 4 элемента (x, y, w, h), получено: {self.rect}")
        self.rect = (int(self.rect[0]), int(self.rect[1]), int(self.rect[2]), int(self.rect[3]))

    def get_spec(self) -> WidgetSpec:
        """Возвращает типизированную спецификацию виджета из словаря binding."""
        if self.widget_type == WidgetType.PLOT:
            return PlotSpec.from_binding(self.binding)
        if self.widget_type == WidgetType.TEXT:
            return TextSpec.from_binding(self.binding, fallback_title=self.title)
        if self.widget_type == WidgetType.MATH:
            return MathSpec.from_binding(self.binding)
        if self.widget_type == WidgetType.IMAGE:
            return ImageSpec.from_binding(self.binding)
        if self.widget_type == WidgetType.METRICS_TABLE:
            return MetricsTableSpec.from_binding(self.binding)
        if self.widget_type == WidgetType.CURSOR_INFO:
            return CursorInfoSpec.from_binding(self.binding)
        if self.widget_type == WidgetType.SHAPE:
            return ShapeSpec.from_binding(self.binding)
        raise ValueError(f"Неподдерживаемый тип виджета: {self.widget_type}")

    def to_dict(self) -> Dict[str, Any]:
        return {
            "widget_id": self.widget_id,
            "widget_type": self.widget_type.value,
            "rect": list(self.rect),
            "z_order": self.z_order,
            "visible": self.visible,
            "locked": self.locked,
            "group_id": self.group_id,
            "title": self.title,
            "style": self.style,
            "binding": self.binding,
        }

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> WidgetConfig:
        return cls(
            widget_id=d["widget_id"],
            widget_type=WidgetType(d["widget_type"]),
            rect=tuple(d["rect"]),
            z_order=int(d.get("z_order", 0)),
            visible=bool(d.get("visible", True)),
            locked=bool(d.get("locked", False)),
            group_id=d.get("group_id"),
            title=d.get("title", ""),
            style=d.get("style", {}),
            binding=d.get("binding", {}),
        )


@dataclass
class LayoutTemplate:
    """
    Полный шаблон оформления и расположения виджетов.
    Может сохраняться в отдельный .json файл и переиспользоваться.
    """
    template_id: str = "default_template"
    name: str = "Стандартный шаблон отчета"
    description: str = "Осциллограмма по центру, спектр снизу, метрики справа"
    author: str = ""
    canvas: CanvasConfig = field(default_factory=CanvasConfig)
    widgets: List[WidgetConfig] = field(default_factory=list)

    def add_widget(self, widget: WidgetConfig) -> LayoutTemplate:
        self.widgets.append(widget)
        # Сортируем по z_order
        self.widgets.sort(key=lambda w: w.z_order)
        return self

    def find_widget(self, widget_id: str) -> Optional[WidgetConfig]:
        for w in self.widgets:
            if w.widget_id == widget_id:
                return w
        return None

    def remove_widget(self, widget_id: str) -> bool:
        initial_len = len(self.widgets)
        self.widgets = [w for w in self.widgets if w.widget_id != widget_id]
        return len(self.widgets) < initial_len

    def to_dict(self) -> Dict[str, Any]:
        return {
            "template_id": self.template_id,
            "name": self.name,
            "description": self.description,
            "author": self.author,
            "canvas": self.canvas.to_dict(),
            "widgets": [w.to_dict() for w in self.widgets],
        }

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> LayoutTemplate:
        template = cls(
            template_id=d.get("template_id", "custom_template"),
            name=d.get("name", "Без названия"),
            description=d.get("description", ""),
            author=d.get("author", ""),
            canvas=CanvasConfig.from_dict(d.get("canvas", {})),
        )
        template.widgets = [WidgetConfig.from_dict(w) for w in d.get("widgets", [])]
        return template

    def to_json(self, indent: int = 2) -> str:
        return json.dumps(self.to_dict(), indent=indent, ensure_ascii=False)

    @classmethod
    def from_json(cls, json_str: str) -> LayoutTemplate:
        return cls.from_dict(json.loads(json_str))
