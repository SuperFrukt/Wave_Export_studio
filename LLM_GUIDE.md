# Краткая инструкция для LLM по работе с Export Studio

**Назначение:** `export_studio` — модуль для headless-рендеринга (PNG, JPEG, PDF) и интерактивного редактирования одностраничных измерительных отчётов и графиков (осциллограммы, спектры БПФ, АЧХ/ФЧХ, таблицы метрик, курсоры, формулы LaTeX).

---

## 1. Окружение и запуск

- **Python-интерпретатор:** `D:/_study/проект/export_studio/.venv/Scripts/python.exe`
- **Запуск GUI-редактора:**
  - пустой/демо-режим: `python -m export_studio`
  - открыть проект: `python -m export_studio path/to/project.esproj`
- **Проверка тестов после любых правок:**
  ```powershell
  & "D:/_study/проект/export_studio/.venv/Scripts/python.exe" -m unittest discover tests -v
  ```

---

## 2. Основные классы и модули (Headless API)

1. **Данные измерений** (`export_studio/dto.py`):
   - `ExportDataSnapshot` — снимок с каналами (`traces: Dict[str, TraceData]`), метриками (`metrics: Dict[str, MetricItem]`), курсорами (`cursors: Dict[str, CursorItem]`), метаданными (`DeviceMetadata`, `SessionMetadata`) и изображениями (`images`).

2. **Импорт/экспорт данных** (`export_studio/snapshot_io.py`):
   - `load_snapshots_from_file(file_path)` — загружает снимки из `.csv` / `.tsv` / `.txt`, полного или упрощённого `.json`, либо `.esproj` (возвращает `List[Tuple[str, ExportDataSnapshot]]`).
   - `save_snapshot_to_json(snapshot, file_path)` — сохраняет снимок в JSON.

3. **Шаблон и виджеты** (`export_studio/template_schema.py`, `export_studio/engine/presets.py`):
   - Пресеты: `create_standard_scope_preset()`, `create_scope_and_spectrum_preset()`, `create_gost_print_preset()` (светлая тема ГОСТ), `get_preset(preset_id)`.
   - Свои макеты: `LayoutTemplate` с `CanvasConfig(width, height, theme=ThemeMode.LIGHT | DARK | PRINT_BW | BLUEPRINT)` и списком `WidgetConfig(widget_id, widget_type, rect=(x, y, w, h), z_order, title, style, binding)`.
   - Поддерживаемые `WidgetType`: `PLOT`, `TEXT`, `MATH`, `IMAGE`, `METRICS_TABLE`, `CURSOR_INFO`, `SHAPE`.

4. **Ключевые поля `style` и `binding`**:
   - **Общие (`style`, работают для всех виджетов):** `show_bg`, `bg_color`, `bg_opacity` (`0.0..1.0`), `show_border`, `border_color`, `border_width`, `border_style` (`"solid"`, `"dashed"`, `"dotted"`, `"dashdot"`), `corner_radius`.
   - **`PLOT`:**
     - `binding`: `trace_ids`, `log_x`, `log_y`, `auto_x`, `auto_y`, `xmin`, `xmax`, `ymin`, `ymax`, `show_grid`, `show_legend`, `show_labels`, `cursors`, `show_cursor_labels`, `cursor_font_size`, `cursor_label_y`.
     - `style`: `plot_bg`, `axis_font_size`, `title_font_size`, `title_align`, `axis_bold`.
   - **`TEXT`:**
     - `binding.template_string` (плейсхолдеры `{device.model}`, `{session.operator}`, `{timestamp}` и т.д.).
     - `style`: `font_size`, `text_color`, `font_weight`, `alignment`.
   - **`MATH`:** `binding.latex` / `style.formula`, `style.font_size`, `style.color`.
   - **`METRICS_TABLE`:** `binding.fields` (ключи метрик или переменных).

5. **Большие массивы данных (10M+ точек)** (`export_studio/engine/decimation.py`):
   - `decimate_trace_m4()` — пик-сохраняющая M4-децимация (First–Min–Max–Last на пиксельную колонку) с `O(log N)` срезкой окна `x_min..x_max`, поддержкой `log_x`/`log_y`, `NaN`/`Inf`-разрывов и немонотонных `XY`-кривых; при узком зуме возвращает 100% исходных точек без прореживания.
   - `compute_trace_stats()` (с LRU-кэшем) и `interpolate_trace_y()` (`O(log N)` без копирования в `float64`) используются в `PlotWidgetRenderer`, `CursorInfoWidgetRenderer` и `StudioBridgeApi` (`get_trace_lod`, `get_trace_y_at_x`).

6. **Рендеринг в файл** (`export_studio/engine/renderer.py`):
   ```python
   from export_studio.engine.renderer import StudioRenderer
   from export_studio.engine.presets import create_gost_print_preset
   from export_studio.snapshot_io import load_snapshots_from_file

   _, snapshot = load_snapshots_from_file("data.csv")[0]
   template = create_gost_print_preset()
   renderer = StudioRenderer()
   renderer.export_to_file(snapshot, template, "report.pdf")  # или .png / .jpg
   ```

7. **Сохранение самодостаточного проекта `.esproj`** (`export_studio/project.py`):
   - Сохранить: `ProjectBundle(template=template, snapshots={"snap_1": snapshot}, active_snapshot_id="snap_1").save_to_file("report.esproj")`
   - Загрузить: `ProjectBundle.load_from_file("report.esproj")`

8. **Логирование и диагностика** (`export_studio/logging_setup.py`, `export_studio/diagnostics.py`):
   - `setup_logging(log_dir=None, debug=False, install_excepthook=False, console=False)` — ротация в `~/.export_studio/logs/export_studio.log` (переопределяется `EXPORT_STUDIO_LOG_DIR`) + кольцевой буфер в памяти; `shutdown_logging()` закрывает файловые хендлеры (важно в тестах на Windows).
   - `export_diagnostics_bundle(output_path, anonymize=True, include_logs=True, include_template=False, ...)` — экспорт `.zip`/`.log` без измерительных массивов.
   - Каналы добровольной отправки: `build_github_issue_url`, `open_github_issue_in_browser`, `build_mailto_url`, `send_report_to_endpoint` (настройка по умолчанию через `~/.export_studio/diagnostics_config.json` или `EXPORT_STUDIO_REPORT_URL`).

---

## 3. Важные ограничения при разработке

- Веб-интерфейс (`export_studio/web/`) работает **без сборщика и без ES Modules** (`type="module"` запрещён; используется общий неймспейс `window.ExportStudio` и локальные вендорные библиотеки).
- Для многостраничных текстовых отчётов (Word/ГОСТ) `StudioRenderer` используется как генератор PNG-иллюстраций высокого разрешения с последующей вставкой в `.docx`.
