"""
Высокопроизводительная пик-сохраняющая децимация (M4) и статистика кривых.

Чистый NumPy-модуль без зависимостей от GUI, Matplotlib и Pillow.
Алгоритм M4 (First–Min–Max–Last на пиксельную колонку) математически гарантирует
сохранение всех пиков, провалов, одиночных выбросов и фронтов сигнала при
отрисовке массивов из 10M+ точек.
"""

from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass
import logging
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

logger = logging.getLogger(__name__)


_STATS_CACHE_MAX = 64
_stats_cache: OrderedDict[Tuple[Any, ...], "TraceStats"] = OrderedDict()


def _finite_or_none(value: Optional[float]) -> Optional[float]:
    if value is None:
        return None
    fval = float(value)
    return fval if np.isfinite(fval) else None


@dataclass(frozen=True)
class TraceStats:
    """Предвычисленные границы и свойства монотонности кривой."""

    points_count: int
    xmin: Optional[float]
    xmax: Optional[float]
    ymin: Optional[float]
    ymax: Optional[float]
    pos_xmin: Optional[float]
    pos_xmax: Optional[float]
    pos_ymin: Optional[float]
    pos_ymax: Optional[float]
    is_monotonic_x: bool
    is_descending_x: bool
    has_nonfinite: bool

    def to_dict(self) -> Dict[str, Any]:
        """Сериализация в JSON-совместимый словарь (неконечные значения → None)."""
        return {
            "points_count": self.points_count,
            "xmin": _finite_or_none(self.xmin),
            "xmax": _finite_or_none(self.xmax),
            "ymin": _finite_or_none(self.ymin),
            "ymax": _finite_or_none(self.ymax),
            "pos_xmin": _finite_or_none(self.pos_xmin),
            "pos_xmax": _finite_or_none(self.pos_xmax),
            "pos_ymin": _finite_or_none(self.pos_ymin),
            "pos_ymax": _finite_or_none(self.pos_ymax),
            "is_monotonic_x": self.is_monotonic_x,
            "is_descending_x": self.is_descending_x,
            "has_nonfinite": self.has_nonfinite,
        }


@dataclass
class DecimationResult:
    """Результат M4-децимации кривой."""

    x: np.ndarray
    y: np.ndarray
    total_points: int
    window_points: int
    is_decimated: bool
    stats: TraceStats


def clear_stats_cache() -> None:
    """Очищает кэш статистик кривых."""
    _stats_cache.clear()


def _make_cache_key(x: np.ndarray, y: np.ndarray) -> Optional[Tuple[Any, ...]]:
    try:
        x_ptr = int(x.__array_interface__["data"][0])
        y_ptr = int(y.__array_interface__["data"][0])
    except Exception:
        return None
    n = len(x)
    if n == 0:
        return ("empty", x_ptr, y_ptr)
    idxs = (0, n // 4, n // 2, (3 * n) // 4, n - 1)
    # Используем raw bytes/repr значений, чтобы NaN также корректно участвовал в ключе
    xs = tuple(float(x[i]) for i in idxs)
    ys = tuple(float(y[i]) for i in idxs)
    xs_key = tuple(v if np.isfinite(v) else ("nan" if np.isnan(v) else ("inf" if v > 0 else "-inf")) for v in xs)
    ys_key = tuple(v if np.isfinite(v) else ("nan" if np.isnan(v) else ("inf" if v > 0 else "-inf")) for v in ys)
    return (
        x_ptr,
        y_ptr,
        n,
        len(y),
        str(x.dtype),
        str(y.dtype),
        x.strides,
        y.strides,
        xs_key,
        ys_key,
    )


def _positive_bounds_from_array(arr: np.ndarray, arr_min: Optional[float], arr_max: Optional[float]) -> Tuple[Optional[float], Optional[float]]:
    if arr_min is None or arr_max is None:
        return None, None
    if arr_min > 0.0:
        return arr_min, arr_max
    if arr_max <= 0.0:
        return None, None
    pos = arr[arr > 0.0]
    if pos.size == 0:
        return None, None
    return float(pos.min()), float(pos.max())


def compute_trace_stats(x_data: np.ndarray, y_data: np.ndarray, use_cache: bool = True) -> TraceStats:
    """
    Вычисляет границы, положительные границы (для log-шкал), монотонность X
    и наличие NaN/Inf без лишнего копирования массивов.
    """
    x = np.asarray(x_data)
    y = np.asarray(y_data)
    n = min(int(x.shape[0]) if x.ndim >= 1 else 0, int(y.shape[0]) if y.ndim >= 1 else 0)
    if n == 0:
        return TraceStats(
            points_count=0,
            xmin=None,
            xmax=None,
            ymin=None,
            ymax=None,
            pos_xmin=None,
            pos_xmax=None,
            pos_ymin=None,
            pos_ymax=None,
            is_monotonic_x=True,
            is_descending_x=False,
            has_nonfinite=False,
        )

    if x.shape[0] != n:
        x = x[:n]
    if y.shape[0] != n:
        y = y[:n]

    cache_key = _make_cache_key(x, y) if use_cache else None
    if cache_key is not None and cache_key in _stats_cache:
        _stats_cache.move_to_end(cache_key)
        return _stats_cache[cache_key]

    x_fin_all = bool(np.isfinite(x).all())
    y_fin_all = bool(np.isfinite(y).all())
    has_nonfinite = not (x_fin_all and y_fin_all)

    is_monotonic_x = False
    is_descending_x = False

    if x_fin_all:
        if n == 1:
            is_monotonic_x = True
            is_descending_x = False
        elif bool(np.all(x[:-1] <= x[1:])):
            is_monotonic_x = True
            is_descending_x = False
        elif float(x[0]) >= float(x[-1]) and bool(np.all(x[:-1] >= x[1:])):
            is_monotonic_x = True
            is_descending_x = True

    # Границы по X
    if x_fin_all:
        if is_monotonic_x:
            if is_descending_x:
                xmin = float(x[-1])
                xmax = float(x[0])
                x_asc = x[::-1]
            else:
                xmin = float(x[0])
                xmax = float(x[-1])
                x_asc = x
            if xmin > 0.0:
                pos_xmin, pos_xmax = xmin, xmax
            elif xmax <= 0.0:
                pos_xmin, pos_xmax = None, None
            else:
                pos_idx = int(np.searchsorted(x_asc, 0.0, side="right"))
                if pos_idx < n:
                    pos_xmin, pos_xmax = float(x_asc[pos_idx]), float(x_asc[-1])
                else:
                    pos_xmin, pos_xmax = None, None
        else:
            xmin = float(x.min())
            xmax = float(x.max())
            pos_xmin, pos_xmax = _positive_bounds_from_array(x, xmin, xmax)
    else:
        fx = x[np.isfinite(x)]
        if fx.size > 0:
            xmin = float(fx.min())
            xmax = float(fx.max())
            pos_xmin, pos_xmax = _positive_bounds_from_array(fx, xmin, xmax)
        else:
            xmin = xmax = pos_xmin = pos_xmax = None

    # Границы по Y
    if y_fin_all:
        ymin = float(y.min())
        ymax = float(y.max())
        pos_ymin, pos_ymax = _positive_bounds_from_array(y, ymin, ymax)
    else:
        fy = y[np.isfinite(y)]
        if fy.size > 0:
            ymin = float(fy.min())
            ymax = float(fy.max())
            pos_ymin, pos_ymax = _positive_bounds_from_array(fy, ymin, ymax)
        else:
            ymin = ymax = pos_ymin = pos_ymax = None

    stats = TraceStats(
        points_count=n,
        xmin=xmin,
        xmax=xmax,
        ymin=ymin,
        ymax=ymax,
        pos_xmin=pos_xmin,
        pos_xmax=pos_xmax,
        pos_ymin=pos_ymin,
        pos_ymax=pos_ymax,
        is_monotonic_x=is_monotonic_x,
        is_descending_x=is_descending_x,
        has_nonfinite=has_nonfinite,
    )

    if cache_key is not None:
        _stats_cache[cache_key] = stats
        _stats_cache.move_to_end(cache_key)
        while len(_stats_cache) > _STATS_CACHE_MAX:
            _stats_cache.popitem(last=False)

    return stats


def _ordered_unique_4(a: int, b: int, c: int, d: int) -> List[int]:
    """Возвращает индексы [a, b, c, d] в неубывающем порядке без дубликатов (a <= b,c <= d)."""
    m1 = b if b <= c else c
    m2 = c if b <= c else b
    out = [a]
    if m1 != out[-1]:
        out.append(m1)
    if m2 != out[-1]:
        out.append(m2)
    if d != out[-1]:
        out.append(d)
    return out


def _append_nan(out_x: List[float], out_y: List[float], has_prev_nan: bool) -> bool:
    if not has_prev_nan:
        out_x.append(float("nan"))
        out_y.append(float("nan"))
    return True


def _emit_valid_segment_m4(
    seg_x: np.ndarray,
    seg_y: np.ndarray,
    out_x: List[float],
    out_y: List[float],
) -> None:
    """Добавляет M4-точки гарантированно валидного непустого сегмента."""
    cnt = int(seg_y.shape[0])
    if cnt <= 0:
        return
    if cnt <= 4:
        for i in range(cnt):
            out_x.append(float(seg_x[i]))
            out_y.append(float(seg_y[i]))
        return
    imin = int(np.argmin(seg_y))
    imax = int(np.argmax(seg_y))
    for i in _ordered_unique_4(0, imin, imax, cnt - 1):
        out_x.append(float(seg_x[i]))
        out_y.append(float(seg_y[i]))


def _emit_mixed_bucket_m4(
    seg_x: np.ndarray,
    seg_y: np.ndarray,
    valid: np.ndarray,
    out_x: List[float],
    out_y: List[float],
    last_is_nan: bool,
) -> bool:
    """
    Обрабатывает бакет со смешанными валидными и невалидными (NaN/Inf/<=0 для log) точками.
    Гарантирует сохранение пиков и провалов И сохраняет NaN-разрыв.
    """
    if not bool(valid.any()):
        return _append_nan(out_x, out_y, last_is_nan)

    bad_indices = np.flatnonzero(~valid)
    cnt = int(seg_y.shape[0])

    # Если немного невалидных прогонов — разбиваем бакет на непрерывные валидные сегменты
    # с сохранением M4 каждого сегмента и NaN-разрывов между ними.
    if bad_indices.size <= 32:
        pos = 0
        for b_idx in bad_indices:
            bi = int(b_idx)
            if bi > pos:
                _emit_valid_segment_m4(seg_x[pos:bi], seg_y[pos:bi], out_x, out_y)
                last_is_nan = False
            last_is_nan = _append_nan(out_x, out_y, last_is_nan)
            pos = bi + 1
        if pos < cnt:
            _emit_valid_segment_m4(seg_x[pos:cnt], seg_y[pos:cnt], out_x, out_y)
            last_is_nan = False
        return last_is_nan

    # Если очень много разрывов внутри одной пиксельной колонки — сохраняем общие M4 валидных точек
    # и маркер NaN (в начале/в конце в зависимости от позиции).
    if not bool(valid[0]):
        last_is_nan = _append_nan(out_x, out_y, last_is_nan)

    v_pos = np.flatnonzero(valid)
    vy = seg_y[v_pos]
    vf = int(v_pos[0])
    vl = int(v_pos[-1])
    vmin = int(v_pos[int(np.argmin(vy))])
    vmax = int(v_pos[int(np.argmax(vy))])
    for i in _ordered_unique_4(vf, vmin, vmax, vl):
        out_x.append(float(seg_x[i]))
        out_y.append(float(seg_y[i]))
    last_is_nan = False

    if not bool(valid[-1]):
        last_is_nan = _append_nan(out_x, out_y, last_is_nan)
    elif bad_indices.size > 0:
        last_is_nan = _append_nan(out_x, out_y, last_is_nan)

    return last_is_nan


def _decimate_uniform_m4(
    x_vis: np.ndarray,
    y_vis: np.ndarray,
    target_buckets: int,
) -> Tuple[np.ndarray, np.ndarray]:
    """Векторизованный быстрый путь M4 для равномерного конечного X/Y (~5 мс на 10M точек)."""
    m = int(x_vis.shape[0])
    B = max(1, min(target_buckets, m // 4))
    step = m // B
    n_trim = B * step

    y2 = y_vis[:n_trim].reshape(B, step)
    offsets = np.arange(B, dtype=np.int64) * step
    i_first = offsets
    i_last = offsets + (step - 1)
    i_min = offsets + np.argmin(y2, axis=1)
    i_max = offsets + np.argmax(y2, axis=1)
    i_mid1 = np.minimum(i_min, i_max)
    i_mid2 = np.maximum(i_min, i_max)

    packed = np.stack((i_first, i_mid1, i_mid2, i_last), axis=1).ravel()
    keep = np.empty(packed.shape[0], dtype=bool)
    keep[0] = True
    keep[1:] = packed[1:] != packed[:-1]
    u_idx = packed[keep]

    tail_len = m - n_trim
    if tail_len > 0:
        if tail_len <= 4:
            tail_idx = np.arange(n_trim, m, dtype=np.int64)
        else:
            t_seg = y_vis[n_trim:m]
            t_min = n_trim + int(np.argmin(t_seg))
            t_max = n_trim + int(np.argmax(t_seg))
            tail_idx = np.array(_ordered_unique_4(n_trim, t_min, t_max, m - 1), dtype=np.int64)
        u_idx = np.concatenate((u_idx, tail_idx))

    return x_vis[u_idx], y_vis[u_idx]


def _decimate_nonmonotonic(
    x: np.ndarray,
    y: np.ndarray,
    target_buckets: int,
    stats: TraceStats,
    log_x: bool,
    log_y: bool,
) -> DecimationResult:
    """
    Децимация немонотонных кривых (XY / Лиссажу / неотсортированный X) по индексным блокам:
    сохраняет до 6 точек в каждом блоке (first, min_y, max_y, min_x, max_x, last).
    """
    n = int(x.shape[0])
    B = max(1, int(target_buckets))
    has_bad = stats.has_nonfinite or log_x or log_y

    if n <= 6 * B:
        if not has_bad:
            return DecimationResult(x=x, y=y, total_points=n, window_points=n, is_decimated=False, stats=stats)
        valid = np.isfinite(x) & np.isfinite(y)
        if log_x:
            valid &= x > 0.0
        if log_y:
            valid &= y > 0.0
        if bool(valid.all()):
            return DecimationResult(x=x, y=y, total_points=n, window_points=n, is_decimated=False, stats=stats)
        out_dtype_x = x.dtype if np.issubdtype(x.dtype, np.floating) else np.float64
        out_dtype_y = y.dtype if np.issubdtype(y.dtype, np.floating) else np.float64
        x_out = np.where(valid, x, np.nan).astype(out_dtype_x, copy=False)
        y_out = np.where(valid, y, np.nan).astype(out_dtype_y, copy=False)
        return DecimationResult(x=x_out, y=y_out, total_points=n, window_points=n, is_decimated=False, stats=stats)

    step = n // B
    n_trim = B * step

    if not has_bad:
        x2 = x[:n_trim].reshape(B, step)
        y2 = y[:n_trim].reshape(B, step)
        offsets = np.arange(B, dtype=np.int64) * step
        cands = np.stack(
            (
                offsets,
                offsets + np.argmin(y2, axis=1),
                offsets + np.argmax(y2, axis=1),
                offsets + np.argmin(x2, axis=1),
                offsets + np.argmax(x2, axis=1),
                offsets + (step - 1),
            ),
            axis=1,
        )
        cands.sort(axis=1)
        packed = cands.ravel()
        keep = np.empty(packed.shape[0], dtype=bool)
        keep[0] = True
        keep[1:] = packed[1:] != packed[:-1]
        u_idx = packed[keep]

        if n_trim < n:
            if n - n_trim <= 6:
                tail_idx = np.arange(n_trim, n, dtype=np.int64)
            else:
                sx = x[n_trim:n]
                sy = y[n_trim:n]
                raw = sorted({
                    n_trim,
                    n_trim + int(np.argmin(sy)),
                    n_trim + int(np.argmax(sy)),
                    n_trim + int(np.argmin(sx)),
                    n_trim + int(np.argmax(sx)),
                    n - 1,
                })
                tail_idx = np.array(raw, dtype=np.int64)
            u_idx = np.concatenate((u_idx, tail_idx))

        return DecimationResult(
            x=x[u_idx],
            y=y[u_idx],
            total_points=n,
            window_points=n,
            is_decimated=True,
            stats=stats,
        )

    out_x: List[float] = []
    out_y: List[float] = []
    last_is_nan = False

    for b in range(B):
        s = b * step
        e = n if b == B - 1 else (b + 1) * step
        sx = x[s:e]
        sy = y[s:e]
        valid = np.isfinite(sx) & np.isfinite(sy)
        if log_x:
            valid &= sx > 0.0
        if log_y:
            valid &= sy > 0.0

        if not bool(valid.any()):
            last_is_nan = _append_nan(out_x, out_y, last_is_nan)
            continue

        if bool(valid.all()):
            cnt = e - s
            if cnt <= 6:
                for i in range(cnt):
                    out_x.append(float(sx[i]))
                    out_y.append(float(sy[i]))
            else:
                raw = sorted({
                    0,
                    int(np.argmin(sy)),
                    int(np.argmax(sy)),
                    int(np.argmin(sx)),
                    int(np.argmax(sx)),
                    cnt - 1,
                })
                for i in raw:
                    out_x.append(float(sx[i]))
                    out_y.append(float(sy[i]))
            last_is_nan = False
        else:
            if not bool(valid[0]):
                last_is_nan = _append_nan(out_x, out_y, last_is_nan)
            v_pos = np.flatnonzero(valid)
            vx = sx[v_pos]
            vy = sy[v_pos]
            raw = sorted({
                int(v_pos[0]),
                int(v_pos[int(np.argmin(vy))]),
                int(v_pos[int(np.argmax(vy))]),
                int(v_pos[int(np.argmin(vx))]),
                int(v_pos[int(np.argmax(vx))]),
                int(v_pos[-1]),
            })
            for i in raw:
                out_x.append(float(sx[i]))
                out_y.append(float(sy[i]))
            last_is_nan = False
            if not bool(valid[-1]):
                last_is_nan = _append_nan(out_x, out_y, last_is_nan)

    out_dtype_x = x.dtype if np.issubdtype(x.dtype, np.floating) else np.float64
    out_dtype_y = y.dtype if np.issubdtype(y.dtype, np.floating) else np.float64
    return DecimationResult(
        x=np.asarray(out_x, dtype=out_dtype_x),
        y=np.asarray(out_y, dtype=out_dtype_y),
        total_points=n,
        window_points=n,
        is_decimated=True,
        stats=stats,
    )


def decimate_trace_m4(
    x_data: np.ndarray,
    y_data: np.ndarray,
    target_buckets: int = 2000,
    x_min: Optional[float] = None,
    x_max: Optional[float] = None,
    log_x: bool = False,
    log_y: bool = False,
) -> DecimationResult:
    """
    Пик-сохраняющая децимация кривой по алгоритму M4 (First–Min–Max–Last per bucket).

    Параметры:
      target_buckets: целевое число пиксельных колонок (обычно 1.5 * ширина_графика_px).
      x_min, x_max: видимый диапазон по оси X (для O(log N) viewport-срезки).
      log_x, log_y: логарифмические шкалы (автоматическое отсечение <= 0 и geomspace).
    """
    x = np.asarray(x_data)
    y = np.asarray(y_data)
    n = min(int(x.shape[0]) if x.ndim >= 1 else 0, int(y.shape[0]) if y.ndim >= 1 else 0)
    B = max(1, int(target_buckets))

    if n == 0:
        stats = compute_trace_stats(x[:0], y[:0])
        return DecimationResult(x=x[:0], y=y[:0], total_points=0, window_points=0, is_decimated=False, stats=stats)

    if x.shape[0] != n:
        x = x[:n]
    if y.shape[0] != n:
        y = y[:n]

    stats = compute_trace_stats(x, y)

    if n == 1:
        x_ok = bool(np.isfinite(x[0])) and (not log_x or float(x[0]) > 0.0)
        y_ok = bool(np.isfinite(y[0])) and (not log_y or float(y[0]) > 0.0)
        if x_ok and y_ok:
            return DecimationResult(x=x, y=y, total_points=1, window_points=1, is_decimated=False, stats=stats)
        return DecimationResult(x=x[:0], y=y[:0], total_points=1, window_points=0, is_decimated=False, stats=stats)

    if n >= 100_000 and logger.isEnabledFor(logging.DEBUG):
        logger.debug(
            "M4-децимация большого массива: n=%s, buckets=%s, xmin=%s, xmax=%s, log_x=%s, log_y=%s",
            n, B, x_min, x_max, log_x, log_y,
        )

    if not stats.is_monotonic_x:
        return _decimate_nonmonotonic(x, y, B, stats, log_x=log_x, log_y=log_y)

    # Zero-copy разворот для монотонно убывающего X
    if stats.is_descending_x:
        x_work = x[::-1]
        y_work = y[::-1]
    else:
        x_work = x
        y_work = y

    # O(log N) отсечение неположительного X для log_x
    base_start = int(np.searchsorted(x_work, 0.0, side="right")) if log_x else 0
    if base_start >= n:
        return DecimationResult(x=x_work[:0], y=y_work[:0], total_points=n, window_points=0, is_decimated=False, stats=stats)

    start = base_start
    end = n

    if x_min is not None and np.isfinite(x_min):
        xmin_f = float(x_min)
        if not log_x or xmin_f > 0.0:
            s_idx = int(np.searchsorted(x_work, xmin_f, side="left")) - 1
            start = max(base_start, s_idx)

    if x_max is not None and np.isfinite(x_max):
        xmax_f = float(x_max)
        if log_x and xmax_f <= 0.0:
            return DecimationResult(x=x_work[:0], y=y_work[:0], total_points=n, window_points=0, is_decimated=False, stats=stats)
        e_idx = int(np.searchsorted(x_work, xmax_f, side="right")) + 1
        end = min(n, e_idx)

    if start >= end:
        return DecimationResult(x=x_work[:0], y=y_work[:0], total_points=n, window_points=0, is_decimated=False, stats=stats)

    x_vis = x_work[start:end]
    y_vis = y_work[start:end]
    m = int(x_vis.shape[0])

    has_bad_y = stats.has_nonfinite or log_y

    # Если точек в видимом окне немного — возвращаем без децимации
    if m <= 4 * B:
        if has_bad_y:
            valid_y = np.isfinite(y_vis)
            if log_y:
                valid_y &= y_vis > 0.0
            if not bool(valid_y.all()):
                out_dtype_y = y_vis.dtype if np.issubdtype(y_vis.dtype, np.floating) else np.float64
                y_clean = np.where(valid_y, y_vis, np.nan).astype(out_dtype_y, copy=False)
                return DecimationResult(
                    x=x_vis, y=y_clean, total_points=n, window_points=m, is_decimated=False, stats=stats
                )
        return DecimationResult(x=x_vis, y=y_vis, total_points=n, window_points=m, is_decimated=False, stats=stats)

    # Определяем эффективные границы бакетов
    lo = float(x_vis[0])
    hi = float(x_vis[-1])
    if x_min is not None and np.isfinite(x_min) and (not log_x or float(x_min) > 0.0):
        lo = max(lo, float(x_min))
    if x_max is not None and np.isfinite(x_max):
        hi = min(hi, float(x_max))
    if hi < lo:
        lo = float(x_vis[0])
        hi = float(x_vis[-1])

    # Вертикальный сегмент с постоянным X
    if lo == hi:
        out_x: List[float] = []
        out_y: List[float] = []
        if has_bad_y:
            valid = np.isfinite(y_vis) & np.isfinite(x_vis)
            if log_y:
                valid &= y_vis > 0.0
            _emit_mixed_bucket_m4(x_vis, y_vis, valid, out_x, out_y, False)
        else:
            _emit_valid_segment_m4(x_vis, y_vis, out_x, out_y)
        out_dtype_x = x_vis.dtype if np.issubdtype(x_vis.dtype, np.floating) else np.float64
        out_dtype_y = y_vis.dtype if np.issubdtype(y_vis.dtype, np.floating) else np.float64
        return DecimationResult(
            x=np.asarray(out_x, dtype=out_dtype_x),
            y=np.asarray(out_y, dtype=out_dtype_y),
            total_points=n,
            window_points=m,
            is_decimated=True,
            stats=stats,
        )

    bin_edges = np.geomspace(lo, hi, B + 1) if log_x else np.linspace(lo, hi, B + 1)
    idx_edges = np.searchsorted(x_vis, bin_edges)
    idx_edges[0] = 0
    idx_edges[-1] = m

    # Векторизованный быстрый путь для равномерного конечного X/Y
    if not log_x and not stats.has_nonfinite and (not log_y or (stats.ymin is not None and stats.ymin > 0.0)):
        counts = np.diff(idx_edges)
        c_min = int(counts.min())
        c_max = int(counts.max())
        if c_min > 0 and (c_max - c_min) <= 1:
            ux, uy = _decimate_uniform_m4(x_vis, y_vis, B)
            return DecimationResult(
                x=ux,
                y=uy,
                total_points=n,
                window_points=m,
                is_decimated=True,
                stats=stats,
            )

    # Общий точный путь: неравномерный X, log_x, log_y или NaN/Inf
    if not has_bad_y:
        out_idx: List[int] = []
        for b in range(B):
            s = int(idx_edges[b])
            e = int(idx_edges[b + 1])
            cnt = e - s
            if cnt <= 0:
                continue
            if cnt <= 4:
                out_idx.extend(range(s, e))
            else:
                seg = y_vis[s:e]
                imin = s + int(np.argmin(seg))
                imax = s + int(np.argmax(seg))
                out_idx.extend(_ordered_unique_4(s, imin, imax, e - 1))
        idx_arr = np.asarray(out_idx, dtype=np.int64)
        return DecimationResult(
            x=x_vis[idx_arr],
            y=y_vis[idx_arr],
            total_points=n,
            window_points=m,
            is_decimated=True,
            stats=stats,
        )

    out_x_list: List[float] = []
    out_y_list: List[float] = []
    last_is_nan = False

    for b in range(B):
        s = int(idx_edges[b])
        e = int(idx_edges[b + 1])
        cnt = e - s
        if cnt <= 0:
            continue
        seg_x = x_vis[s:e]
        seg_y = y_vis[s:e]
        valid = np.isfinite(seg_y)
        if log_y:
            valid &= seg_y > 0.0
        if bool(valid.all()):
            _emit_valid_segment_m4(seg_x, seg_y, out_x_list, out_y_list)
            last_is_nan = False
        else:
            last_is_nan = _emit_mixed_bucket_m4(seg_x, seg_y, valid, out_x_list, out_y_list, last_is_nan)

    out_dtype_x = x_vis.dtype if np.issubdtype(x_vis.dtype, np.floating) else np.float64
    out_dtype_y = y_vis.dtype if np.issubdtype(y_vis.dtype, np.floating) else np.float64
    return DecimationResult(
        x=np.asarray(out_x_list, dtype=out_dtype_x),
        y=np.asarray(out_y_list, dtype=out_dtype_y),
        total_points=n,
        window_points=m,
        is_decimated=True,
        stats=stats,
    )


def interpolate_trace_y(x_data: np.ndarray, y_data: np.ndarray, x_target: float) -> Optional[float]:
    """
    Быстрая линейная интерполяция Y(x_target) за O(log N) для монотонного X
    без копирования 10M float32-массива в float64 (как это делает np.interp).
    """
    x = np.asarray(x_data)
    y = np.asarray(y_data)
    n = min(int(x.shape[0]) if x.ndim >= 1 else 0, int(y.shape[0]) if y.ndim >= 1 else 0)
    if n == 0 or not np.isfinite(x_target):
        return None
    if x.shape[0] != n:
        x = x[:n]
    if y.shape[0] != n:
        y = y[:n]
    if n == 1:
        val = float(y[0])
        return val if np.isfinite(val) else None

    stats = compute_trace_stats(x, y)
    if not stats.is_monotonic_x:
        # Fallback для немонотонного X
        order = np.argsort(np.nan_to_num(x, nan=np.inf))
        xs = x[order]
        ys = y[order]
        fin = np.isfinite(xs) & np.isfinite(ys)
        if not bool(fin.any()):
            return None
        return float(np.interp(x_target, xs[fin], ys[fin]))

    x_asc = x[::-1] if stats.is_descending_x else x
    y_asc = y[::-1] if stats.is_descending_x else y

    target = float(x_target)
    if target <= float(x_asc[0]):
        v0 = float(y_asc[0])
        return v0 if np.isfinite(v0) else None
    if target >= float(x_asc[-1]):
        vn = float(y_asc[-1])
        return vn if np.isfinite(vn) else None

    idx = int(np.searchsorted(x_asc, target, side="left"))
    if idx <= 0:
        v0 = float(y_asc[0])
        return v0 if np.isfinite(v0) else None
    if idx >= n:
        vn = float(y_asc[-1])
        return vn if np.isfinite(vn) else None

    x0 = float(x_asc[idx - 1])
    x1 = float(x_asc[idx])
    y0 = float(y_asc[idx - 1])
    y1 = float(y_asc[idx])

    if x1 == target and np.isfinite(y1):
        return y1
    if x0 == target and np.isfinite(y0):
        return y0

    if not np.isfinite(y0) or not np.isfinite(y1):
        # Ищем ближайшие конечные точки слева и справа
        li = idx - 1
        while li >= 0 and not np.isfinite(y_asc[li]):
            li -= 1
        ri = idx
        while ri < n and not np.isfinite(y_asc[ri]):
            ri += 1
        if li >= 0 and ri < n:
            x0, x1 = float(x_asc[li]), float(x_asc[ri])
            y0, y1 = float(y_asc[li]), float(y_asc[ri])
        elif li >= 0:
            return float(y_asc[li])
        elif ri < n:
            return float(y_asc[ri])
        else:
            return None

    dx = x1 - x0
    if dx == 0.0:
        return y0
    t = (target - x0) / dx
    res = y0 + t * (y1 - y0)
    return float(res) if np.isfinite(res) else None


def array_to_json_list(arr: np.ndarray) -> List[Optional[float]]:
    """
    Конвертирует NumPy-массив в Python list, безопасно заменяя NaN/Inf на None
    для строгого JSON (allow_nan=False).
    """
    a = np.asarray(arr)
    if a.size == 0:
        return []
    if np.issubdtype(a.dtype, np.floating) and not bool(np.isfinite(a).all()):
        fin = np.isfinite(a)
        py_list = a.tolist()
        bad_indices = np.flatnonzero(~fin)
        for bi in bad_indices:
            py_list[int(bi)] = None
        return py_list
    return a.tolist()
