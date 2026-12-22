/**
 * Export Studio — Клиентский логгер (единый журнал Web UI + Python).
 * Перехватывает window.error, unhandledrejection, console.error/warn,
 * хранит локальный кольцевой буфер и пересылает события в Python-мост.
 */
(function (root) {
  'use strict';

  const ES = (root.ExportStudio = root.ExportStudio || {});
  const MAX_LOCAL_ENTRIES = 500;
  const LEVEL_PRIORITY = { DEBUG: 10, INFO: 20, WARN: 30, WARNING: 30, ERROR: 40, CRITICAL: 50 };

  const localBuffer = [];
  let errorCount = 0;
  let warningCount = 0;
  let initialized = false;
  let forwarding = false;
  let origConsoleError = null;
  let origConsoleWarn = null;

  function formatTimestamp(d) {
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    return (
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
      `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
    );
  }

  function safeStringify(arg) {
    if (arg === null) return 'null';
    if (arg === undefined) return 'undefined';
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) {
      return arg.stack || `${arg.name}: ${arg.message}`;
    }
    try {
      return JSON.stringify(arg);
    } catch (_e) {
      return String(arg);
    }
  }

  function updateFooterBadge() {
    if (typeof document === 'undefined') return;
    const btn = document.getElementById('btnFooterLogs');
    if (!btn) return;
    if (errorCount > 0) {
      btn.textContent = `⚠ Ошибки: ${errorCount}`;
      btn.classList.add('has-errors');
      btn.classList.remove('has-warnings');
      btn.title = `Ошибок в сессии: ${errorCount}, предупреждений: ${warningCount}. Нажмите для просмотра логов и отправки отчёта.`;
    } else if (warningCount > 0) {
      btn.textContent = `📋 Логи (${warningCount} пред.)`;
      btn.classList.remove('has-errors');
      btn.classList.add('has-warnings');
      btn.title = `Предупреждений в сессии: ${warningCount}. Нажмите для просмотра логов.`;
    } else {
      btn.textContent = '📋 Логи';
      btn.classList.remove('has-errors', 'has-warnings');
      btn.title = 'Открыть журнал работы, экспорт логов и отправку отчёта';
    }
  }

  function log(level, source, message, details = null) {
    const lvl = String(level || 'INFO').toUpperCase();
    const normLevel = lvl === 'WARN' ? 'WARNING' : lvl;
    const src = String(source || 'web');
    const msg = String(message ?? '');
    const det = details !== null && details !== undefined ? String(details) : '';

    const entry = {
      timestamp: formatTimestamp(new Date()),
      level: normLevel,
      logger: `export_studio.web.${src}`,
      source: 'web',
      message: msg,
      traceback: det,
    };

    localBuffer.push(entry);
    if (localBuffer.length > MAX_LOCAL_ENTRIES) {
      localBuffer.shift();
    }

    if ((LEVEL_PRIORITY[normLevel] || 20) >= LEVEL_PRIORITY.ERROR) {
      errorCount += 1;
    } else if ((LEVEL_PRIORITY[normLevel] || 20) >= LEVEL_PRIORITY.WARNING) {
      warningCount += 1;
    }
    updateFooterBadge();

    if (!forwarding && root.pywebview?.api?.log_client_event) {
      forwarding = true;
      try {
        const res = root.pywebview.api.log_client_event(normLevel, src, msg, det || null);
        if (res && typeof res.then === 'function') {
          res.then((payload) => {
            if (payload && payload.counts) {
              errorCount = Math.max(errorCount, Number(payload.counts.errors || 0));
              warningCount = Math.max(warningCount, Number(payload.counts.warnings || 0));
              updateFooterBadge();
            }
          }).catch(() => {});
        }
      } catch (_err) {
        // Игнорируем сбои IPC при логировании, чтобы не вызывать рекурсию
      } finally {
        forwarding = false;
      }
    }

    return entry;
  }

  function getLocalEntries(minLevel = 'DEBUG', search = '', limit = 400) {
    const threshold = LEVEL_PRIORITY[String(minLevel || 'DEBUG').toUpperCase()] || 0;
    const needle = String(search || '').trim().toLowerCase();
    const out = [];
    for (let i = 0; i < localBuffer.length; i++) {
      const e = localBuffer[i];
      if ((LEVEL_PRIORITY[e.level] || 20) < threshold) continue;
      if (needle) {
        const hay = `${e.timestamp} ${e.level} ${e.source} ${e.logger} ${e.message} ${e.traceback}`.toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      out.push(e);
    }
    return out.length > limit ? out.slice(out.length - limit) : out;
  }

  function getCounts() {
    return { errors: errorCount, warnings: warningCount, buffered: localBuffer.length };
  }

  function setCountsFromServer(counts) {
    if (!counts || typeof counts !== 'object') return;
    errorCount = Number(counts.errors || 0);
    warningCount = Number(counts.warnings || 0);
    updateFooterBadge();
  }

  function clearLocal() {
    localBuffer.length = 0;
    errorCount = 0;
    warningCount = 0;
    updateFooterBadge();
  }

  function init() {
    if (initialized) return;
    initialized = true;

    if (typeof root.addEventListener === 'function') {
      root.addEventListener('error', (event) => {
        if (forwarding) return;
        const msg = event?.message || 'Неперехваченная ошибка JavaScript';
        const loc = event?.filename ? `${event.filename}:${event.lineno || 0}:${event.colno || 0}` : '';
        const stack = event?.error?.stack || loc;
        log('ERROR', 'window', msg, stack);
      });

      root.addEventListener('unhandledrejection', (event) => {
        if (forwarding) return;
        const reason = event?.reason;
        const msg = reason instanceof Error
          ? `Unhandled rejection: ${reason.message}`
          : `Unhandled rejection: ${safeStringify(reason)}`;
        const stack = reason instanceof Error ? reason.stack : '';
        log('ERROR', 'promise', msg, stack);
      });
    }

    if (typeof console !== 'undefined') {
      if (typeof console.error === 'function' && !origConsoleError) {
        origConsoleError = console.error.bind(console);
        console.error = (...args) => {
          origConsoleError(...args);
          if (!forwarding) {
            const text = args.map(safeStringify).join(' ');
            log('ERROR', 'console', text);
          }
        };
      }
      if (typeof console.warn === 'function' && !origConsoleWarn) {
        origConsoleWarn = console.warn.bind(console);
        console.warn = (...args) => {
          origConsoleWarn(...args);
          if (!forwarding) {
            const text = args.map(safeStringify).join(' ');
            log('WARNING', 'console', text);
          }
        };
      }
    }

    updateFooterBadge();
    log('INFO', 'app', 'Инициализирован клиентский логгер Export Studio');
  }

  const api = {
    init,
    log,
    debug: (src, msg, det) => log('DEBUG', src, msg, det),
    info: (src, msg, det) => log('INFO', src, msg, det),
    warn: (src, msg, det) => log('WARNING', src, msg, det),
    error: (src, msg, det) => log('ERROR', src, msg, det),
    getLocalEntries,
    getCounts,
    setCountsFromServer,
    clearLocal,
    updateFooterBadge,
  };

  ES.logger = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
