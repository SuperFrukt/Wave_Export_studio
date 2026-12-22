"""
Генератор фирменной мультиразмерной иконки Export Studio (packaging/export_studio.ico).
"""

from __future__ import annotations

import math
import os

from PIL import Image, ImageDraw


def build_icon_image(size: int = 256) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = int(size * 0.04)
    radius = int(size * 0.22)

    # Тёмный фон со скруглением и тонкой рамкой
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=radius,
        fill=(15, 23, 42, 255),
        outline=(56, 189, 248, 220),
        width=max(2, int(size * 0.03)),
    )

    # Тонкая осциллографическая сетка
    grid_color = (51, 65, 85, 160)
    inner_l = int(size * 0.14)
    inner_r = int(size * 0.86)
    inner_t = int(size * 0.18)
    inner_b = int(size * 0.82)
    gw = inner_r - inner_l
    gh = inner_b - inner_t
    grid_w = max(1, int(size * 0.012))

    for i in range(1, 4):
        gx = inner_l + int(gw * i / 4)
        gy = inner_t + int(gh * i / 4)
        draw.line([(gx, inner_t), (gx, inner_b)], fill=grid_color, width=grid_w)
        draw.line([(inner_l, gy), (inner_r, gy)], fill=grid_color, width=grid_w)

    # Основная синусоида с острым пиком (отражает M4 пик-сохраняющую отрисовку)
    pts = []
    steps = 120
    mid_y = inner_t + gh * 0.52
    for i in range(steps + 1):
        t = i / steps
        px = inner_l + t * gw
        wave = 0.28 * math.sin(2.0 * math.pi * 1.5 * t)
        # Выраженный импульсный пик около t = 0.62
        spike = 0.34 * math.exp(-((t - 0.62) / 0.045) ** 2)
        py = mid_y - (wave + spike) * gh
        pts.append((px, py))

    # Мягкое свечение + яркая неоновая линия
    draw.line(pts, fill=(0, 229, 255, 100), width=max(4, int(size * 0.09)), joint="curve")
    draw.line(pts, fill=(0, 229, 255, 255), width=max(2, int(size * 0.045)), joint="curve")

    # Золотой маркер на вершине пика
    peak_x, peak_y = min(pts, key=lambda p: p[1])
    dot_r = max(3, int(size * 0.065))
    draw.ellipse(
        [peak_x - dot_r, peak_y - dot_r, peak_x + dot_r, peak_y + dot_r],
        fill=(255, 215, 0, 255),
        outline=(15, 23, 42, 255),
        width=max(1, int(size * 0.015)),
    )

    return img


def generate_ico(output_path: str | None = None) -> str:
    if output_path is None:
        output_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "export_studio.ico")
    base = build_icon_image(256)
    sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    base.save(output_path, format="ICO", sizes=sizes)
    return output_path


if __name__ == "__main__":
    path = generate_ico()
    print(f"Generated icon: {path}")
