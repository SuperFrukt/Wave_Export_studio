"""
Автоматизированная релизная сборка Export Studio (PyInstaller onedir + портативный .zip).

Запуск:
  & "D:/_study/проект/export_studio/.venv/Scripts/python.exe" packaging/build_release.py
"""

from __future__ import annotations

import argparse
from importlib import metadata as importlib_metadata
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
SPEC_PATH = os.path.join(SCRIPT_DIR, "export_studio.spec")
ICON_PATH = os.path.join(SCRIPT_DIR, "export_studio.ico")
DIST_ROOT = os.path.join(PROJECT_ROOT, "dist")
BUILD_ROOT = os.path.join(PROJECT_ROOT, "build")
APP_DIR = os.path.join(DIST_ROOT, "ExportStudio")
EXE_PATH = os.path.join(APP_DIR, "ExportStudio.exe")


def get_version() -> str:
    try:
        return importlib_metadata.version("export-studio")
    except Exception:
        return "0.2.0"


def ensure_pyinstaller() -> None:
    try:
        import PyInstaller  # noqa: F401
    except ImportError as exc:
        raise SystemExit(
            "PyInstaller не установлен в текущем Python-окружении.\n"
            f"Установите его командой: {sys.executable} -m pip install pyinstaller"
        ) from exc


def ensure_icon(regen: bool = False) -> None:
    if os.path.exists(ICON_PATH) and not regen:
        return
    from generate_icon import generate_ico

    generated = generate_ico(ICON_PATH)
    print(f"[build] Иконка сгенерирована: {generated}")


def run_pyinstaller() -> None:
    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--clean",
        "--noconfirm",
        "--distpath",
        DIST_ROOT,
        "--workpath",
        BUILD_ROOT,
        SPEC_PATH,
    ]
    print(f"[build] Запуск: {' '.join(cmd)}")
    proc = subprocess.run(cmd, cwd=PROJECT_ROOT)
    if proc.returncode != 0:
        raise SystemExit(f"Ошибка сборки PyInstaller (код {proc.returncode})")


def copy_user_extras() -> None:
    for name in ("USER_GUIDE.md", "LICENSE", "README.md"):
        src = os.path.join(PROJECT_ROOT, name)
        if os.path.exists(src):
            shutil.copy2(src, os.path.join(APP_DIR, name))

    samples_src = os.path.join(PROJECT_ROOT, "sample_snapshots")
    samples_dst = os.path.join(APP_DIR, "sample_snapshots")
    if os.path.isdir(samples_src):
        if os.path.exists(samples_dst):
            shutil.rmtree(samples_dst)
        shutil.copytree(
            samples_src,
            samples_dst,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
    print(f"[build] Пользовательские файлы скопированы в: {APP_DIR}")


def run_smoke_test() -> dict:
    if not os.path.exists(EXE_PATH):
        raise SystemExit(f"Не найден собранный исполняемый файл: {EXE_PATH}")

    with tempfile.TemporaryDirectory() as tmpdir:
        out_json = os.path.join(tmpdir, "self_check.json")
        cmd = [EXE_PATH, "--self-check", "--self-check-out", out_json]
        print(f"[smoke] Запуск проверки: {' '.join(cmd)}")
        proc = subprocess.run(cmd, timeout=60)
        if not os.path.exists(out_json):
            raise SystemExit(
                f"Smoke-тест не создал отчёт {out_json} (код возврата {proc.returncode})."
            )
        with open(out_json, "r", encoding="utf-8") as f:
            report = json.load(f)
        print("[smoke] Результат самопроверки:")
        print(json.dumps(report, ensure_ascii=False, indent=2))
        if proc.returncode != 0 or not report.get("success"):
            raise SystemExit("Smoke-тест собранного ExportStudio.exe завершился с ошибкой!")
        return report


def pack_portable_zip(version: str) -> str:
    zip_name = f"ExportStudio-v{version}-win64.zip"
    zip_path = os.path.join(DIST_ROOT, zip_name)
    if os.path.exists(zip_path):
        os.remove(zip_path)

    print(f"[pack] Создание портативного архива: {zip_path}")
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for root, _, files in os.walk(APP_DIR):
            for fname in files:
                full = os.path.join(root, fname)
                rel = os.path.relpath(full, DIST_ROOT)
                zf.write(full, arcname=rel)
    return zip_path


def dir_size_mb(path: str) -> float:
    total = 0
    for root, _, files in os.walk(path):
        for f in files:
            total += os.path.getsize(os.path.join(root, f))
    return total / (1024 * 1024)


def main() -> int:
    parser = argparse.ArgumentParser(description="Релизная сборка Export Studio")
    parser.add_argument("--regen-icon", action="store_true", help="Перегенерировать export_studio.ico")
    parser.add_argument("--skip-zip", action="store_true", help="Не упаковывать портативный .zip")
    parser.add_argument("--skip-smoke", action="store_true", help="Пропустить smoke-тест .exe")
    args = parser.parse_args()

    sys.path.insert(0, SCRIPT_DIR)
    ensure_pyinstaller()
    ensure_icon(regen=args.regen_icon)
    run_pyinstaller()
    copy_user_extras()

    if not args.skip_smoke:
        run_smoke_test()

    version = get_version()
    exe_mb = os.path.getsize(EXE_PATH) / (1024 * 1024)
    folder_mb = dir_size_mb(APP_DIR)
    print(f"\n[done] Исполняемый файл: {EXE_PATH} ({exe_mb:.1f} МБ)")
    print(f"[done] Папка релиза:     {APP_DIR} ({folder_mb:.1f} МБ)")

    if not args.skip_zip:
        zip_path = pack_portable_zip(version)
        zip_mb = os.path.getsize(zip_path) / (1024 * 1024)
        print(f"[done] Портативный ZIP:  {zip_path} ({zip_mb:.1f} МБ)")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
