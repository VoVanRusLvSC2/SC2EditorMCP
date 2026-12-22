"""Prepare the relocatable runtime directories used by setup.iss on Windows."""
import argparse
import hashlib
import json
from galaxy_runtime import stage_galaxy
from short_store import shorten_store
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path

GALAXY_REVISION = "95d1ff82b8e89fb0078c4b8e5e6622271b927b94"
GAME_ADAPTER = "cdf5d25db2f41beff99cf35928fc58d1fda3968f34dfd6a66fd081918d21a91b"
SKIP_NAMES = {".git", ".github", ".agents", ".cache", ".turbo", "__pycache__", ".npmrc", ".env"}


def require_hash(file, expected):
    with file.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != expected:
        raise ValueError(f"Hash mismatch: {file.name}")


def stage_workspace(root, destination, layout, links):
    def visit(source, output):
        relative = source.relative_to(root)
        if source.name in SKIP_NAMES or source.name.endswith((".log", ".pdb", ".tsbuildinfo")):
            return
        if source.name == ".bin" and "node_modules" in relative.parts:
            return
        if source.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            target = source.resolve(strict=True)
            relative_target = target.relative_to(root)
            if target.is_dir():
                links.append([
                    output.relative_to(layout).as_posix(),
                    (destination / relative_target).relative_to(layout).as_posix(),
                ])
                return
            source = target
        if source.is_dir():
            output.mkdir()
            for child in source.iterdir():
                visit(child, output / child.name)
        else:
            shutil.copyfile(source, output)

    visit(root, destination)


def stage_helper(root, destination):
    receipt = json.loads((root / "release.json").read_text(encoding="utf-8-sig"))
    if not re.fullmatch(r"installed-[\w-]+", receipt["folder"]):
        raise ValueError("Invalid Data Helper receipt directory")
    folder = (root / receipt["folder"]).resolve(strict=True)
    folder.relative_to(root)
    require_hash(folder / "SC2DataCollectionProbe.exe", receipt["probeHash"])
    shutil.copytree(folder, destination / "installed-offline",
                    ignore=shutil.ignore_patterns("logs", "*.log", "*.pdb"))
    receipt["folder"] = "installed-offline"
    (destination / "release.json").write_text(json.dumps(receipt), encoding="utf8")


def stage_python(destination):
    root = Path(sys.base_prefix)
    destination.mkdir()
    for pattern in ("python.exe", "python*.dll", "vcruntime*.dll", "LICENSE*"):
        for file in root.glob(pattern):
            shutil.copyfile(file, destination / file.name)
    shutil.copytree(root / "DLLs", destination / "DLLs")
    shutil.copytree(root / "Lib", destination / "Lib", ignore=shutil.ignore_patterns(
        "site-packages", "__pycache__", "test", "tests", "idlelib", "tkinter", "turtledemo", "ensurepip",
    ))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("layout", "galaxy", "modkit", "data-helper", "game-adapter"):
        parser.add_argument("--" + name, required=True, type=Path)
    args = parser.parse_args()
    galaxy = args.galaxy.resolve(strict=True)
    revision = subprocess.check_output(["git", "-C", galaxy, "rev-parse", "HEAD"], text=True).strip()
    if revision != GALAXY_REVISION:
        raise ValueError("Unexpected Galaxy Toolkit revision")
    require_hash(args.game_adapter, GAME_ADAPTER)
    layout = args.layout.resolve()
    extras = layout / "extras"
    extras.mkdir(parents=True, exist_ok=True)
    links = []
    stage_workspace(args.modkit.resolve(strict=True), extras / "ModKit-Blizzard", layout, links)
    links = shorten_store(layout, links)
    stage_galaxy(galaxy, extras / "Galaxy", layout, links)
    (layout / "toolkit-links.json").write_text(json.dumps(links), encoding="utf8")
    stage_helper(args.data_helper.resolve(strict=True), extras / "DataHelper")
    stage_python(extras / "Python")
    shutil.copyfile(args.game_adapter, extras / "SC2GameAdapter.exe")


if __name__ == "__main__":
    main()
