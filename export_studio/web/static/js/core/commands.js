/**
 * Export Studio — Единый реестр команд (Command Registry)
 * Источник правды для тулбаров, горячих клавиш, контекстного меню и Command Palette.
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});

  const registry = new Map();
  const listeners = new Set();

  /**
   * Регистрирует команду в реестре.
   * @param {Object} cmd
   * @param {string} cmd.id - Уникальный идентификатор (например, 'edit.undo')
   * @param {string} cmd.label - Отображаемое название
   * @param {string} [cmd.icon] - Иконка (emoji/текст/символ)
   * @param {string} [cmd.group] - Группа ('widgets', 'edit', 'align', 'view', 'file', 'export')
   * @param {string} [cmd.shortcut] - Подсказка горячей клавиши
   * @param {string} [cmd.type] - 'button' | 'toggle'
   * @param {string} [cmd.variant] - CSS-модификатор ('primary', 'accent', 'teal', 'outline', 'danger', 'secondary', 'icon')
   * @param {Function} cmd.run - Обработчик выполнения
   * @param {Function} [cmd.isEnabled] - () => boolean
   * @param {Function} [cmd.isActive] - () => boolean
   */
  function register(cmd) {
    if (!cmd || !cmd.id) {
      throw new Error('Command must have an id');
    }
    const normalized = {
      type: 'button',
      variant: 'icon',
      group: 'general',
      icon: '',
      label: cmd.id,
      shortcut: '',
      isEnabled: () => true,
      isActive: () => false,
      ...cmd,
    };
    registry.set(normalized.id, normalized);
    return normalized;
  }

  function registerMany(list) {
    if (!Array.isArray(list)) return;
    list.forEach(register);
  }

  function get(id) {
    return registry.get(id) || null;
  }

  function getAll() {
    return Array.from(registry.values());
  }

  function getByGroup(group) {
    return getAll().filter((c) => c.group === group);
  }

  function execute(id, ...args) {
    const cmd = registry.get(id);
    if (!cmd) return false;
    if (typeof cmd.isEnabled === 'function' && !cmd.isEnabled()) {
      return false;
    }
    if (typeof cmd.run === 'function') {
      cmd.run(...args);
      refreshStates();
      return true;
    }
    return false;
  }

  function subscribe(fn) {
    if (typeof fn === 'function') {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
    return () => {};
  }

  function refreshStates() {
    listeners.forEach((fn) => {
      try {
        fn();
      } catch (err) {
        console.error('Ошибка в слушателе команд:', err);
      }
    });
  }

  /**
   * Регистрирует стандартный набор команд Export Studio.
   * Вызывается после инициализации модулей.
   */
  function registerDefaultCommands() {
    const state = ES.state || {};
    const hasActiveWidget = () => {
      const obj = state.canvas?.getActiveObject?.();
      return Boolean(obj && !obj.isPlotCursor);
    };
    const isUnlockedActive = () => {
      const obj = state.canvas?.getActiveObject?.();
      return Boolean(obj && !obj.isPlotCursor && !obj.widgetConfig?.locked);
    };

    registerMany([
      // ── Виджеты ──
      {
        id: 'widget.add.plot',
        label: '+ График',
        title: 'Добавить блок графика',
        group: 'widgets',
        variant: 'secondary',
        run: () => ES.addWidget?.('plot'),
      },
      {
        id: 'widget.add.text',
        label: '+ Текст',
        title: 'Добавить текстовый блок с автопереносом',
        group: 'widgets',
        variant: 'secondary',
        run: () => ES.addWidget?.('text'),
      },
      {
        id: 'widget.add.math',
        label: '+ Формула',
        title: 'Добавить математическую формулу LaTeX',
        group: 'widgets',
        variant: 'secondary',
        run: () => ES.addWidget?.('math'),
      },
      {
        id: 'widget.add.metrics_table',
        label: '+ Таблица',
        title: 'Добавить таблицу параметров и метаданных',
        group: 'widgets',
        variant: 'secondary',
        run: () => ES.addWidget?.('metrics_table'),
      },
      {
        id: 'widget.add.cursor_info',
        label: '+ Курсоры',
        title: 'Добавить плашку измерений курсоров',
        group: 'widgets',
        variant: 'secondary',
        run: () => ES.addWidget?.('cursor_info'),
      },

      // ── История и правка ──
      {
        id: 'edit.undo',
        icon: '↩',
        label: 'Отменить',
        title: 'Отмена действия',
        shortcut: 'Ctrl+Z',
        group: 'history',
        variant: 'icon',
        isEnabled: () => (state.undoStack?.length || 0) > 1,
        run: () => ES.undo?.(),
      },
      {
        id: 'edit.redo',
        icon: '↪',
        label: 'Повторить',
        title: 'Повтор действия',
        shortcut: 'Ctrl+Y',
        group: 'history',
        variant: 'icon',
        isEnabled: () => (state.redoStack?.length || 0) > 0,
        run: () => ES.redo?.(),
      },
      {
        id: 'edit.copy',
        icon: '📋',
        label: 'Копировать',
        title: 'Копировать виджет',
        shortcut: 'Ctrl+C',
        group: 'clipboard',
        variant: 'icon',
        isEnabled: hasActiveWidget,
        run: () => ES.interactions?.copySelected?.(),
      },
      {
        id: 'edit.paste',
        icon: '📥',
        label: 'Вставить',
        title: 'Вставить виджет',
        shortcut: 'Ctrl+V',
        group: 'clipboard',
        variant: 'icon',
        isEnabled: () => Boolean(state.clipboard),
        run: () => ES.interactions?.paste?.(),
      },
      {
        id: 'edit.duplicate',
        icon: '📑',
        label: 'Дублировать',
        title: 'Дублировать виджет',
        shortcut: 'Ctrl+D',
        group: 'clipboard',
        variant: 'icon',
        isEnabled: hasActiveWidget,
        run: () => ES.interactions?.duplicateSelected?.(),
      },
      {
        id: 'edit.group',
        icon: '📦',
        label: 'Сгруппировать',
        title: 'Сгруппировать выделенные виджеты',
        shortcut: 'Ctrl+G',
        group: 'clipboard',
        variant: 'icon',
        isEnabled: () => {
          const obj = state.canvas?.getActiveObject?.();
          return Boolean(obj && obj.type === 'activeSelection' && obj.getObjects().length >= 2);
        },
        run: () => ES.interactions?.groupSelected?.(),
      },
      {
        id: 'edit.ungroup',
        icon: '📭',
        label: 'Разгруппировать',
        title: 'Разгруппировать виджеты',
        shortcut: 'Ctrl+Shift+G',
        group: 'clipboard',
        variant: 'icon',
        isEnabled: () => {
          const obj = state.canvas?.getActiveObject?.();
          if (!obj) return false;
          if (obj.type === 'activeSelection') {
            return obj.getObjects().some((o) => Boolean(o.widgetConfig?.group_id));
          }
          return Boolean(obj.widgetConfig?.group_id);
        },
        run: () => ES.interactions?.ungroupSelected?.(),
      },
      {
        id: 'edit.lock',
        icon: '🔓',
        label: 'Блокировка',
        title: 'Заблокировать/разблокировать виджет',
        shortcut: 'Lock',
        group: 'clipboard',
        type: 'toggle',
        variant: 'icon',
        isEnabled: hasActiveWidget,
        isActive: () => Boolean(state.canvas?.getActiveObject?.()?.widgetConfig?.locked),
        run: () => ES.interactions?.toggleLockSelectedWidget?.(),
      },
      {
        id: 'edit.delete',
        icon: '🗑',
        label: 'Удалить',
        title: 'Удалить выбранный виджет',
        shortcut: 'Delete',
        group: 'danger',
        variant: 'danger',
        isEnabled: hasActiveWidget,
        run: () => ES.deleteSelectedWidget?.(),
      },

      // ── Вид и сетка ──
      {
        id: 'view.grid',
        icon: '⊞',
        label: 'Сетка',
        title: 'Показать/скрыть сетку',
        shortcut: "Ctrl+'",
        group: 'grid',
        type: 'toggle',
        variant: 'icon',
        isActive: () => Boolean(state.showGrid),
        run: () => ES.viewport?.toggleGridDisplay?.(),
      },
      {
        id: 'view.snap',
        icon: '🧲',
        label: 'Привязка',
        title: 'Привязка к сетке (Snap)',
        group: 'grid',
        type: 'toggle',
        variant: 'icon',
        isActive: () => Boolean(state.gridSnap),
        run: () => ES.viewport?.toggleGridSnap?.(),
      },
      {
        id: 'view.zoom.fit',
        icon: '⛶',
        label: 'По размеру',
        title: 'Вписать холст в окно',
        group: 'view',
        variant: 'icon',
        run: () => ES.viewport?.fitCanvasToViewport?.(),
      },
      {
        id: 'view.palette',
        icon: '⌘',
        label: 'Палитра команд',
        title: 'Открыть палитру команд',
        shortcut: 'Ctrl+Shift+P',
        group: 'view',
        variant: 'icon',
        run: () => ES.commandPalette?.open?.(),
      },
      {
        id: 'view.reset_layout',
        icon: '↺',
        label: 'Сбросить вид',
        title: 'Сбросить расположение панелей по умолчанию',
        group: 'view',
        variant: 'icon',
        run: () => ES.workbench?.resetLayout?.(),
      },

      // ── Выравнивание ──
      {
        id: 'align.left',
        icon: '⇤',
        label: 'По левому краю',
        title: 'Выровнять по левому краю',
        group: 'align',
        variant: 'icon',
        isEnabled: isUnlockedActive,
        run: () => ES.interactions?.alignSelectedWidget?.('left'),
      },
      {
        id: 'align.centerH',
        icon: '⇥⇤',
        label: 'По центру гор.',
        title: 'По центру горизонтально',
        group: 'align',
        variant: 'icon',
        isEnabled: isUnlockedActive,
        run: () => ES.interactions?.alignSelectedWidget?.('centerH'),
      },
      {
        id: 'align.right',
        icon: '⇥',
        label: 'По правому краю',
        title: 'Выровнять по правому краю',
        group: 'align',
        variant: 'icon',
        isEnabled: isUnlockedActive,
        run: () => ES.interactions?.alignSelectedWidget?.('right'),
      },
      {
        id: 'align.top',
        icon: '⤒',
        label: 'По верхнему краю',
        title: 'Выровнять по верхнему краю',
        group: 'align',
        variant: 'icon',
        isEnabled: isUnlockedActive,
        run: () => ES.interactions?.alignSelectedWidget?.('top'),
      },
      {
        id: 'align.centerV',
        icon: '⤓⤒',
        label: 'По центру верт.',
        title: 'По центру вертикально',
        group: 'align',
        variant: 'icon',
        isEnabled: isUnlockedActive,
        run: () => ES.interactions?.alignSelectedWidget?.('centerV'),
      },
      {
        id: 'align.bottom',
        icon: '⤓',
        label: 'По нижнему краю',
        title: 'Выровнять по нижнему краю',
        group: 'align',
        variant: 'icon',
        isEnabled: isUnlockedActive,
        run: () => ES.interactions?.alignSelectedWidget?.('bottom'),
      },

      // ── Проекты (.esproj), шаблоны и экспорт ──
      {
        id: 'file.new',
        icon: '🆕',
        label: 'Новый проект',
        title: 'Создать новый проект',
        shortcut: 'Ctrl+N',
        group: 'file',
        variant: 'outline',
        run: () => ES.newProject?.(),
      },
      {
        id: 'file.open',
        icon: '📁',
        label: 'Открыть проект...',
        title: 'Открыть проект (.esproj)',
        shortcut: 'Ctrl+O',
        group: 'file',
        variant: 'outline',
        run: () => ES.openProject?.(),
      },
      {
        id: 'file.save',
        icon: '💾',
        label: 'Сохранить проект',
        title: 'Сохранить проект (.esproj)',
        shortcut: 'Ctrl+S',
        group: 'file',
        variant: 'outline',
        run: () => ES.saveProject?.(),
      },
      {
        id: 'file.save_as',
        icon: '📝',
        label: 'Сохранить проект как...',
        title: 'Сохранить проект в новый файл (.esproj)',
        shortcut: 'Ctrl+Shift+S',
        group: 'file',
        variant: 'outline',
        run: () => ES.saveProjectAs?.(),
      },
      {
        id: 'template.save',
        icon: '💾',
        label: 'Сохранить',
        title: 'Сохранить шаблон в JSON',
        group: 'export',
        variant: 'outline',
        run: () => ES.saveTemplateFile?.(),
      },
      {
        id: 'template.load',
        icon: '📂',
        label: 'Загрузить',
        title: 'Загрузить шаблон из JSON',
        group: 'export',
        variant: 'outline',
        run: () => ES.loadTemplateFile?.(),
      },
      {
        id: 'export.clipboard',
        icon: '📋',
        label: 'В буфер',
        title: 'Скопировать отчет в буфер обмена Windows',
        group: 'export',
        variant: 'primary',
        run: () => ES.copyClipboard?.(),
      },
      {
        id: 'export.png',
        icon: '🖼',
        label: 'PNG',
        title: 'Экспорт в изображение PNG',
        group: 'export',
        variant: 'accent',
        run: () => ES.exportFile?.('png'),
      },
      {
        id: 'export.pdf',
        icon: '📄',
        label: 'PDF',
        title: 'Экспорт в документ PDF',
        group: 'export',
        variant: 'teal',
        run: () => ES.exportFile?.('pdf'),
      },

      // ── Диагностика и логи ──
      {
        id: 'help.logs',
        icon: '📋',
        label: 'Журнал и диагностика...',
        title: 'Открыть журнал работы и экспорт логов',
        group: 'help',
        variant: 'icon',
        run: () => ES.diagnosticsModal?.open?.('logs'),
      },
      {
        id: 'help.report_bug',
        icon: '🐛',
        label: 'Сообщить об ошибке...',
        title: 'Сформировать и отправить логи разработчику',
        group: 'help',
        variant: 'icon',
        run: () => ES.diagnosticsModal?.open?.('report'),
      },
    ]);
  }

  ES.commands = {
    register,
    registerMany,
    get,
    getAll,
    getByGroup,
    execute,
    subscribe,
    refreshStates,
    registerDefaultCommands,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ES.commands;
  }
})(typeof window !== 'undefined' ? window : globalThis);
