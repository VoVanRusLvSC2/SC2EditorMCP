"""Install the optional, pinned offline encounter dependencies. No archive scripts run."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / ".modkit-runtime" / "encounter"
MODKIT = "4fd8a9573a50a69ae0a59a2442d6fa78e9c45dff0b715c8ba9936ba2b8208aed"
RESEARCH = "1595395b5ad8287c62b48326427d21adadf44e7d39a777bc2474e869a1088751"


def archive(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Unrecognized archive {path.name}. Check the pinned version.")
    return zipfile.ZipFile(io.BytesIO(data))


def write(base, relative, data):
    dest = (base / relative).resolve()
    dest.relative_to(base.resolve())
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)


def install_modkit(z, staging):
    with tempfile.TemporaryDirectory(dir=staging) as tmp:
        base = Path(tmp)
        for f in z.infolist():
            name = f.filename.partition("/")[2]
            if f.is_dir():
                continue
            if name == "LICENSE" or name.startswith("licenses/"):
                write(staging, name, z.read(f))
            if name.startswith(("starcraft2/modules/data/", "starcraft2/modules/strings/shared/", "starcraft2/modules/layout/shared/", "starcraft2/modules/style/shared/", "starcraft2/shared/")) and name.endswith((".ts", ".js", ".json")):
                write(base, name, z.read(f))
            for package in ("codec-kit", "core", "sdk"):
                if not name.startswith("vendor/modkit-" + package + "-"):
                    continue
                with tarfile.open(fileobj=io.BytesIO(z.read(f))) as tar:
                    for m in tar:
                        local = m.name.removeprefix("package/")
                        if not m.isfile():
                            continue
                        if local.startswith("LICENSE"):
                            write(staging, "licenses/" + package + "-" + local, tar.extractfile(m).read())
                        if local == "package.json" or local.startswith("dist/"):
                            write(base / "node_modules/@modkit" / package, local, tar.extractfile(m).read())
        subprocess.run(["node", "scripts/build-encounter.mjs", tmp, str(staging / "modkit.cjs")],
                       cwd=ROOT, check=True)


def install_research(z, staging):
    def load(name):
        return json.loads(z.read("sc2-ida-mcp-setup/" + name))

    def entries(kind):
        for table in load("docs/ui/frame-" + kind + "-catalog.json")["tables"]:
            yield from table["entries"]

    data = {
        "natives": [[r["name"], r["arity"]] for r in load("output/galaxy-native-binding-96921.json")["rows"]],
        "hookups": [[t["type_name"], h["path"], h["required"], t["isBlizzardRestricted"]]
                    for t in entries("type") for h in t["hookups"]],
        "properties": [[t["class"], p["name"], p["readonly"], p.get("valueType"), t["isBlizzardRestricted"]]
                       for t in entries("class") for p in t["own_properties"]],
        "timing": [[e["kind"], e["duration_s"], e["gaps_loops"]]
                   for key in ("timer_rounding", "periodic_data")
                   for e in load("output/sim_timing/" + key + "_96921.json")["events"].values()],
    }
    print({key: len(rows) for key, rows in data.items()})
    write(staging, "reference.json", json.dumps(data, separators=(",", ":"), sort_keys=True).encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("modkit", type=Path)
    parser.add_argument("research", type=Path)
    args = parser.parse_args()
    DEST.mkdir(parents=True, exist_ok=True)
    with archive(args.modkit, MODKIT) as modkit, archive(args.research, RESEARCH) as research:
        with tempfile.TemporaryDirectory(dir=DEST) as temp:
            staging = Path(temp)
            install_research(research, staging)
            install_modkit(modkit, staging)
            expected = {
                "reference.json": "0110742f445730fac5b08bf6d11cd93defa811b4e63b99676580bb1a1bf7d255",
                "modkit.cjs": "9371985f5d83e6b83b1a66c4e7eb998fff56a99d3405cdae7710496af7ec4163",
            }
            for name, digest in expected.items():
                if hashlib.sha256((staging / name).read_bytes()).hexdigest() != digest:
                    raise ValueError(f"Unexpected {name} content. Check the locked build tools.")
                print(name, digest)
            for f in staging.rglob("*"):
                if f.is_file():
                    target = DEST / f.relative_to(staging)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    f.replace(target)


if __name__ == "__main__":
    main()
