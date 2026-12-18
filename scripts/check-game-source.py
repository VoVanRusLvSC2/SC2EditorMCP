"""Stage only the reviewed source archive for offline comparison. Never install code."""
import hashlib
import json
from pathlib import Path
import sys
import zipfile


def stage(archive):
    root = Path(__file__).resolve().parents[1]
    pin = json.loads((root / "game-toolkit-release.json").read_text("utf8"))["sourceCandidate"]
    if archive.stat().st_size != pin["bytes"]:
        raise ValueError("Wrong archive size")
    data = archive.read_bytes()
    if hashlib.sha256(data).hexdigest() != pin["sha256"]:
        raise ValueError("Wrong source archive digest")
    import io
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        if source.comment.decode("ascii") != pin["revision"]:
            raise ValueError("Wrong source revision")
        for name in ("MULTIVERSION.md", "app/mcp_server.py", "implementation-status.json"):
            source.read("SC2GameToolkit-main/" + name)
    folder = root / ".game-toolkit-runtime" / "sources"
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / (pin["revision"] + ".zip")
    if target.exists():
        if target.read_bytes() != data:
            raise ValueError("Existing source cache differs")
    else:
        with target.open("xb") as output:
            output.write(data)
    print(json.dumps({"verifiedSource": pin["version"], "installed": False}))


if __name__ == "__main__":
    stage(Path(sys.argv[1]))
