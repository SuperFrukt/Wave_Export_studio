"""
Цветовые схемы и палитры оформления для Export Studio.
"""

from dataclasses import dataclass
from typing import Dict
from export_studio.template_schema import ThemeMode


@dataclass(frozen=True)
class ThemePalette:
    name: str
    bg_canvas: str            # Фон всего листа
    bg_widget: str            # Фон карточки виджета
    border_widget: str        # Рамка карточки виджета
    text_primary: str         # Основной текст
    text_secondary: str       # Вторичный текст (подписи, даты)
    grid_color: str           # Сетка графика
    grid_alpha: float         # Прозрачность сетки
    plot_bg: str              # Фон области графика
    plot_spine: str           # Оси графика
    table_header_bg: str      # Фон шапки таблицы
    table_header_text: str    # Текст шапки таблицы
    table_row_alt: str        # Альтернативная полоса строки
    trace_colors: Dict[str, str] # Цвета каналов по умолчанию


THEMES: Dict[ThemeMode, ThemePalette] = {
    ThemeMode.DARK: ThemePalette(
        name="Темная (Dark Scope)",
        bg_canvas="#121214",
        bg_widget="#1A1A1E",
        border_widget="#2E2E36",
        text_primary="#E0E0E6",
        text_secondary="#8A8A99",
        grid_color="#33333F",
        grid_alpha=0.6,
        plot_bg="#0A0A0C",
        plot_spine="#444452",
        table_header_bg="#25252D",
        table_header_text="#00E5FF",
        table_row_alt="#16161A",
        trace_colors={
            "ch1": "#FFD700",       # Золотисто-желтый
            "ch2": "#00E5FF",       # Бирюзовый
            "fft_ch1": "#FF5252",   # Красный/коралловый
            "fft_ch2": "#69F0AE",   # Светло-зеленый
            "bode_mag": "#FF9100",  # Оранжевый
            "bode_phase": "#E040FB" # Пурпурный
        }
    ),
    ThemeMode.LIGHT: ThemePalette(
        name="Светлая (Clean Report)",
        bg_canvas="#F8F9FA",
        bg_widget="#FFFFFF",
        border_widget="#CBD5E1",
        text_primary="#0F172A",
        text_secondary="#334155",
        grid_color="#CBD5E1",
        grid_alpha=0.8,
        plot_bg="#FFFFFF",
        plot_spine="#64748B",
        table_header_bg="#E2E8F0",
        table_header_text="#0F172A",
        table_row_alt="#F8FAFC",
        trace_colors={
            "ch1": "#D97706",       # Темно-янтарный
            "ch2": "#0284C7",       # Синий
            "fft_ch1": "#DC2626",   # Красный
            "fft_ch2": "#059669",   # Зеленый
            "bode_mag": "#EA580C",  # Оранжевый
            "bode_phase": "#7C3AED" # Фиолетовый
        }
    ),
    ThemeMode.PRINT_BW: ThemePalette(
        name="Для печати (Print B&W)",
        bg_canvas="#FFFFFF",
        bg_widget="#FFFFFF",
        border_widget="#111111",
        text_primary="#000000",
        text_secondary="#333333",
        grid_color="#CCCCCC",
        grid_alpha=0.9,
        plot_bg="#FFFFFF",
        plot_spine="#000000",
        table_header_bg="#E0E0E0",
        table_header_text="#000000",
        table_row_alt="#F4F4F4",
        trace_colors={
            "ch1": "#000000",       # Сплошной черный
            "ch2": "#444444",       # Темно-серый
            "fft_ch1": "#222222",
            "fft_ch2": "#555555",
            "bode_mag": "#111111",
            "bode_phase": "#444444"
        }
    ),
    ThemeMode.BLUEPRINT: ThemePalette(
        name="Инженерный чертеж (Blueprint)",
        bg_canvas="#0D2040",
        bg_widget="#122A54",
        border_widget="#1E4582",
        text_primary="#E6F0FF",
        text_secondary="#8EB0E3",
        grid_color="#1F4788",
        grid_alpha=0.7,
        plot_bg="#08162E",
        plot_spine="#2A5BA8",
        table_header_bg="#17356A",
        table_header_text="#64B5F6",
        table_row_alt="#0F2448",
        trace_colors={
            "ch1": "#FFE082",
            "ch2": "#4DD0E1",
            "fft_ch1": "#FF8A80",
            "fft_ch2": "#B9F6CA",
            "bode_mag": "#FFD180",
            "bode_phase": "#EA80FC"
        }
    )
}


def get_theme_palette(mode: ThemeMode) -> ThemePalette:
    return THEMES.get(mode, THEMES[ThemeMode.DARK])
