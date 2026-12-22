# Export Studio — Инструкции для AI-агентов

Добро пожаловать в проект **Export Studio**!

Подробное описание архитектуры, схемы данных и ключевых инженерных решений находится в:
👉 **[`.agents/PROJECT_CONTEXT.md`](.agents/PROJECT_CONTEXT.md)**
👉 **[`.agents/rules/agent_rules.md`](.agents/rules/agent_rules.md)**

---

## ⚡ Экспресс-сводка для новых сессий

### 1. Архитектурная иерархия
* [`export_studio/__main__.py`](export_studio/__main__.py): Точка входа для автономного запуска студии (`python -m export_studio`, `--debug`, либо `python -m export_studio path/to/project.esproj`).
* [`export_studio/dto.py`](export_studio/dto.py): Слой DTO (чистые структуры данных `ExportDataSnapshot`, `TraceData`, `CursorItem`, `MetricItem`, `DeviceMetadata`, `SessionMetadata`). Полная изоляция от GUI и железа.
* [`export_studio/template_schema.py`](export_studio/template_schema.py): Декларативная схема шаблонов оформления (`LayoutTemplate`, `WidgetConfig`, `CanvasConfig`, `WidgetType`, `ThemeMode`), сериализуемых в JSON.
* [`export_studio/project.py`](export_studio/project.py): Формат самодостаточных проектов `.esproj` (`ProjectBundle` ZIP-архив с макетом, всеми снимками, состоянием редактора и миниатюрой) и история недавних проектов `RecentProjectsStore`.
* [`export_studio/snapshot_io.py`](export_studio/snapshot_io.py): Импорт/экспорт измерительных снимков (`.esproj`, полный и упрощённый `.json`, `.csv`/`.tsv`/`.txt`).
* [`export_studio/logging_setup.py`](export_studio/logging_setup.py): Единая подсистема логирования Python + Web UI (`RotatingFileHandler` в `~/.export_studio/logs/export_studio.log`, кольцевой буфер `RingBufferHandler`, `sanitize_text`, опциональные `excepthook`).
* [`export_studio/diagnostics.py`](export_studio/diagnostics.py): Сбор системной информации, экспорт диагностических архивов (`.zip`/`.log`) и добровольная отправка отчётов разработчику (GitHub Issue, `mailto:`, HTTP/HTTPS endpoint).
* [`export_studio/engine/decimation.py`](export_studio/engine/decimation.py): Пик-сохраняющая M4-децимация (`decimate_trace_m4`), кэшируемая статистика (`compute_trace_stats`), быстрая интерполяция (`interpolate_trace_y`) и безопасная сериализация JSON (`array_to_json_list`) для массивов 10M+ точек.
* [`export_studio/engine/renderer.py`](export_studio/engine/renderer.py): Headless-движок рендеринга `StudioRenderer` (Pillow + Matplotlib Agg + Mathtext + сохранение WYSIWYG-снимков холста в PNG/JPEG/PDF и буфер обмена Windows).
* [`export_studio/engine/themes.py`](export_studio/engine/themes.py) & [`export_studio/engine/presets.py`](export_studio/engine/presets.py): Цветовые темы (Dark, Light, Print B&W, Blueprint) и базовые пресеты шаблонов.
* [`export_studio/gui/bridge.py`](export_studio/gui/bridge.py): Архитектурный двусторонний мост `StudioBridgeApi` между Python и JavaScript (`pywebview.api`) с M4-обзором и динамическим LOD для больших кривых (`get_trace_lod`, `get_trace_y_at_x`), а также API логирования и диагностики (`log_client_event`, `get_recent_logs`, `clear_log_buffer`, `get_diagnostics_info`, `export_logs`, `open_logs_folder`, `build_bug_report`, `open_github_issue`, `send_bug_report`).
* [`export_studio/gui/editor_window.py`](export_studio/gui/editor_window.py): Точка входа графического редактора `ExportStudioWindow` и `open_export_studio()` с запуском нативного окна через `pywebview` (с fallback на Tkinter).
* [`export_studio/web/`](export_studio/web/): Автономный локальный веб-интерфейс студии (Offline-First, без внешних CDN):
  * `index.html` и `static/style.css`: разметка и стили студии;
  * `static/app.js` и `static/js/`: модульная логика холста Fabric.js и IDE-оболочки (`core/state.js`, `core/logger.js`, `core/commands.js`, `utils/si-math.js`, `utils/decimation.js`, `canvas/viewport.js`, `canvas/interactions.js`, `widgets/common.js`, `widgets/plot.js`, `widgets/cursors.js`, `ui/diagnostics-modal.js`, `ui/menubar.js`, `ui/toolbar.js`, `ui/command-palette.js`, `ui/workbench.js`, `ui/group-selection.js`, `ui/inspector.js`, `ui/events.js`, `ui/panels/layers-panel.js`, `ui/panels/snapshot-panel.js`) через общий неймспейс `window.ExportStudio` (без сборщика и ES Modules для совместимости с `file://`);
  * `static/fabric.min.js`, `static/katex.min.js`, `static/katex.min.css`, `static/fonts/`: локальные вендорные библиотеки.
* [`packaging/`](packaging/): Конфигурация релизной сборки Windows (`export_studio.spec` для PyInstaller `onedir`, `generate_icon.py` / `export_studio.ico`, `version_info.txt`, `build_release.py` с автоматическим `--self-check` и упаковкой `.zip`).
* [`sample_snapshots/`](sample_snapshots/): Набор тестовых снимков и проектов (`.json`, `.csv`, `.esproj`) для ручной проверки.
* [`tests/`](tests/): Набор модульных тестов `unittest` (всегда держим в 100% рабочем состоянии).

### 2. Главные правила работы
1. **НЕ ДЕЛАТЬ КОММИТЫ БЕЗ ЯВНОГО УКАЗАНИЯ:** Любые `git commit` выполняются только по прямому запросу пользователя.
2. **КОММИТЫ СТРОГО НА РУССКОМ:** Все сообщения коммитов оформлять исключительно на русском языке (допускаются префиксы вида `feat:`, `fix:`, `refactor:` с русским описанием).
3. **ВИРТУАЛЬНОЕ ОКРУЖЕНИЕ:** Запуск Python строго через:
   `& "D:/_study/проект/export_studio/.venv/Scripts/python.exe"`
4. **ТЕСТИРОВАНИЕ:** Перед завершением любой задачи проверять:
   `& "D:/_study/проект/export_studio/.venv/Scripts/python.exe" -m unittest discover tests -v`
