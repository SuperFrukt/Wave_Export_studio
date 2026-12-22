"""
Подсистема структурированного логирования Export Studio.

Обеспечивает единый журнал событий Python-бэкенда и JavaScript-фронтенда:
- ротация лог-файлов (`RotatingFileHandler`, UTF-8);
- потокобезопасный кольцевой буфер в памяти (`RingBufferHandler`) для просмотра в UI;
- санитизация приватных данных (путей пользователя и токенов);
- опциональный перехват неперехваченных исключений `sys.excepthook` и `threading.excepthook`.
"""

from __future__ import annotations

from collections import deque
from dataclasses import asdict, dataclass
from datetime import datetime
import logging
from logging.handlers import RotatingFileHandler
import os
import re
import sys
import threading
from typing import Any, Callable, Deque, Dict, List, Optional


APP_LOGGER_NAME = "export_studio"
DEFAULT_LOG_DIR = os.path.join(os.path.expanduser("~"), ".export_studio", "logs")
LOG_FILENAME = "export_studio.log"
DEFAULT_MAX_BYTES = 5 * 1024 * 1024
DEFAULT_BACKUP_COUNT = 5
RING_BUFFER_MAXLEN = 2000

_WIN_USER_PATH_RE = re.compile(r"([A-Za-z]:\\Users\\)([^\\/:*?\"<>|\r\n]+)", re.IGNORECASE)
_WIN_USER_FWD_RE = re.compile(r"([A-Za-z]:/Users/)([^/\\:*?\"<>|\r\n]+)", re.IGNORECASE)
_MAC_USER_PATH_RE = re.compile(r"(/Users/)([^/\s\"']+)")
_LINUX_USER_PATH_RE = re.compile(r"(/home/)([^/\s\"']+)")
_BEARER_RE = re.compile(r"(Authorization\s*:\s*Bearer\s+)(\S+)", re.IGNORECASE)
_SECRET_KV_RE = re.compile(
    r"\b(token|api[_-]?key|password|passwd|secret)\s*([=:])\s*(['\"]?)([^\s'\",;&]+)\3",
    re.IGNORECASE,
)

_LEVEL_MAP = {
    "ALL": logging.NOTSET,
    "DEBUG": logging.DEBUG,
    "INFO": logging.INFO,
    "WARNING": logging.WARNING,
    "WARN": logging.WARNING,
    "ERROR": logging.ERROR,
    "CRITICAL": logging.CRITICAL,
}


@dataclass
class LogEntry:
    """Единичная запись журнала в кольцевом буфере."""

    timestamp: str
    level: str
    logger: str
    source: str
    message: str
    traceback: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    def format_line(self) -> str:
        base = f"{self.timestamp} [{self.level:<8}] [{self.source}] {self.logger}: {self.message}"
        if self.traceback:
            return f"{base}\n{self.traceback.rstrip()}"
        return base


class RingBufferHandler(logging.Handler):
    """Потокобезопасный кольцевой буфер последних записей лога в памяти."""

    def __init__(self, maxlen: int = RING_BUFFER_MAXLEN) -> None:
        super().__init__(level=logging.DEBUG)
        self._buffer: Deque[LogEntry] = deque(maxlen=maxlen)
        self._lock = threading.Lock()
        self._error_count = 0
        self._warning_count = 0

    def emit(self, record: logging.LogRecord) -> None:
        try:
            ts = datetime.fromtimestamp(record.created).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]
            source = str(getattr(record, "log_source", None) or ("web" if record.name.startswith(f"{APP_LOGGER_NAME}.web") else "python"))
            message = record.getMessage()
            tb_text = ""
            if record.exc_info:
                fmt = self.formatter or logging.Formatter()
                tb_text = fmt.formatException(record.exc_info)
            elif getattr(record, "details", None):
                tb_text = str(record.details)

            entry = LogEntry(
                timestamp=ts,
                level=record.levelname,
                logger=record.name,
                source=source,
                message=message,
                traceback=tb_text,
            )
            with self._lock:
                self._buffer.append(entry)
                if record.levelno >= logging.ERROR:
                    self._error_count += 1
                elif record.levelno >= logging.WARNING:
                    self._warning_count += 1
        except Exception:
            self.handleError(record)

    def get_entries(
        self,
        min_level: str = "DEBUG",
        search: str = "",
        limit: int = 500,
        anonymize: bool = False,
    ) -> List[Dict[str, Any]]:
        """Возвращает отфильтрованные записи журнала (от старых к новым)."""
        threshold = _LEVEL_MAP.get(str(min_level or "DEBUG").upper(), logging.DEBUG)
        needle = str(search or "").strip().lower()
        safe_limit = max(1, min(int(limit or 500), 2000))

        with self._lock:
            items = list(self._buffer)

        filtered: List[Dict[str, Any]] = []
        for entry in items:
            lvl_no = _LEVEL_MAP.get(entry.level, logging.DEBUG)
            if lvl_no < threshold:
                continue
            if needle:
                hay = f"{entry.timestamp} {entry.level} {entry.source} {entry.logger} {entry.message} {entry.traceback}".lower()
                if needle not in hay:
                    continue
            d = entry.to_dict()
            if anonymize:
                d["message"] = sanitize_text(d["message"])
                if d["traceback"]:
                    d["traceback"] = sanitize_text(d["traceback"])
            filtered.append(d)

        if len(filtered) > safe_limit:
            filtered = filtered[-safe_limit:]
        return filtered

    def format_all_text(self, anonymize: bool = False) -> str:
        """Возвращает все записи буфера в виде единого текста."""
        with self._lock:
            lines = [entry.format_line() for entry in self._buffer]
        text = "\n".join(lines)
        return sanitize_text(text) if anonymize else text

    def get_counts(self) -> Dict[str, int]:
        with self._lock:
            return {
                "errors": self._error_count,
                "warnings": self._warning_count,
                "buffered": len(self._buffer),
            }

    def clear(self) -> None:
        """Очищает отображаемый буфер в памяти (файлы логов на диске не затрагиваются)."""
        with self._lock:
            self._buffer.clear()
            self._error_count = 0
            self._warning_count = 0


def sanitize_text(text: str) -> str:
    """Маскирует имя пользователя ОС в путях и типовые секреты/токены."""
    if not text:
        return ""
    out = str(text)
    home = os.path.expanduser("~")
    if home and len(home) > 2:
        out = out.replace(home, "<USER_HOME>")
        home_fwd = home.replace("\\", "/")
        if home_fwd != home:
            out = out.replace(home_fwd, "<USER_HOME>")

    out = _WIN_USER_PATH_RE.sub(r"\1<USER>", out)
    out = _WIN_USER_FWD_RE.sub(r"\1<USER>", out)
    out = _MAC_USER_PATH_RE.sub(r"\1<USER>", out)
    out = _LINUX_USER_PATH_RE.sub(r"\1<USER>", out)
    out = _BEARER_RE.sub(r"\1<REDACTED>", out)
    out = _SECRET_KV_RE.sub(r"\1\2\3<REDACTED>\3", out)
    return out


_lock = threading.Lock()
_ring_handler: Optional[RingBufferHandler] = None
_file_handler: Optional[RotatingFileHandler] = None
_console_handler: Optional[logging.StreamHandler] = None
_active_log_dir: Optional[str] = None
_active_log_file: Optional[str] = None
_prev_sys_excepthook: Optional[Callable[..., Any]] = None
_prev_threading_excepthook: Optional[Callable[..., Any]] = None
_hooks_installed = False


class _SourceFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        if not hasattr(record, "log_source"):
            record.log_source = "web" if record.name.startswith(f"{APP_LOGGER_NAME}.web") else "python"
        return super().format(record)


def _resolve_log_dir(log_dir: Optional[str] = None) -> str:
    return os.path.abspath(log_dir or os.environ.get("EXPORT_STUDIO_LOG_DIR") or DEFAULT_LOG_DIR)


def _install_exception_hooks() -> None:
    global _hooks_installed, _prev_sys_excepthook, _prev_threading_excepthook
    if _hooks_installed:
        return

    _prev_sys_excepthook = sys.excepthook

    def _sys_hook(exc_type, exc_value, exc_tb):
        if issubclass(exc_type, KeyboardInterrupt):
            if _prev_sys_excepthook:
                _prev_sys_excepthook(exc_type, exc_value, exc_tb)
            return
        logging.getLogger(APP_LOGGER_NAME).critical(
            "Неперехваченное исключение",
            exc_info=(exc_type, exc_value, exc_tb),
        )
        if _prev_sys_excepthook:
            _prev_sys_excepthook(exc_type, exc_value, exc_tb)

    sys.excepthook = _sys_hook

    if hasattr(threading, "excepthook"):
        _prev_threading_excepthook = threading.excepthook

        def _thread_hook(args):
            if issubclass(args.exc_type, KeyboardInterrupt):
                return
            logging.getLogger(APP_LOGGER_NAME).critical(
                "Неперехваченное исключение в потоке '%s'",
                getattr(args.thread, "name", "unknown"),
                exc_info=(args.exc_type, args.exc_value, args.exc_traceback),
            )
            if _prev_threading_excepthook:
                _prev_threading_excepthook(args)

        threading.excepthook = _thread_hook

    _hooks_installed = True


def _restore_exception_hooks() -> None:
    global _hooks_installed, _prev_sys_excepthook, _prev_threading_excepthook
    if not _hooks_installed:
        return
    if _prev_sys_excepthook is not None:
        sys.excepthook = _prev_sys_excepthook
        _prev_sys_excepthook = None
    if _prev_threading_excepthook is not None and hasattr(threading, "excepthook"):
        threading.excepthook = _prev_threading_excepthook
        _prev_threading_excepthook = None
    _hooks_installed = False


def setup_logging(
    log_dir: Optional[str] = None,
    debug: bool = False,
    install_excepthook: bool = False,
    console: bool = False,
    max_bytes: int = DEFAULT_MAX_BYTES,
    backup_count: int = DEFAULT_BACKUP_COUNT,
) -> logging.Logger:
    """
    Идемпотентно настраивает корневой логгер `export_studio`.

    При передаче нового `log_dir` аккуратно закрывает и заменяет файловый хендлер
    (важно для корректного освобождения файлов на Windows).
    """
    global _ring_handler, _file_handler, _console_handler, _active_log_dir, _active_log_file

    target_dir = _resolve_log_dir(log_dir)
    target_file = os.path.join(target_dir, LOG_FILENAME)
    fmt = _SourceFormatter(
        fmt="%(asctime)s [%(levelname)-8s] [%(log_source)s] %(name)s: %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    with _lock:
        logger = logging.getLogger(APP_LOGGER_NAME)
        logger.setLevel(logging.DEBUG)
        logger.propagate = False

        if _ring_handler is None:
            _ring_handler = RingBufferHandler(maxlen=RING_BUFFER_MAXLEN)
            _ring_handler.setFormatter(fmt)
        if _ring_handler not in logger.handlers:
            logger.addHandler(_ring_handler)

        need_new_file = (
            _file_handler is None
            or _file_handler not in logger.handlers
            or _active_log_file != target_file
        )
        if need_new_file:
            if _file_handler is not None:
                if _file_handler in logger.handlers:
                    logger.removeHandler(_file_handler)
                try:
                    _file_handler.close()
                except Exception:
                    pass
                _file_handler = None

            try:
                os.makedirs(target_dir, exist_ok=True)
                fh = RotatingFileHandler(
                    target_file,
                    maxBytes=max_bytes,
                    backupCount=backup_count,
                    encoding="utf-8",
                )
                fh.setLevel(logging.DEBUG)
                fh.setFormatter(fmt)
                logger.addHandler(fh)
                _file_handler = fh
                _active_log_dir = target_dir
                _active_log_file = target_file
            except Exception:
                _active_log_dir = target_dir
                _active_log_file = None

        want_console = bool(console or debug)
        if want_console and sys.stderr is not None:
            if _console_handler is None:
                ch = logging.StreamHandler()
                ch.setFormatter(fmt)
                _console_handler = ch
            _console_handler.setLevel(logging.DEBUG if debug else logging.INFO)
            if _console_handler not in logger.handlers:
                logger.addHandler(_console_handler)
        elif _console_handler is not None and _console_handler in logger.handlers:
            logger.removeHandler(_console_handler)

    if install_excepthook:
        _install_exception_hooks()

    return logger


def shutdown_logging() -> None:
    """Закрывает файловые хендлеры и восстанавливает хуки исключений."""
    global _file_handler, _console_handler, _active_log_file, _active_log_dir
    with _lock:
        logger = logging.getLogger(APP_LOGGER_NAME)
        if _file_handler is not None:
            if _file_handler in logger.handlers:
                logger.removeHandler(_file_handler)
            try:
                _file_handler.flush()
                _file_handler.close()
            except Exception:
                pass
            _file_handler = None
        if _console_handler is not None and _console_handler in logger.handlers:
            logger.removeHandler(_console_handler)
        _console_handler = None
        _active_log_file = None
        _active_log_dir = None
    _restore_exception_hooks()


def get_logger(name: Optional[str] = None) -> logging.Logger:
    """Возвращает дочерний логгер внутри пространства имён `export_studio`."""
    if not name:
        return logging.getLogger(APP_LOGGER_NAME)
    if name == APP_LOGGER_NAME or name.startswith(f"{APP_LOGGER_NAME}."):
        return logging.getLogger(name)
    return logging.getLogger(f"{APP_LOGGER_NAME}.{name}")


def get_ring_buffer() -> RingBufferHandler:
    """Возвращает активный кольцевой буфер (создаёт при необходимости без файлового I/O)."""
    global _ring_handler
    with _lock:
        if _ring_handler is None:
            _ring_handler = RingBufferHandler(maxlen=RING_BUFFER_MAXLEN)
            logger = logging.getLogger(APP_LOGGER_NAME)
            logger.setLevel(logging.DEBUG)
            logger.propagate = False
            logger.addHandler(_ring_handler)
        return _ring_handler


def get_log_dir() -> str:
    return _active_log_dir or _resolve_log_dir()


def get_log_file_path() -> Optional[str]:
    return _active_log_file
