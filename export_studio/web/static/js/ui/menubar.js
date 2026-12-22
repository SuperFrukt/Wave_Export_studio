/**
 * Export Studio — Основная панель вкладок (Menu Bar: Файл, Правка, Вид, Справка)
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});

  let activeMenuId = null;
  let dropdownEl = null;

  function closeMenu() {
    activeMenuId = null;
    if (dropdownEl) {
      dropdownEl.remove();
      dropdownEl = null;
    }
    document.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open'));
  }

  function showInfoModal(title, htmlBody) {
    const existing = document.getElementById('esInfoModal');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'esInfoModal';
    overlay.className = 'command-palette-overlay';

    const box = document.createElement('div');
    box.className = 'es-modal-box';

    const hdr = document.createElement('div');
    hdr.className = 'es-modal-header';
    const h3 = document.createElement('h3');
    h3.textContent = title;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dock-action-btn';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => overlay.remove());
    hdr.appendChild(h3);
    hdr.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'es-modal-body';
    body.innerHTML = htmlBody;

    box.appendChild(hdr);
    box.appendChild(body);
    overlay.appendChild(box);
    overlay.addEventListener('pointerdown', (e) => {
      if (e.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
  }

  function buildMenuItems(menuId) {
    const cmdItem = (id, labelOverride) => {
      const cmd = ES.commands?.get?.(id);
      if (!cmd) return null;
      return {
        type: 'command',
        label: labelOverride || cmd.title || cmd.label,
        icon: cmd.icon || '',
        shortcut: cmd.shortcut || '',
        checked: cmd.type === 'toggle' ? Boolean(cmd.isActive?.()) : false,
        disabled: !(cmd.isEnabled ? cmd.isEnabled() : true),
        onClick: () => {
          closeMenu();
          ES.commands.execute(id);
        },
      };
    };

    if (menuId === 'file') {
      const recentList = ES.state?.recentProjects || [];
      const recentSubmenu = recentList.length > 0
        ? [
            ...recentList.map((item) => ({
              type: 'command',
              icon: '📄',
              label: item.name || item.path,
              onClick: () => {
                closeMenu();
                ES.openProject?.(item.path);
              },
            })),
            { type: 'separator' },
            {
              type: 'command',
              icon: '🧹',
              label: 'Очистить список',
              onClick: () => {
                closeMenu();
                ES.clearRecentProjects?.();
              },
            },
          ]
        : [
            {
              type: 'command',
              label: 'Нет недавних проектов',
              disabled: true,
              onClick: () => {},
            },
          ];

      return [
        cmdItem('file.new', 'Новый проект'),
        cmdItem('file.open', 'Открыть проект...'),
        {
          type: 'submenu',
          icon: '🕘',
          label: 'Недавние проекты',
          children: recentSubmenu,
        },
        cmdItem('file.save', 'Сохранить проект'),
        cmdItem('file.save_as', 'Сохранить проект как...'),
        { type: 'separator' },
        { type: 'header', label: 'Шаблоны (без данных)' },
        cmdItem('template.save', 'Сохранить шаблон (JSON)...'),
        cmdItem('template.load', 'Загрузить шаблон (JSON)...'),
        { type: 'separator' },
        { type: 'header', label: 'Экспорт' },
        cmdItem('export.clipboard', 'Копировать в буфер обмена'),
        cmdItem('export.png', 'Экспорт в PNG...'),
        cmdItem('export.pdf', 'Экспорт в PDF...'),
      ].filter(Boolean);
    }

    if (menuId === 'edit') {
      return [
        cmdItem('edit.undo', 'Отменить'),
        cmdItem('edit.redo', 'Повторить'),
        { type: 'separator' },
        cmdItem('edit.copy', 'Копировать виджет'),
        cmdItem('edit.paste', 'Вставить виджет'),
        cmdItem('edit.duplicate', 'Дублировать виджет'),
        { type: 'separator' },
        cmdItem('edit.group', 'Сгруппировать'),
        cmdItem('edit.ungroup', 'Разгруппировать'),
        { type: 'separator' },
        cmdItem('edit.lock', 'Заблокировать / Разблокировать'),
        cmdItem('edit.delete', 'Удалить выбранный виджет'),
        { type: 'separator' },
        { type: 'header', label: 'Выравнивание на листе' },
        cmdItem('align.left', 'По левому краю'),
        cmdItem('align.centerH', 'По центру горизонтально'),
        cmdItem('align.right', 'По правому краю'),
        cmdItem('align.top', 'По верхнему краю'),
        cmdItem('align.centerV', 'По центру вертикально'),
        cmdItem('align.bottom', 'По нижнему краю'),
      ].filter(Boolean);
    }

    if (menuId === 'view') {
      const items = [{ type: 'header', label: 'Группы панели инструментов' }];
      const groups = ES.toolbar?.TOOLBAR_GROUPS || [];
      groups.forEach((grp) => {
        const visible = ES.toolbar?.isGroupVisible ? ES.toolbar.isGroupVisible(grp.id) : true;
        items.push({
          type: 'checkbox',
          label: grp.label,
          checked: visible,
          keepOpen: true,
          onClick: (rowEl) => {
            const next = ES.toolbar?.toggleGroupVisibility?.(grp.id);
            const chk = rowEl.querySelector('.menu-check');
            if (chk) chk.textContent = next ? '✓' : '';
          },
        });
      });

      items.push({ type: 'separator' });
      items.push({ type: 'header', label: 'Окна и панели' });
      const panelDefs = [
        { id: 'layers', label: 'Слои (Дерево виджетов)' },
        { id: 'snapshot', label: 'Данные снимка' },
        { id: 'inspector', label: 'Инспектор свойств' },
      ];
      panelDefs.forEach(({ id, label }) => {
        const isOpen = ES.workbench?.isPanelOpen ? ES.workbench.isPanelOpen(id) : false;
        items.push({
          type: 'checkbox',
          label,
          checked: isOpen,
          onClick: () => {
            closeMenu();
            ES.panels?.activate?.(id);
          },
        });
      });

      items.push({ type: 'separator' });
      items.push(cmdItem('view.grid', 'Показывать сетку'));
      items.push(cmdItem('view.snap', 'Привязка к сетке'));
      items.push(cmdItem('view.zoom.fit', 'Вписать холст в окно'));
      items.push({ type: 'separator' });
      items.push(cmdItem('view.palette', 'Палитра команд...'));
      items.push(cmdItem('view.reset_layout', 'Сбросить раскладку интерфейса'));
      return items.filter(Boolean);
    }

    if (menuId === 'help') {
      return [
        cmdItem('help.logs', 'Журнал работы и экспорт логов...'),
        cmdItem('help.report_bug', 'Сообщить об ошибке разработчику...'),
        {
          type: 'action',
          icon: '📂',
          label: 'Открыть папку логов',
          onClick: () => {
            closeMenu();
            if (root.pywebview?.api?.open_logs_folder) {
              root.pywebview.api.open_logs_folder().catch(() => {});
            } else {
              ES.showStatus?.('Папка логов доступна в настольном приложении');
            }
          },
        },
        { type: 'separator' },
        {
          type: 'action',
          icon: '⌨',
          label: 'Горячие клавиши',
          onClick: () => {
            closeMenu();
            showInfoModal(
              'Горячие клавиши Export Studio',
              `<ul class="shortcuts-list">
                <li><kbd>Ctrl+Shift+P</kbd> — Палитра команд</li>
                <li><kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd> — Отменить / Повторить</li>
                <li><kbd>Ctrl+C</kbd> / <kbd>Ctrl+V</kbd> / <kbd>Ctrl+D</kbd> — Копировать / Вставить / Дублировать</li>
                <li><kbd>Ctrl+'</kbd> — Показать / скрыть сетку</li>
                <li><kbd>Пробел + Мышь</kbd> — Панорамирование холста</li>
                <li><kbd>Стрелки</kbd> / <kbd>Shift+Стрелки</kbd> — Сдвиг виджета (1px / 10px)</li>
                <li><kbd>Delete</kbd> — Удалить выбранный виджет</li>
              </ul>`
            );
          },
        },
        {
          type: 'action',
          icon: 'ℹ',
          label: 'О программе Export Studio',
          onClick: () => {
            closeMenu();
            showInfoModal(
              'Export Studio',
              `<p style="margin-bottom:8px;">Интерактивный редактор отчётов и осциллограмм (Fabric.js + KaTeX + Matplotlib).</p>
               <p style="color:var(--text-muted);font-size:12px;">Перетаскивайте группы панели инструментов за ручку <strong>⋮⋮</strong> по горизонтали и между рядами по вертикали. Видимость групп настраивается в меню <strong>Вид</strong>.</p>`
            );
          },
        },
      ];
    }

    return [];
  }

  function openMenu(menuId, anchorEl) {
    closeMenu();
    activeMenuId = menuId;
    anchorEl.classList.add('open');

    const items = buildMenuItems(menuId);
    const pop = document.createElement('div');
    pop.className = 'menubar-dropdown';

    items.forEach((item) => {
      if (item.type === 'separator') {
        const sep = document.createElement('div');
        sep.className = 'menubar-dropdown-sep';
        pop.appendChild(sep);
        return;
      }
      if (item.type === 'header') {
        const hdr = document.createElement('div');
        hdr.className = 'menubar-dropdown-header';
        hdr.textContent = item.label;
        pop.appendChild(hdr);
        return;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `menubar-dropdown-item ${item.disabled ? 'disabled' : ''}`;
      btn.disabled = Boolean(item.disabled);

      const checkSpan = document.createElement('span');
      checkSpan.className = 'menu-check';
      checkSpan.textContent = item.checked ? '✓' : (item.icon || '');

      const lblSpan = document.createElement('span');
      lblSpan.className = 'menu-label';
      lblSpan.textContent = item.label;

      btn.appendChild(checkSpan);
      btn.appendChild(lblSpan);

      if (item.shortcut) {
        const scSpan = document.createElement('span');
        scSpan.className = 'menu-shortcut';
        scSpan.textContent = item.shortcut;
        btn.appendChild(scSpan);
      }

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (item.disabled) return;
        item.onClick(btn);
      });

      pop.appendChild(btn);
    });

    document.body.appendChild(pop);
    const rect = anchorEl.getBoundingClientRect();
    pop.style.top = `${rect.bottom + 2}px`;
    pop.style.left = `${Math.min(window.innerWidth - pop.offsetWidth - 8, Math.max(4, rect.left))}px`;
    dropdownEl = pop;
  }

  function init() {
    const bar = document.getElementById('appMenuBar');
    if (!bar) return;

    const tabs = [
      { id: 'file', label: 'Файл' },
      { id: 'edit', label: 'Правка' },
      { id: 'view', label: 'Вид' },
      { id: 'help', label: 'Справка' },
    ];

    const tabsWrap = bar.querySelector('.menubar-tabs');
    if (!tabsWrap) return;
    tabsWrap.innerHTML = '';

    tabs.forEach((t) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menubar-item';
      btn.dataset.menuId = t.id;
      btn.textContent = t.label;

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (activeMenuId === t.id) {
          closeMenu();
        } else {
          openMenu(t.id, btn);
        }
      });

      btn.addEventListener('mouseenter', () => {
        if (activeMenuId && activeMenuId !== t.id) {
          openMenu(t.id, btn);
        }
      });

      tabsWrap.appendChild(btn);
    });

    document.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('.menubar-dropdown, .menubar-item')) {
        closeMenu();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activeMenuId) {
        closeMenu();
      }
    });
  }

  ES.menubar = {
    init,
    closeMenu,
  };
})(typeof window !== 'undefined' ? window : globalThis);
