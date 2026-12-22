/**
 * Export Studio — Модальное окно журнала работы, экспорта логов и добровольной отправки отчётов
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});
  const MODAL_ID = 'esDiagnosticsModal';

  let currentTab = 'logs';
  let cachedInfo = null;

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function close() {
    const existing = document.getElementById(MODAL_ID);
    if (existing) existing.remove();
  }

  function setDiagStatus(msg, isError = false) {
    const el = document.getElementById('diagStatusLine');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-error', Boolean(isError));
    el.classList.toggle('is-ok', !isError && Boolean(msg));
  }

  async function refreshLogsTable() {
    const tbody = document.getElementById('diagLogsList');
    const summaryEl = document.getElementById('diagLogsSummary');
    if (!tbody) return;

    const minLevel = document.getElementById('diagLevelFilter')?.value || 'DEBUG';
    const search = document.getElementById('diagSearchInput')?.value || '';

    let entries = [];
    let counts = ES.logger?.getCounts?.() || { errors: 0, warnings: 0, buffered: 0 };
    let logFile = '(локальный браузерный режим)';

    if (root.pywebview?.api?.get_recent_logs) {
      try {
        const res = await root.pywebview.api.get_recent_logs(minLevel, search, 400);
        if (res?.success) {
          entries = res.entries || [];
          counts = res.counts || counts;
          logFile = res.log_file || logFile;
          ES.logger?.setCountsFromServer?.(counts);
        }
      } catch (err) {
        entries = ES.logger?.getLocalEntries?.(minLevel, search, 400) || [];
      }
    } else {
      entries = ES.logger?.getLocalEntries?.(minLevel, search, 400) || [];
    }

    if (summaryEl) {
      summaryEl.textContent = `Показано: ${entries.length} · Ошибок: ${counts.errors || 0} · Пред.: ${counts.warnings || 0} · Файл: ${logFile}`;
    }

    if (entries.length === 0) {
      tbody.innerHTML = '<div class="diag-empty">Записей по выбранному фильтру нет.</div>';
      return;
    }

    const html = entries.slice().reverse().map((e) => {
      const lvl = String(e.level || 'INFO').toUpperCase();
      const lvlClass = `lvl-${lvl.toLowerCase()}`;
      const tb = e.traceback ? `<pre class="diag-tb">${escapeHtml(e.traceback)}</pre>` : '';
      return `
        <div class="diag-log-row ${lvlClass}">
          <div class="diag-log-meta">
            <span class="diag-ts">${escapeHtml(e.timestamp)}</span>
            <span class="diag-badge ${lvlClass}">${escapeHtml(lvl)}</span>
            <span class="diag-src">${escapeHtml(e.source || 'python')}</span>
            <span class="diag-logger">${escapeHtml(e.logger || '')}</span>
          </div>
          <div class="diag-log-msg">${escapeHtml(e.message)}</div>
          ${tb}
        </div>
      `;
    }).join('');
    tbody.innerHTML = html;
  }

  async function refreshReportSummary() {
    const box = document.getElementById('diagEnvSummary');
    const urlInput = document.getElementById('diagEndpointUrl');
    if (!box) return;

    if (root.pywebview?.api?.get_diagnostics_info) {
      try {
        const res = await root.pywebview.api.get_diagnostics_info();
        if (res?.success) {
          cachedInfo = res;
          const si = res.system_info || {};
          const counts = res.counts || {};
          box.innerHTML = `
            <div><strong>Версия:</strong> Export Studio ${escapeHtml(si.app_version || '0.2.0')}</div>
            <div><strong>ОС:</strong> ${escapeHtml(si.platform || '-')}</div>
            <div><strong>Python:</strong> ${escapeHtml(si.python_version || '-')}</div>
            <div><strong>Сессия:</strong> ошибок ${counts.errors || 0}, предупреждений ${counts.warnings || 0}, записей ${counts.buffered || 0}</div>
          `;
          if (urlInput && !urlInput.value && res.report_endpoint_url) {
            urlInput.value = res.report_endpoint_url;
          }
          ES.logger?.setCountsFromServer?.(counts);
          return;
        }
      } catch (_err) {
        // Fallback ниже
      }
    }

    const counts = ES.logger?.getCounts?.() || { errors: 0, warnings: 0, buffered: 0 };
    box.innerHTML = `
      <div><strong>Режим:</strong> автономный браузер (без pywebview)</div>
      <div><strong>Сессия:</strong> ошибок ${counts.errors || 0}, предупреждений ${counts.warnings || 0}, записей ${counts.buffered || 0}</div>
    `;
  }

  function getReportFormValues() {
    return {
      title: document.getElementById('diagReportTitle')?.value?.trim() || '',
      description: document.getElementById('diagReportDesc')?.value?.trim() || '',
      anonymize: Boolean(document.getElementById('diagChkAnonymize')?.checked),
      includeLogs: Boolean(document.getElementById('diagChkIncludeLogs')?.checked),
      includeTemplate: Boolean(document.getElementById('diagChkIncludeTemplate')?.checked),
      endpointUrl: document.getElementById('diagEndpointUrl')?.value?.trim() || '',
    };
  }

  async function handleExportLogs() {
    const f = getReportFormValues();
    if (!root.pywebview?.api?.export_logs) {
      // Автономный браузерный экспорт .log
      const lines = (ES.logger?.getLocalEntries?.('DEBUG', '', 500) || [])
        .map((e) => `${e.timestamp} [${e.level}] [${e.source}] ${e.logger}: ${e.message}${e.traceback ? '\n' + e.traceback : ''}`);
      const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'export_studio_logs.log';
      a.click();
      setDiagStatus('Логи сохранены через браузер');
      return;
    }

    setDiagStatus('Сохранение архива...');
    const res = await root.pywebview.api.export_logs(
      null,
      f.title,
      f.description,
      f.anonymize,
      f.includeLogs,
      f.includeTemplate
    );
    if (res?.success) {
      setDiagStatus(`Архив сохранён: ${res.path}`);
      ES.showStatus?.(`Логи экспортированы: ${res.path}`);
    } else if (res?.canceled) {
      setDiagStatus('Экспорт отменён');
    } else {
      setDiagStatus(`Ошибка экспорта: ${res?.error || 'неизвестная ошибка'}`, true);
    }
  }

  async function handleCopyReport() {
    const f = getReportFormValues();
    let reportText = '';
    if (root.pywebview?.api?.build_bug_report) {
      const res = await root.pywebview.api.build_bug_report(f.title, f.description, f.anonymize, f.includeLogs);
      if (!res?.success) {
        setDiagStatus(`Ошибка формирования отчёта: ${res?.error}`, true);
        return;
      }
      reportText = res.report || '';
    } else {
      const lines = (ES.logger?.getLocalEntries?.('DEBUG', '', 80) || [])
        .map((e) => `${e.timestamp} [${e.level}] ${e.message}`);
      reportText = `# ${f.title || 'Отчёт об ошибке Export Studio'}\n\n${f.description}\n\n\`\`\`text\n${lines.join('\n')}\n\`\`\``;
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(reportText);
        setDiagStatus('Markdown-отчёт скопирован в буфер обмена');
      } else {
        setDiagStatus('Буфер обмена недоступен — сохраните архив (.zip)', true);
      }
    } catch (err) {
      setDiagStatus(`Не удалось скопировать: ${err.message}`, true);
    }
  }

  async function handleOpenGithubIssue() {
    const f = getReportFormValues();
    if (root.pywebview?.api?.open_github_issue) {
      const res = await root.pywebview.api.open_github_issue(
        f.title,
        f.description,
        f.anonymize,
        false,
        f.includeTemplate,
        f.includeLogs
      );
      if (res?.success) {
        setDiagStatus('Открыта страница создания GitHub Issue в браузере');
      } else {
        setDiagStatus(`Ошибка: ${res?.error}`, true);
      }
      return;
    }
    const base = cachedInfo?.github_url || 'https://github.com/SuperFrukt/Wave_Export_studio';
    const url = `${base}/issues/new?title=${encodeURIComponent(f.title || 'Ошибка в Export Studio')}`;
    window.open(url, '_blank');
    setDiagStatus('Открыта страница создания GitHub Issue');
  }

  async function handleSendToEndpoint() {
    const f = getReportFormValues();
    if (!f.endpointUrl) {
      setDiagStatus('Укажите Webhook/HTTP URL сервера для отправки', true);
      return;
    }
    if (!root.pywebview?.api?.send_bug_report) {
      setDiagStatus('Отправка на сервер доступна в настольном приложении', true);
      return;
    }
    setDiagStatus('Отправка отчёта...');
    const res = await root.pywebview.api.send_bug_report(
      f.endpointUrl,
      f.title,
      f.description,
      f.anonymize,
      f.includeLogs,
      f.includeTemplate
    );
    if (res?.success) {
      setDiagStatus(`Отчёт успешно отправлен (HTTP ${res.status})`);
    } else {
      setDiagStatus(`Ошибка отправки: ${res?.error}`, true);
    }
  }

  function switchTab(tabId) {
    currentTab = tabId === 'report' ? 'report' : 'logs';
    document.querySelectorAll(`#${MODAL_ID} .diag-tab-btn`).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === currentTab);
    });
    document.getElementById('diagTabLogs')?.classList.toggle('active', currentTab === 'logs');
    document.getElementById('diagTabReport')?.classList.toggle('active', currentTab === 'report');
    if (currentTab === 'logs') refreshLogsTable();
    else refreshReportSummary();
  }

  function open(initialTab = 'logs') {
    close();
    currentTab = initialTab === 'report' ? 'report' : 'logs';

    const overlay = document.createElement('div');
    overlay.id = MODAL_ID;
    overlay.className = 'command-palette-overlay';

    overlay.innerHTML = `
      <div class="es-modal-box diagnostics-modal">
        <div class="es-modal-header">
          <h3>Журнал работы и диагностика</h3>
          <button type="button" id="btnDiagClose" class="dock-action-btn" title="Закрыть">✕</button>
        </div>
        <div class="diag-tabs">
          <button type="button" class="diag-tab-btn" data-tab="logs">📋 Журнал работы</button>
          <button type="button" class="diag-tab-btn" data-tab="report">🐛 Отправить разработчику</button>
        </div>
        <div class="es-modal-body diag-body">
          <div id="diagTabLogs" class="diag-tab-pane">
            <div class="diag-toolbar">
              <select id="diagLevelFilter" class="app-select">
                <option value="DEBUG">Все (DEBUG+)</option>
                <option value="INFO">INFO+</option>
                <option value="WARNING">WARNING+</option>
                <option value="ERROR">Только ERROR</option>
              </select>
              <input type="text" id="diagSearchInput" placeholder="Поиск по логу...">
              <button type="button" id="btnDiagRefresh" class="btn btn-xs">🔄 Обновить</button>
              <button type="button" id="btnDiagClear" class="btn btn-xs" title="Очищает только отображаемый буфер в памяти">🧹 Очистить вид</button>
              <button type="button" id="btnDiagOpenFolder" class="btn btn-xs">📂 Папка логов</button>
              <button type="button" id="btnDiagExportQuick" class="btn btn-xs btn-primary">📦 Экспорт (.zip)</button>
            </div>
            <div id="diagLogsSummary" class="diag-summary-line">Загрузка журнала...</div>
            <div id="diagLogsList" class="diag-logs-list"></div>
          </div>

          <div id="diagTabReport" class="diag-tab-pane">
            <p class="diag-privacy-note">
              Отправка выполняется <strong>только по вашему желанию</strong>. Никакие данные не передаются в фоне. Массивы осциллограмм никогда не включаются в отчёт.
            </p>
            <div class="form-row">
              <label for="diagReportTitle">Краткое описание проблемы:</label>
              <input type="text" id="diagReportTitle" placeholder="Например: ошибка при экспорте PDF на большом файле">
            </div>
            <div class="form-row">
              <label for="diagReportDesc">Шаги воспроизведения / комментарий:</label>
              <textarea id="diagReportDesc" rows="4" placeholder="Что вы делали перед ошибкой, какое поведение ожидалось..."></textarea>
            </div>
            <div class="diag-checks">
              <label class="checkbox-label"><input type="checkbox" id="diagChkAnonymize" checked> Скрыть имя пользователя в путях и токены</label>
              <label class="checkbox-label"><input type="checkbox" id="diagChkIncludeLogs" checked> Включить логи и системную информацию</label>
              <label class="checkbox-label"><input type="checkbox" id="diagChkIncludeTemplate"> Включить структуру шаблона макета (без данных измерений)</label>
            </div>
            <div id="diagEnvSummary" class="info-box diag-env-box">Загрузка сведений о системе...</div>
            <div class="diag-actions-row">
              <button type="button" id="btnDiagSaveZip" class="btn btn-small btn-primary">📦 Сохранить архив (.zip)</button>
              <button type="button" id="btnDiagCopyMd" class="btn btn-small">📋 Копировать отчёт</button>
              <button type="button" id="btnDiagGithub" class="btn btn-small">🐙 Создать GitHub Issue</button>
            </div>
            <details class="diag-endpoint-details">
              <summary>Прямая отправка на сервер (Webhook URL)</summary>
              <div class="diag-endpoint-row">
                <input type="text" id="diagEndpointUrl" placeholder="https://example.com/api/bug-report">
                <button type="button" id="btnDiagSendUrl" class="btn btn-small">🚀 Отправить</button>
              </div>
            </details>
          </div>
          <div id="diagStatusLine" class="diag-status-line"></div>
        </div>
      </div>
    `;

    overlay.addEventListener('pointerdown', (e) => {
      if (e.target === overlay) close();
    });
    document.body.appendChild(overlay);

    document.getElementById('btnDiagClose')?.addEventListener('click', close);
    document.querySelectorAll(`#${MODAL_ID} .diag-tab-btn`).forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    document.getElementById('diagLevelFilter')?.addEventListener('change', refreshLogsTable);
    document.getElementById('diagSearchInput')?.addEventListener('input', refreshLogsTable);
    document.getElementById('btnDiagRefresh')?.addEventListener('click', refreshLogsTable);
    document.getElementById('btnDiagClear')?.addEventListener('click', async () => {
      ES.logger?.clearLocal?.();
      if (root.pywebview?.api?.clear_log_buffer) {
        await root.pywebview.api.clear_log_buffer().catch(() => {});
      }
      refreshLogsTable();
      setDiagStatus('Буфер отображения очищен (файлы на диске сохранены)');
    });
    document.getElementById('btnDiagOpenFolder')?.addEventListener('click', async () => {
      if (root.pywebview?.api?.open_logs_folder) {
        const res = await root.pywebview.api.open_logs_folder();
        if (res?.success) setDiagStatus(`Открыта папка: ${res.path}`);
        else setDiagStatus(`Не удалось открыть папку: ${res?.error}`, true);
      } else {
        setDiagStatus('Доступно в настольном приложении', true);
      }
    });
    document.getElementById('btnDiagExportQuick')?.addEventListener('click', handleExportLogs);
    document.getElementById('btnDiagSaveZip')?.addEventListener('click', handleExportLogs);
    document.getElementById('btnDiagCopyMd')?.addEventListener('click', handleCopyReport);
    document.getElementById('btnDiagGithub')?.addEventListener('click', handleOpenGithubIssue);
    document.getElementById('btnDiagSendUrl')?.addEventListener('click', handleSendToEndpoint);

    switchTab(currentTab);
  }

  ES.diagnosticsModal = {
    open,
    close,
    refreshLogs: refreshLogsTable,
  };
})(typeof window !== 'undefined' ? window : globalThis);
