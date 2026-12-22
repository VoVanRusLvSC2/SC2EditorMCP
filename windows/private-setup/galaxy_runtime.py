"""Copy the production dependency closure of a built Galaxy Toolkit workspace."""
import json
import shutil
from pathlib import Path

PACKAGES = (
    "sc2-galaxy-lang", "sc2-layout-lang", "sc2-xml", "sc2-mod", "sc2-trigger", "sc2-data", "sc2-text",
)


def dependency(package, name, workspace):
    if not name or "\\" in name or any(part in (".", "..", "") for part in name.split("/")):
        raise ValueError(f"Unexpected dependency name: {name}")
    directory = package
    while directory.is_relative_to(workspace):
        candidate = directory / "node_modules" / name
        if (candidate / "package.json").is_file():
            resolved = candidate.resolve(strict=True)
            resolved.relative_to(workspace)
            return resolved
        directory = directory.parent
    return None


def stage_galaxy(workspace, destination, layout, links):
    directories = {(workspace / "packages" / name).resolve(): destination / "packages" / name for name in PACKAGES}
    queue = list(directories)
    for source in queue:
        output = directories[source]
        shutil.copytree(source, output, ignore=shutil.ignore_patterns(
            "node_modules", ".git", ".npmrc", ".env", ".cache", "*.tsbuildinfo",
        ))
        meta = json.loads((source / "package.json").read_text(encoding="utf-8-sig"))
        optional = set(meta.get("optionalDependencies", {}))
        optional.update(n for n,v in meta.get("peerDependenciesMeta", {}).items() if v.get("optional"))
        names = set(meta.get("dependencies", {})) | set(meta.get("peerDependencies", {})) | optional
        for name in sorted(names):
            target = dependency(source, name, workspace)
            if target is None:
                if name in optional:
                    continue
                raise ValueError(f"Missing dependency {name} for {meta['name']}")
            if target not in directories:
                directories[target] = destination / "store" / f"p{len(directories):04d}"
                queue.append(target)
            link = output / "node_modules" / name
            link.parent.mkdir(parents=True, exist_ok=True)
            links.append([link.relative_to(layout).as_posix(), directories[target].relative_to(layout).as_posix()])
    for name in ("LICENSE", "README.md", "pnpm-lock.yaml"):
        if (workspace / name).is_file():
            shutil.copyfile(workspace / name, destination / name)
