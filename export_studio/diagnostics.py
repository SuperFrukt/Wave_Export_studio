"""
Диагностика, экспорт логов и добровольная отправка отчётов разработчику (100% Opt-In).

Никакие данные не отправляются автоматически или в фоне. Сеть используется
исключительно по явному действию пользователя.
"""

from __future__ import annotations

from datetime import datetime
from importlib import metadata as importlib_metadata
import json
import os
import platform
import subprocess
import sys
from typing import Any, Dict, List, Optional
from urllib import error as urllib_error
from urllib import parse as urllib_parse
from urllib import request as urllib_request
import webbrowser
import zipfile

from export_studio.logging_setup import (
    LOG_FILENAME,
    get_log_dir,
    get_log_file_path,
    get_logger,
    get_ring_buffer,
    sanitize_text,
)

logger = get_logger("diagnostics")

APP_VERSION = "0.2.0"
DEFAULT_GITHUB_REPO_URL = "https://github.com/SuperFrukt/Wave_Export_studio"
DEFAULT_CONFIG_PATH = os.path.join(os.path.expanduser("~"), ".export_studio", "diagnostics_config.json")


def get_app_version() -> str:
    try:
        return importlib_metadata.version("export-studio")
    except Exception:
        return APP_VERSION


def _safe_pkg_version(module_name: str, dist_name: Optional[str] = None) -> str:
    try:
        return importlib_metadata.version(dist_name or module_name)
    except Exception:
        try:
            mod = __import__(module_name)
            return str(getattr(mod, "__version__", "installed"))
        except Exception:
            return "not installed"


def load_diagnostics_config(config_path: Optional[str] = None) -> Dict[str, str]:
    """Читает пользовательскую конфигурацию каналов отправки отчётов."""
    path = config_path or DEFAULT_CONFIG_PATH
    cfg: Dict[str, str] = {
        "github_url": os.environ.get("EXPORT_STUDIO_GITHUB_URL") or DEFAULT_GITHUB_REPO_URL,
        "report_endpoint_url": os.environ.get("EXPORT_STUDIO_REPORT_URL") or "",
        "support_email": os.environ.get("EXPORT_STUDIO_SUPPORT_EMAIL") or "",
    }
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                for key in ("github_url", "report_endpoint_url", "support_email"):
                    if data.get(key):
                        cfg[key] = str(data[key]).strip()
        except Exception:
            logger.warning("Не удалось прочитать конфигурацию диагностики: %s", path, exc_info=True)
    return cfg


def collect_system_info(anonymize: bool = True) -> Dict[str, Any]:
    """Собирает техническую информацию об окружении и статистику журнала."""
    ring = get_ring_buffer()
    counts = ring.get_counts()
    log_file = get_log_file_path()
    log_size = 0
    if log_file and os.path.exists(log_file):
        try:
            log_size = int(os.path.getsize(log_file))
        except OSError:
            log_size = 0

    raw_log_path = log_file or os.path.join(get_log_dir(), LOG_FILENAME)
    info: Dict[str, Any] = {
        "app_name": "Export Studio",
        "app_version": get_app_version(),
        "timestamp": datetime.now().isoformat(timespec="seconds"),
        "python_version": sys.version.split("\n")[0],
        "platform": platform.platform(),
        "machine": platform.machine(),
        "dependencies": {
            "numpy": _safe_pkg_version("numpy"),
            "pillow": _safe_pkg_version("PIL", "pillow"),
            "matplotlib": _safe_pkg_version("matplotlib"),
            "pywebview": _safe_pkg_version("webview", "pywebview"),
        },
        "log_file": sanitize_text(raw_log_path) if anonymize else raw_log_path,
        "log_file_size_bytes": log_size,
        "session_counts": counts,
    }
    return info


def build_markdown_report(
    title: str = "",
    description: str = "",
    anonymize: bool = True,
    max_log_lines: int = 120,
    include_system_info: bool = True,
    include_logs: bool = True,
) -> str:
    """Формирует читаемый Markdown-отчёт для отправки разработчику."""
    clean_title = (title or "Отчёт об ошибке Export Studio").strip()
    clean_desc = (description or "(описание не указано)").strip()
    if anonymize:
        clean_title = sanitize_text(clean_title)
        clean_desc = sanitize_text(clean_desc)

    parts: List[str] = [f"# {clean_title}", "", "## Описание проблемы", clean_desc]

    if include_system_info:
        sys_info = collect_system_info(anonymize=anonymize)
        deps = sys_info["dependencies"]
        counts = sys_info["session_counts"]
        parts.extend(
            [
                "",
                "## Окружение",
                f"- **Версия:** Export Studio `{sys_info['app_version']}`",
                f"- **ОС:** `{sys_info['platform']}` (`{sys_info['machine']}`)",
                f"- **Python:** `{sys_info['python_version']}`",
                f"- **Пакеты:** numpy `{deps['numpy']}`, pillow `{deps['pillow']}`, matplotlib `{deps['matplotlib']}`, pywebview `{deps['pywebview']}`",
                f"- **События сессии:** ошибок `{counts['errors']}`, предупреждений `{counts['warnings']}`, записей в буфере `{counts['buffered']}`",
            ]
        )

    if include_logs:
        ring = get_ring_buffer()
        errors = ring.get_entries(min_level="ERROR", limit=20, anonymize=anonymize)
        if errors:
            parts.extend(["", "## Последние ошибки", "```text"])
            for err in errors:
                line = f"{err['timestamp']} [{err['level']}] [{err['source']}] {err['logger']}: {err['message']}"
                parts.append(line)
                if err["traceback"]:
                    parts.append(err["traceback"].rstrip())
            parts.append("```")

        tail = ring.get_entries(min_level="DEBUG", limit=max_log_lines, anonymize=anonymize)
        if tail:
            parts.extend(["", f"## Фрагмент журнала (последние {len(tail)} записей)", "```text"])
            for row in tail:
                line = f"{row['timestamp']} [{row['level']}] [{row['source']}] {row['logger']}: {row['message']}"
                parts.append(line)
            parts.append("```")

    return "\n".join(parts)


def _collect_log_files(log_dir: Optional[str] = None) -> List[str]:
    target_dir = log_dir or get_log_dir()
    if not os.path.isdir(target_dir):
        return []
    files: List[str] = []
    for name in sorted(os.listdir(target_dir)):
        if name == LOG_FILENAME or name.startswith(f"{LOG_FILENAME}."):
            full = os.path.join(target_dir, name)
            if os.path.isfile(full):
                files.append(full)
    return files


def default_diagnostics_filename(ext: str = ".zip") -> str:
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    safe_ext = ext if ext.startswith(".") else f".{ext}"
    return f"export_studio_diagnostics_{stamp}{safe_ext}"


def export_diagnostics_bundle(
    output_path: str,
    anonymize: bool = True,
    include_logs: bool = True,
    include_template: bool = False,
    template_dict: Optional[Dict[str, Any]] = None,
    title: str = "",
    description: str = "",
    log_dir: Optional[str] = None,
) -> str:
    """
    Экспортирует диагностический архив (`.zip`) или объединённый лог-файл (`.log`/`.txt`).
    Измерительные массивы (осциллограммы/снимки) НИКОГДА не включаются.
    """
    abs_path = os.path.abspath(output_path)
    parent = os.path.dirname(abs_path)
    if parent:
        os.makedirs(parent, exist_ok=True)

    ext = os.path.splitext(abs_path)[1].lower()
    if ext in (".log", ".txt"):
        chunks: List[str] = []
        if include_logs:
            log_files = _collect_log_files(log_dir)
            if log_files:
                for lf in log_files:
                    with open(lf, "r", encoding="utf-8", errors="replace") as f:
                        content = f.read()
                    chunks.append(f"=== {os.path.basename(lf)} ===\n{content}")
            else:
                chunks.append(get_ring_buffer().format_all_text(anonymize=False))
        combined = "\n\n".join(chunks)
        if anonymize:
            combined = sanitize_text(combined)
        with open(abs_path, "w", encoding="utf-8") as out:
            out.write(combined)
        logger.info("Экспортирован текстовый лог: %s", abs_path)
        return abs_path

    if ext != ".zip":
        abs_path = f"{abs_path}.zip"

    report_md = build_markdown_report(
        title=title,
        description=description,
        anonymize=anonymize,
        max_log_lines=400,
        include_system_info=True,
        include_logs=include_logs,
    )
    sys_info = collect_system_info(anonymize=anonymize)

    with zipfile.ZipFile(abs_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("report.md", report_md.encode("utf-8"))
        zf.writestr("system_info.json", json.dumps(sys_info, ensure_ascii=False, indent=2).encode("utf-8"))

        if include_logs:
            log_files = _collect_log_files(log_dir)
            if log_files:
                for lf in log_files:
                    with open(lf, "r", encoding="utf-8", errors="replace") as f:
                        content = f.read()
                    if anonymize:
                        content = sanitize_text(content)
                    zf.writestr(f"logs/{os.path.basename(lf)}", content.encode("utf-8"))
            else:
                buf_text = get_ring_buffer().format_all_text(anonymize=anonymize)
                zf.writestr(f"logs/{LOG_FILENAME}", buf_text.encode("utf-8"))

        if include_template and template_dict is not None:
            tmpl_json = json.dumps(template_dict, ensure_ascii=False, indent=2)
            if anonymize:
                tmpl_json = sanitize_text(tmpl_json)
            zf.writestr("layout_template.json", tmpl_json.encode("utf-8"))

    logger.info("Экспортирован диагностический архив: %s", abs_path)
    return abs_path


def build_github_issue_url(
    title: str = "",
    description: str = "",
    anonymize: bool = True,
    repo_url: Optional[str] = None,
    max_body_chars: int = 5000,
    include_logs: bool = True,
) -> str:
    """Формирует URL создания предзаполненного GitHub Issue с безопасным лимитом длины."""
    base_url = (repo_url or load_diagnostics_config()["github_url"] or DEFAULT_GITHUB_REPO_URL).rstrip("/")
    issue_title = (title or "Ошибка в Export Studio").strip()
    if anonymize:
        issue_title = sanitize_text(issue_title)

    body = build_markdown_report(
        title=issue_title,
        description=description,
        anonymize=anonymize,
        max_log_lines=60,
        include_system_info=True,
        include_logs=include_logs,
    )
    footer = "\n\n> Прикрепите сохранённый диагностический архив `.zip`, если проблема требует полного журнала."
    if len(body) + len(footer) > max_body_chars:
        cut = max(200, max_body_chars - len(footer) - 40)
        body = body[:cut] + "\n... (текст обрезан по лимиту URL)"
    body += footer

    query = urllib_parse.urlencode({"title": issue_title, "body": body})
    return f"{base_url}/issues/new?{query}"


def open_github_issue_in_browser(
    title: str = "",
    description: str = "",
    anonymize: bool = True,
    repo_url: Optional[str] = None,
    include_logs: bool = True,
) -> Dict[str, Any]:
    """Открывает страницу создания предзаполненного GitHub Issue в браузере."""
    try:
        url = build_github_issue_url(
            title=title,
            description=description,
            anonymize=anonymize,
            repo_url=repo_url,
            include_logs=include_logs,
        )
        opened = bool(webbrowser.open(url))
        logger.info("Открыт GitHub Issue в браузере (opened=%s)", opened)
        return {"success": True, "url": url, "opened": opened}
    except Exception as exc:
        logger.exception("Не удалось открыть GitHub Issue в браузере")
        return {"success": False, "error": str(exc)}


def build_mailto_url(
    email: str,
    title: str = "",
    description: str = "",
    anonymize: bool = True,
    max_body_chars: int = 1800,
) -> str:
    """Формирует `mailto:` ссылку для отправки отчёта по электронной почте."""
    subject = (title or "Отчёт об ошибке Export Studio").strip()
    if anonymize:
        subject = sanitize_text(subject)
    body = build_markdown_report(
        title=subject,
        description=description,
        anonymize=anonymize,
        max_log_lines=30,
        include_system_info=True,
        include_logs=True,
    )
    if len(body) > max_body_chars:
        body = body[: max_body_chars - 30] + "\n... (обрезано)"
    query = urllib_parse.urlencode({"subject": subject, "body": body})
    return f"mailto:{email}?{query}"


def send_report_to_endpoint(
    endpoint_url: str,
    title: str = "",
    description: str = "",
    anonymize: bool = True,
    include_logs: bool = True,
    include_template: bool = False,
    template_dict: Optional[Dict[str, Any]] = None,
    timeout: int = 15,
) -> Dict[str, Any]:
    """
    Добровольно отправляет JSON-отчёт об ошибке на указанный HTTP/HTTPS endpoint.
    """
    url = str(endpoint_url or "").strip()
    parsed = urllib_parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return {"success": False, "error": "Некорректный URL endpoint (разрешены только http:// и https://)"}

    sys_info = collect_system_info(anonymize=anonymize)
    report_md = build_markdown_report(
        title=title,
        description=description,
        anonymize=anonymize,
        max_log_lines=200,
        include_system_info=True,
        include_logs=include_logs,
    )
    payload: Dict[str, Any] = {
        "title": sanitize_text(title) if anonymize else title,
        "description": sanitize_text(description) if anonymize else description,
        "system_info": sys_info,
        "report_markdown": report_md,
        "recent_logs": get_ring_buffer().get_entries(min_level="DEBUG", limit=200, anonymize=anonymize)
        if include_logs
        else [],
    }
    if include_template and template_dict is not None:
        tmpl_str = json.dumps(template_dict, ensure_ascii=False)
        payload["template"] = json.loads(sanitize_text(tmpl_str)) if anonymize else template_dict

    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib_request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "User-Agent": f"ExportStudio/{get_app_version()}",
        },
    )
    try:
        with urllib_request.urlopen(req, timeout=timeout) as resp:
            status = int(getattr(resp, "status", 200))
            body = resp.read(2048).decode("utf-8", errors="replace")
        logger.info("Отчёт об ошибке отправлен на endpoint (%s): HTTP %s", url, status)
        return {"success": True, "status": status, "response": body}
    except urllib_error.HTTPError as exc:
        logger.warning("Ошибка HTTP при отправке отчёта (%s): %s", url, exc.code)
        return {"success": False, "status": int(exc.code), "error": f"HTTP {exc.code}: {exc.reason}"}
    except Exception as exc:
        logger.exception("Не удалось отправить отчёт на endpoint: %s", url)
        return {"success": False, "error": str(exc)}


def open_logs_directory(log_dir: Optional[str] = None) -> Dict[str, Any]:
    """Открывает папку с лог-файлами в системном файловом менеджере."""
    target = os.path.abspath(log_dir or get_log_dir())
    try:
        os.makedirs(target, exist_ok=True)
        if sys.platform.startswith("win"):
            os.startfile(target)  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            subprocess.Popen(["open", target])
        else:
            subprocess.Popen(["xdg-open", target])
        return {"success": True, "path": target}
    except Exception as exc:
        logger.exception("Не удалось открыть папку логов: %s", target)
        return {"success": False, "error": str(exc)}
