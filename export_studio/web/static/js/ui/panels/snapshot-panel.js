/**
 * Export Studio — Менеджер и обозреватель измерительных снимков (Snapshot Manager)
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});
  const { state, showStatus } = ES;

  let rootContainer = null;
  let inspectedSnapshotId = null;

  function copyPlaceholder(text) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        showStatus(`Скопировано в буфер: ${text}`);
      }).catch(() => {});
    } else {
      showStatus(`Плейсхолдер: ${text}`);
    }
  }

  function renderContent() {
    if (!rootContainer) return;
    rootContainer.innerHTML = '';

    const snapshotsMap = state.snapshots || {};
    const snapshotIds = Object.keys(snapshotsMap);
    if (snapshotIds.length === 0 && state.snapshot) {
      snapshotsMap.snap_1 = {
        snapshot_id: 'snap_1',
        name: state.snapshot.session?.title || 'Основной снимок',
        data: state.snapshot,
      };
      snapshotIds.push('snap_1');
    }

    if (!inspectedSnapshotId || !snapshotsMap[inspectedSnapshotId]) {
      inspectedSnapshotId = state.activeSnapshotId || snapshotIds[0] || null;
    }

    // ── 0. Менеджер снимков проекта ──
    const mgrSec = document.createElement('div');
    mgrSec.className = 'panel-section';

    const hdrRow = document.createElement('div');
    hdrRow.className = 'snapshot-mgr-header';
    const hdrTitle = document.createElement('h4');
    hdrTitle.style.margin = '0';
    hdrTitle.textContent = `Снимки проекта (${snapshotIds.length})`;

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-xs btn-primary';
    addBtn.textContent = '+ Добавить';
    addBtn.title = 'Импортировать снимок из .esproj, .json или .csv/.txt';
    addBtn.addEventListener('click', () => ES.addSnapshotFromFile?.());

    hdrRow.appendChild(hdrTitle);
    hdrRow.appendChild(addBtn);
    mgrSec.appendChild(hdrRow);

    if (snapshotIds.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'panel-empty-hint';
      empty.textContent = 'Снимки не загружены.';
      mgrSec.appendChild(empty);
      rootContainer.appendChild(mgrSec);
      return;
    }

    const listEl = document.createElement('div');
    listEl.className = 'snapshot-mgr-list';

    snapshotIds.forEach((sid) => {
      const entry = snapshotsMap[sid];
      const isDefault = sid === state.activeSnapshotId;
      const isInspected = sid === inspectedSnapshotId;
      const trCount = Object.keys(entry.data?.traces || {}).length;

      const row = document.createElement('div');
      row.className = `snapshot-mgr-item${isInspected ? ' selected' : ''}${isDefault ? ' is-default' : ''}`;

      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      starBtn.className = `snap-icon-btn${isDefault ? ' active' : ''}`;
      starBtn.textContent = isDefault ? '★' : '☆';
      starBtn.title = isDefault ? 'Основной снимок по умолчанию' : 'Сделать основным по умолчанию';
      starBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        inspectedSnapshotId = sid;
        ES.setActiveSnapshot?.(sid);
      });

      const nameEl = document.createElement('span');
      nameEl.className = 'snap-mgr-name';
      nameEl.textContent = entry.name || sid;
      nameEl.title = `${entry.name || sid} (${trCount} крив.)`;

      const countEl = document.createElement('span');
      countEl.className = 'snap-mgr-count';
      countEl.textContent = `${trCount}`;
      countEl.title = `Кривых: ${trCount}`;

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'snap-icon-btn';
      renameBtn.textContent = '✎';
      renameBtn.title = 'Переименовать снимок';
      renameBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextName = window.prompt('Новое имя снимка:', entry.name || sid);
        if (nextName && nextName.trim()) {
          ES.renameSnapshot?.(sid, nextName.trim());
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'snap-icon-btn danger';
      delBtn.textContent = '🗑';
      delBtn.disabled = snapshotIds.length <= 1;
      delBtn.title = snapshotIds.length <= 1 ? 'Нельзя удалить последний снимок' : 'Удалить снимок из проекта';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (snapshotIds.length <= 1) return;
        ES.deleteSnapshot?.(sid);
      });

      row.addEventListener('click', () => {
        inspectedSnapshotId = sid;
        renderContent();
      });

      row.appendChild(starBtn);
      row.appendChild(nameEl);
      row.appendChild(countEl);
      row.appendChild(renameBtn);
      row.appendChild(delBtn);
      listEl.appendChild(row);
    });

    mgrSec.appendChild(listEl);
    rootContainer.appendChild(mgrSec);

    const snap = snapshotsMap[inspectedSnapshotId]?.data;
    if (!snap) return;

    // ── 1. Метаданные прибора и сессии ──
    const metaSec = document.createElement('div');
    metaSec.className = 'panel-section';
    metaSec.innerHTML = `
      <h4>Прибор и сессия</h4>
      <div class="info-box">
        <div><strong>Прибор:</strong> ${snap.device?.vendor || ''} ${snap.device?.model || '-'}</div>
        <div><strong>S/N:</strong> ${snap.device?.serial || '-'}</div>
        <div><strong>Сессия:</strong> ${snap.session?.title || '-'}</div>
        <div><strong>Оператор:</strong> ${snap.session?.operator || '-'}</div>
      </div>
    `;
    rootContainer.appendChild(metaSec);

    // ── 2. Кривые (Traces) ──
    const tracesSec = document.createElement('div');
    tracesSec.className = 'panel-section';
    const th4 = document.createElement('h4');
    const traces = Object.values(snap.traces || {});
    th4.textContent = `Кривые (${traces.length})`;
    tracesSec.appendChild(th4);

    if (traces.length === 0) {
      const hint = document.createElement('div');
      hint.className = 'panel-empty-hint';
      hint.textContent = 'Нет кривых';
      tracesSec.appendChild(hint);
    } else {
      traces.forEach((tr) => {
        const row = document.createElement('div');
        row.className = 'snapshot-item-row';
        const dot = document.createElement('span');
        dot.className = 'snapshot-trace-dot';
        dot.style.backgroundColor = tr.color || '#00E5FF';
        const lbl = document.createElement('span');
        lbl.className = 'snapshot-item-label';
        lbl.textContent = tr.name || tr.trace_id;
        const meta = document.createElement('span');
        meta.className = 'snapshot-item-meta';
        const ptsCount = tr.points_count ?? (tr.x_data || []).length;
        meta.textContent = `${Number(ptsCount).toLocaleString('ru-RU')} pts`;
        row.appendChild(dot);
        row.appendChild(lbl);
        row.appendChild(meta);
        tracesSec.appendChild(row);
      });
    }
    rootContainer.appendChild(tracesSec);

    // ── 3. Метрики (клик копирует {metric.key}) ──
    const metricsSec = document.createElement('div');
    metricsSec.className = 'panel-section';
    const mh4 = document.createElement('h4');
    const metrics = Object.values(snap.metrics || {});
    mh4.textContent = `Метрики (${metrics.length})`;
    metricsSec.appendChild(mh4);

    metrics.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'snapshot-item-row clickable';
      row.title = `Нажмите, чтобы скопировать {metric.${m.key}}`;
      const lbl = document.createElement('span');
      lbl.className = 'snapshot-item-label';
      lbl.textContent = m.title || m.key;
      const val = document.createElement('span');
      val.className = 'snapshot-item-value';
      val.textContent = m.formatted_value || String(m.value ?? '-');
      row.appendChild(lbl);
      row.appendChild(val);
      row.addEventListener('click', () => copyPlaceholder(`{metric.${m.key}}`));
      metricsSec.appendChild(row);
    });
    rootContainer.appendChild(metricsSec);
  }

  function register() {
    if (!ES.panels) return;
    ES.panels.register({
      id: 'snapshot',
      title: 'Снимки',
      icon: '📊',
      defaultDock: 'left',
      render(container) {
        rootContainer = container;
        renderContent();
      },
      onActivate() {
        renderContent();
      },
    });
  }

  ES.snapshotPanel = {
    register,
    refresh: renderContent,
  };
})(typeof window !== 'undefined' ? window : globalThis);
