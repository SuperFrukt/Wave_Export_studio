# 🎨 Export Studio

> **Независимый визуальный мастер компоновки, оформления и экспорта отчетов измерительных приборов и осциллограмм.**
>
> 📖 **[Полная инструкция пользователя (USER_GUIDE.md)](USER_GUIDE.md)** | 🧪 **[Тестовые снимки для ручной проверки](sample_snapshots/README.md)**

[![Python](https://img.shields.io/badge/Python-3.10%2B-blue.svg)](https://www.python.org/)
[![GUI](https://img.shields.io/badge/GUI-pywebview%20%7C%20Fabric.js-61DAFB.svg)](https://pywebview.flowrl.com/)
[![Math](https://img.shields.io/badge/Render-KaTeX%20%2B%20Matplotlib-orange.svg)](https://katex.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)]()

---

## 🌟 Основные возможности

* **Интерактивный WYSIWYG-редактор нового поколения (pywebview + Fabric.js):**
  * Векторный холст со свободным масштабированием (Zoom) к курсору мыши от 15% до 300% и плавным панорамированием (Pan колесиком мыши, СКМ или `Space + Drag`).
  * Полностью локальный автономный веб-движок (Offline-First, без CDN и внешних сетевых запросов).
  * «Умные» направляющие привязки (Smart Alignment Guides) и переключаемая сетка (Snap-to-Grid).
  * Групповые операции: множественное выделение рамкой/Shift, выравнивание группы (по левому/правому краю, центру, верху/низу), распределение, групповое перемещение, копирование и вставка (`Ctrl+C`, `Ctrl+V`, `Ctrl+D`).
  * Удобное контекстное меню правой кнопки мыши (ПКМ) и быстрые горячие клавиши, независимые от раскладки клавиатуры.

* **Богатый набор векторных виджетов:**
  * 📈 **Графики (Plot):** Осциллограммы во временной области, БПФ-спектры, АЧХ/ФЧХ, настраиваемые сетки, легенды, переключаемые **логарифмические шкалы** по X и Y (`log X`, `log Y`), ручное или автоматическое задание пределов с поддержкой инженерных приставок (мВ, В, мкс, мс, кГц, МГц), настройка фона области графика, а также быстрая пик-сохраняющая отрисовка больших массивов (**10M+ точек**, алгоритм **M4** с динамическим **LOD** при сужении диапазона).
  * 📐 **Интерактивные экранные курсоры:** Неограниченное число вертикальных (`X`) и горизонтальных (`Y`) курсоров с перетаскиванием прямо по графику, настройкой подписей со значениями на самом графике, автоматическим следованием при перемещении графика (включая групповой перенос) и точным вычислением $Y(X)$, $\Delta X$, $1/\Delta X$, $\Delta Y$ по полным данным / LOD-срезу.
  * 📝 **Текст (Text):** Динамические подстановки переменных (`{device.model}`, `{date}`, `{metric.vpp}`, `{session.operator}`), форматирование шрифтов, выравнивание, цвет и начертание.
  * 🧮 **Формулы LaTeX (Math):** Высококачественный мгновенный рендеринг математических формул физики и радиотехники через встроенный KaTeX с интерактивным предпросмотром (КНИ/THD, СКЗ/RMS, ОСШ/SNR, формулы Томсона).
  * 📊 **Таблицы параметров (Metrics Table):** Автоматическая сводная таблица измеренных характеристик сигнала с единицами СИ.
  * 📏 **Курсорные панели (Cursor Info):** Динамический виджет таблицы дельт и мгновенных значений, привязанный к выбранному графику.
  * 🖼 **Изображения и схемы (Image):** Вставка логотипов, фото исследуемого устройства (DUT) или принципиальных схем.

* **Цветовые темы и ГОСТ:**
  * 🌑 **Dark:** Фирменная тёмная неоновая тема цифрового осциллографа.
  * ☀️ **Light:** Светлая чистая тема для презентаций и отчетов.
  * 📄 **Print B&W (ГОСТ):** Контрастная монохромная схема для прямой печати на принтере по стандартам ЕСКД / ГОСТ.
  * 📐 **Blueprint:** Инженерный чертёжный синий стиль.

* **Мгновенный экспорт:**
  * Сохранение в файлы **PNG** высокого разрешения, **JPEG**, **PDF**.
  * **Копирование в буфер обмена Windows** в один клик (мгновенная вставка `Ctrl+V` в Telegram, Word, документацию).

* **Управление и история:**
  * Полный стек отмены и повтора действий (`Ctrl+Z`, `Ctrl+Y` / `Ctrl+Shift+Z`).
  * Точное позиционирование клавишами стрелок с привязкой к шагу сетки.
  * Блокировка виджетов от случайного сдвига (Lock).
  * Сохранение и загрузка шаблонов разметки в формате JSON.

* **Логирование и диагностика (100% Opt-In):**
  * Единый журнал событий Python и Web UI (`~/.export_studio/logs/export_studio.log` с ротацией + кольцевой буфер в памяти, перехват `window.error` / `unhandledrejection` и неперехваченных исключений Python).
  * Экспорт диагностических архивов (`.zip` или `.log`) с автоматической анонимизацией путей пользователя и токенов (массивы осциллограмм никогда не попадают в отчёт).
  * Добровольная отправка отчётов разработчику: сохранение `.zip`, копирование Markdown-отчёта, создание предзаполненного GitHub Issue и опциональная отправка на HTTP/HTTPS Webhook URL.

---

## 🚀 Установка и запуск

### Системные требования
* **Python 3.10+**
* **Windows 10/11:** среда выполнения Microsoft Edge WebView2 (встроена в современные версии Windows; при необходимости устанавливается с официального сайта Microsoft).
* **Linux:** `python3-webview` / WebKit2GTK (`libwebkit2gtk-4.1-dev` и `python3-gi` для `pywebview`).

### 1. Клонирование и установка зависимостей
```bash
git clone https://github.com/SuperFrukt/Wave_Eport_studio.git
cd export_studio

# Создание виртуального окружения
python -m venv .venv
```

Активация окружения:
```powershell
# Windows (PowerShell)
.\.venv\Scripts\Activate.ps1
```
```bash
# Linux / macOS
source .venv/bin/activate
```

Установка зависимостей:
```bash
# Вариант 1: через файл зависимостей
pip install -r requirements.txt

# Вариант 2: установка как пакет в editable-режиме (добавляет команду export-studio)
pip install -e .
```

### 2. Запуск студии
```bash
# Запуск с демонстрационным снимком
python -m export_studio

# Или через установленную консольную команду (после pip install -e .)
export-studio

# Запуск с открытием готового проекта .esproj
python -m export_studio sample_snapshots/05_donor_project.esproj

# Запуск в режиме отладки (DevTools)
python -m export_studio --debug
```

### 3. Сборка исполняемого файла (Windows)
```powershell
python -m pip install pyinstaller
python packaging/build_release.py
```
Скрипт генерирует иконку (при необходимости), собирает `dist/ExportStudio/ExportStudio.exe` (`onedir`), копирует руководство и примеры, запускает автоматическую самопроверку `--self-check` и упаковывает портативный архив `dist/ExportStudio-v0.2.0-win64.zip`.

---

## 🔌 Интеграция в сторонние проекты

Модуль спроектирован полностью независимым от конкретного типа измерительного прибора. Для интеграции в ваше приложение (осциллограф, анализатор, стенд) достаточно собрать снимок данных `ExportDataSnapshot` и вызвать функцию `open_export_studio`:

```python
import numpy as np
from export_studio import (
    open_export_studio,
    ExportDataSnapshot,
    TraceData,
    TraceType,
    MetricItem,
    DeviceMetadata,
    SessionMetadata
)

# 1. Формируем снимок измерений
snapshot = ExportDataSnapshot(
    device=DeviceMetadata(vendor="Hantek", model="DSO2D10", firmware="3.2.14"),
    session=SessionMetadata(title="Тест усилителя", operator="Инженер")
)

# 2. Добавляем форму сигнала
t = np.linspace(0, 0.002, 1000)
v = 2.5 * np.sin(2 * np.pi * 1000 * t)
snapshot.add_trace(TraceData(
    trace_id="ch1",
    name="Канал 1",
    trace_type=TraceType.TIME_DOMAIN,
    x_data=t,
    y_data=v,
    x_unit="с",
    y_unit="В"
))

# 3. Добавляем измеренные параметры
snapshot.add_metric(MetricItem(key="vpp", title="Размах Vpp", formatted_value="5.00 В"))
snapshot.add_metric(MetricItem(key="freq", title="Частота", formatted_value="1.00 кГц"))

# 4. Открываем окно мастера
studio_window = open_export_studio(snapshot=snapshot)
```

Также рендерер может работать в **headless-режиме** (без графического интерфейса) для автоматической пакетной генерации отчетов в консольных скриптах или CI/CD:
```python
from export_studio import StudioRenderer, get_preset

renderer = StudioRenderer()
template = get_preset("gost_print")
renderer.export_to_file(snapshot, template, "report.pdf", format="pdf")
```

---

## ⌨️ Горячие клавиши

| Сочетание клавиш | Действие |
| :--- | :--- |
| **`Ctrl + N`** / **`Ctrl + O`** | Новый проект / Открыть проект (`.esproj`) |
| **`Ctrl + S`** / **`Ctrl + Shift + S`** | Сохранить проект / Сохранить проект как... |
| **`Ctrl + Shift + P`** | Открыть палитру команд |
| **`Ctrl + G`** / **`Ctrl + Shift + G`** | Сгруппировать / Разгруппировать виджеты |
| **`Delete`** / **`Backspace`** | Удалить активный виджет или выделенную группу |
| **`Ctrl + C`** / **`Ctrl + V`** / **`Ctrl + D`** | Копировать / Вставить / Дублировать |
| **`Ctrl + Z`** / **`Ctrl + Y`** | Отменить / Повторить действие (Undo / Redo) |
| **`'`** (апостроф) | Показать / скрыть сетку |
| **`Колесико мыши`** | Масштабирование холста (Zoom к курсору) |
| **`СКМ`** / **`Пробел + ЛКМ`** | Панорамирование холста (Pan) |
| **`↑` `↓` `←` `→`** | Сдвинуть виджет на `1 px` (`Shift` — на шаг сетки) |
| **`Esc`** | Закрыть меню/окно, снять выделение |

---

## 🧪 Тестирование

Запуск полного набора модульных тестов:
```bash
python -m unittest discover tests -v
```

---

## 📂 Структура проекта

```text
export_studio/
├── .agents/                    # Инструкции и архитектурный контекст для AI-агентов
├── .gitignore                  # Исключения версионного контроля
├── AGENTS.md                   # Сводка правил и точек входа
├── LLM_GUIDE.md                # Краткая инструкция для LLM по Headless API
├── LICENSE                     # Лицензия MIT
├── pyproject.toml              # Конфигурация пакета и точка входа export-studio
├── README.md                   # Обзор проекта и установка
├── USER_GUIDE.md               # Подробное руководство пользователя
├── requirements.txt            # Список зависимостей Python
├── packaging/                  # Конфигурация релизной сборки Windows (build_release.py, .spec, .ico, version_info.txt)
├── sample_snapshots/           # Тестовые снимки (.json, .csv, .esproj) для ручной проверки
├── export_studio/              # Исходный код пакета
│   ├── dto.py                  # DTO-модели измерительного снимка (чистые данные)
│   ├── template_schema.py      # Схема JSON-шаблонов компоновки
│   ├── project.py              # Проекты .esproj (ZIP-контейнер) и история недавних проектов
│   ├── snapshot_io.py          # Импорт снимков из .esproj, .json и .csv/.tsv/.txt
│   ├── logging_setup.py        # Единое логирование Python + Web UI с ротацией и санитизацией
│   ├── diagnostics.py          # Сбор системной сводки, экспорт .zip/.log и отправка отчётов (Opt-In)
│   ├── __main__.py             # Точка входа автономного запуска
│   ├── engine/                 # Headless-движок рендеринга и пресеты
│   │   ├── decimation.py       # M4-децимация 10M+ точек, кэш статистик и O(log N) интерполяция
│   │   ├── renderer.py         # StudioRenderer (Pillow + Matplotlib Agg + WYSIWYG)
│   │   ├── widget_renderers.py # Модульные рендереры виджетов
│   │   ├── presets.py          # Готовые шаблоны оформления (Dark, Light, GOST, Spectrum)
│   │   ├── themes.py           # Цветовые палитры тем
│   │   ├── signal_scale.py     # Авто-пределы и парсер СИ-величин
│   │   ├── clipboard.py        # Буфер обмена Windows (DIB)
│   │   └── formatters.py       # Инженерное форматирование чисел в СИ
│   ├── gui/                    # Графический слой (pywebview)
│   │   ├── editor_window.py    # Главное окно редактора и инициализация webview
│   │   └── bridge.py           # Двусторонний мост pywebview.api (Python <-> JS)
│   └── web/                    # Локальный веб-интерфейс редактора (Offline-First)
│       ├── index.html          # Разметка IDE-оболочки и модальных окон
│       └── static/             # Локальные фронтенд-ресурсы
│           ├── app.js          # Инициализация, проекты, менеджер снимков, WYSIWYG-экспорт
│           ├── style.css       # Стили интерфейса
│           ├── js/             # Модули (core/ вкл. logger.js, canvas/, widgets/, ui/ вкл. diagnostics-modal.js, utils/ вкл. decimation.js)
│           ├── fabric.min.js   # Векторный движок Fabric.js
│           ├── katex.min.js    # Математический рендерер KaTeX
│           └── fonts/          # Локальные шрифты KaTeX
└── tests/                      # Модульные тесты unittest
```
