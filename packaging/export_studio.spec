# -*- mode: python ; coding: utf-8 -*-
"""
Спецификация PyInstaller для релизной сборки Export Studio (onedir, Windows x64).
Запуск через: python packaging/build_release.py
"""

import os
from PyInstaller.utils.hooks import collect_all

spec_dir = os.path.abspath(SPECPATH)
project_root = os.path.abspath(os.path.join(spec_dir, ".."))
entry_script = os.path.join(project_root, "export_studio", "__main__.py")
web_dir = os.path.join(project_root, "export_studio", "web")
icon_path = os.path.join(spec_dir, "export_studio.ico")
version_path = os.path.join(spec_dir, "version_info.txt")

datas = [(web_dir, os.path.join("export_studio", "web"))]
binaries = []
hiddenimports = [
    "webview.platforms.winforms",
    "webview.platforms.edgechromium",
    "clr",
    "bottle",
    "proxy_tools",
    "matplotlib.backends.backend_agg",
    "PIL.PngImagePlugin",
    "PIL.JpegImagePlugin",
    "PIL.PdfImagePlugin",
    "export_studio.engine.decimation",
    "export_studio.logging_setup",
    "export_studio.diagnostics",
    "export_studio.project",
    "export_studio.snapshot_io",
]

for pkg in ("webview", "pythonnet", "clr_loader"):
    pkg_datas, pkg_bins, pkg_hidden = collect_all(pkg)
    datas += pkg_datas
    binaries += pkg_bins
    hiddenimports += pkg_hidden

excludes = [
    "tkinter",
    "_tkinter",
    "customtkinter",
    "PyQt5",
    "PyQt6",
    "PySide2",
    "PySide6",
    "scipy",
    "IPython",
    "jupyter",
    "notebook",
    "pytest",
    "matplotlib.tests",
    "numpy.testing",
]

a = Analysis(
    [entry_script],
    pathex=[project_root],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="ExportStudio",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    icon=icon_path if os.path.exists(icon_path) else None,
    version=version_path if os.path.exists(version_path) else None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="ExportStudio",
)
