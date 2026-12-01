"""Build and verify a derived SC2 unit through the installed SC2 MCP tools."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET


CATALOG = "Base.SC2Data/GameData/WorkflowUnits.xml"
PRESENTATION = {
    "model": "Model",
    "icon": "UnitIcon",
    "wireframe": "Wireframe/Image",
}


class WorkflowError(Exception):
    pass


class Mcp:
    def __init__(self, command, cwd, workspace, environment, log):
        self.command = command
        self.cwd = cwd
        self.environment = {**environment, "SC2_UI_ROOT": str(workspace)}
        self.log = log
        self.sequence = 0

    def __enter__(self):
        with self.log.open("wb") as stderr:
            self.process = subprocess.Popen(
                self.command,
                cwd=self.cwd,
                env=self.environment,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=stderr,
                text=True,
                encoding="utf-8",
            )
        try:
            self.rpc("initialize", {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": {"name": "sc2-unit-workflow", "version": "1"},
            })
            self.send({"method": "notifications/initialized"})
        except BaseException:
            self.__exit__(None, None, None)
            raise
        return self

    def __exit__(self, *_):
        self.process.stdin.close()
        try:
            self.process.wait(timeout=45)
        except subprocess.TimeoutExpired:
            self.process.terminate()
            self.process.wait(timeout=10)
        finally:
            self.process.stdout.close()

    def send(self, request):
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", **request}) + "\n")
        self.process.stdin.flush()

    def rpc(self, method, params):
        self.sequence += 1
        self.send({"id": self.sequence, "method": method, "params": params})
        for line in self.process.stdout:
            response = json.loads(line)
            if response.get("id") == self.sequence:
                if "error" in response:
                    raise WorkflowError(f"{method}: {response['error']['message']}")
                return response["result"]
        raise WorkflowError(f"MCP exited before {method}. See {self.log}")

    def call(self, name, arguments, *, allow_failure=False):
        reply = self.rpc("tools/call", {"name": name, "arguments": arguments})
        body = next(
            (item["text"] for item in reply.get("content", []) if item["type"] == "text"),
            "{}",
        )
        try:
            result = json.loads(body)
        except ValueError:
            raise WorkflowError(f"{name}: {body}") from None
        if not isinstance(result, dict):
            raise WorkflowError(f"{name}: expected an object response")
        if not allow_failure and (reply.get("isError") or result.get("accepted") is False):
            raise WorkflowError(f"{name}: {json.dumps(result, ensure_ascii=False)[:3000]}")
        return result


def presentation_for(map_dir, copies):
    catalog = ET.parse(map_dir / CATALOG)
    result = []
    for copy in copies:
        unit_id = copy["id"]
        actor = catalog.find(f"CActorUnit[@unitName='{unit_id}']")
        if actor is None:
            raise WorkflowError(f"{unit_id}: duplicate has no independent unit actor")
        fields = {}
        for label, path in PRESENTATION.items():
            field = actor.find(path)
            if field is None or not field.get("value"):
                raise WorkflowError(f"{unit_id}: source does not provide an explicit {path}")
            fields[label] = field.get("value")
        for label, path in [
            ("groupIcon", "GroupIcon/Image"),
            ("portrait", "PortraitModel"),
            ("portraitActor", "PortraitActor"),
        ]:
            field = actor.find(path)
            if field is not None and field.get("value"):
                fields[label] = field.get("value")
        if not ("portrait" in fields or "portraitActor" in fields):
            raise WorkflowError(f"{unit_id}: source does not provide an explicit portrait reference")
        result.append({"from": copy["from"], "unit": unit_id, "actor": actor.get("id"), **fields})
    return result


def save_game_results(output, result):
    checks = []
    for row in result.get("steps", []):
        body = row["result"]
        check = {"id": row["id"], "tool": row["method"], "status": body.get("status")}
        for key in ("matched", "reason", "error"):
            if key in body:
                check[key] = body[key]
        if "assertion" in row:
            check["assertion"] = row["assertion"]
            check["status"] = "failed"
        if "unit" in body and isinstance(body["unit"], dict):
            check["unit"] = {
                key: body["unit"][key] for key in ("type", "life", "z") if key in body["unit"]
            }
        if row["method"] == "game.capture" and body.get("status") == "ok":
            file = output / f"{len(checks) + 1:02d}-capture.png"
            shutil.copyfile(body["path"], file)
            check["capture"] = file.name
        checks.append(check)
    return checks


def game_command(mcp_root, toolkit, binaries, release, work):
    integration = mcp_root / "dist/integrations/game"
    bootstrap = subprocess.check_output([
        "node", "--input-type=module", "--eval",
        """const [runtime, compatibility, home, binaries, release] = process.argv.slice(1);
const {verifyGameRuntime} = await import(runtime);
await verifyGameRuntime(home, binaries, {requiredRelease: release});
const {gameMpqCompatibilityBootstrap} = await import(compatibility);
process.stdout.write(gameMpqCompatibilityBootstrap);""",
        (integration / "runtime.js").as_uri(),
        (integration / "mpqCompatibility.js").as_uri(),
        str(toolkit), str(binaries), release,
    ], cwd=mcp_root, text=True, encoding="utf-8", timeout=60)
    return [
        sys.executable, "-c", bootstrap, str(toolkit / "app/mcp_server.py"),
        "--work", str(work), "--binaries", str(binaries),
    ]


def run(manifest, config, server, toolkit, game_exe, environment, output, report):
    source = (manifest.parent / config["sourceMap"]).resolve(strict=True)
    if source.suffix.lower() != ".sc2map" or not source.is_file():
        raise WorkflowError("sourceMap must be a saved .SC2Map file")
    input_copy = output / "source.SC2Map"
    shutil.copyfile(source, input_copy)
    report["sourceSha256"] = hashlib.sha256(input_copy.read_bytes()).hexdigest()
    author_command = ["node", str(server)]
    mcp_root = server.parent.parent
    print("Importing map copy", flush=True)
    with Mcp(author_command, mcp_root, output, environment, output / "import.log") as mcp:
        mcp.call("map.import", {"archive": input_copy.name, "directory": "Map", "dryRun": False})
    map_dir = output / "Map"

    with Mcp(author_command, mcp_root, map_dir, environment, output / "mcp.log") as mcp:
        print("Duplicating the unit package", flush=True)
        authored = mcp.call("data.apply", {
            "file": CATALOG,
            "operations": [{"op": "recipe.unitCopy", **copy} for copy in config["copies"]],
            "authoringPolicy": config.get("catalogPolicy", "strict"),
            "dryRun": False,
            "stage": False,
        })
        report["catalogAuthoring"] = authored.get("authoring")
        report["copies"] = presentation_for(map_dir, config["copies"])
        packed = ".sc2mcp-output/Workflow.SC2Map"
        mcp.call("map.export", {"archive": packed, "dryRun": False})
        report["packedMapInfo"] = mcp.call("map.archive.inspect", {"archive": packed}).get("mapInfo")
        if (report["packedMapInfo"] or {}).get("status") not in {"checked", "partial"}:
            raise WorkflowError("Packed MapInfo failed validation; inspect packedMapInfo in report.json")

    game = game_command(
        mcp_root, toolkit,
        Path(environment.get("SC2_GAME_BINARIES", toolkit / "bin")).resolve(),
        environment["SC2_GAME_REQUIRED_RELEASE"], output / "native",
    )
    packed_map = map_dir / packed
    packed_hash = hashlib.sha256(packed_map.read_bytes()).hexdigest()
    with Mcp(game, toolkit, map_dir, environment, output / "game.log") as mcp:
        print("Launching one SC2 session", flush=True)
        report["gameLaunchAttempts"] = 1
        try:
            attached = mcp.call("game.attach", {
                "map": str(packed_map), "exe": str(game_exe),
                "render_backend": config.get("renderBackend", "auto"), "timeout": 120,
            })
            if attached.get("status") != "ok" or attached.get("mapConfirmed") is not True:
                raise WorkflowError("The game did not confirm the exported map")
            report["gameLaunches"] = 1
            result = mcp.call(
                "game.test.run", {"steps": config["steps"], "restart": False}, allow_failure=True
            )
            report["checks"] = save_game_results(output, result)
            report["gameVerdict"] = result.get("status")
            if result.get("status") != "passed":
                raise WorkflowError(f"Game checks: {result.get('status', result.get('error', 'unknown'))}")
        finally:
            detached = mcp.call("game.detach", {}, allow_failure=True)
            report["detached"] = detached.get("status") == "ok"
        if not report["detached"]:
            raise WorkflowError("The game bridge could not confirm cleanup")

    if hashlib.sha256(packed_map.read_bytes()).hexdigest() != packed_hash:
        raise WorkflowError("The tested map changed during verification")
    published = output / "Workflow.SC2Map"
    shutil.copyfile(packed_map, published)
    report["map"] = published.name
    report["mapSha256"] = hashlib.sha256(published.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--mcp-root", type=Path, default=os.environ.get("SC2_EDITOR_MCP_ROOT"))
    parser.add_argument("--game-toolkit", type=Path, default=os.environ.get("SC2_GAME_TOOLKIT_HOME"))
    parser.add_argument("--game-exe", type=Path, default=os.environ.get("SC2_GAME_EXE"))
    storage = Path(os.environ.get("SC2_MCP_TEST_ROOT", tempfile.gettempdir()))
    parser.add_argument("--output", type=Path, default=storage / "SC2-workflow")
    args = parser.parse_args()
    if args.mcp_root is None or args.game_toolkit is None or args.game_exe is None:
        parser.error("provide --mcp-root, --game-toolkit and --game-exe or their environment variables")
    server = args.mcp_root.resolve() / "dist/index.js"
    toolkit = args.game_toolkit.resolve()
    game_exe = args.game_exe.resolve()
    if not server.is_file() or not (toolkit / "app/mcp_server.py").is_file() or not game_exe.is_file():
        parser.error("the SC2 MCP build, game toolkit or game executable was not found")
    try:
        manifest = args.manifest.resolve(strict=True)
        config = json.loads(manifest.read_text(encoding="utf-8-sig"))
        if not isinstance(config, dict) or not isinstance(config.get("sourceMap"), str):
            raise WorkflowError("manifest requires a sourceMap path")
        copies = config.get("copies")
        steps = config.get("steps")
        if not isinstance(copies, list) or not 1 <= len(copies) <= 500:
            raise WorkflowError("manifest requires 1–500 unit copies")
        if not isinstance(steps, list) or not 1 <= len(steps) <= 64:
            raise WorkflowError("manifest requires 1–64 game steps")
        if any(
            not isinstance(copy, dict)
            or not isinstance(copy.get("id"), str)
            or not isinstance(copy.get("from"), str)
            or "op" in copy
            for copy in copies
        ):
            raise WorkflowError("each copy requires string 'id' and 'from' fields")
        if len({copy["id"] for copy in copies}) != len(copies):
            raise WorkflowError("copy IDs must be distinct")
        if any(not isinstance(step, dict) or not isinstance(step.get("method"), str) for step in steps):
            raise WorkflowError("each game step needs a method")
    except (OSError, ValueError, WorkflowError) as error:
        parser.error(str(error))
    environment = {
        **os.environ,
        "SC2_MCP_MODULES": "data,map,casc,game",
        "SC2_GAME_TOOLKIT_HOME": str(toolkit),
        "SC2_GAME_ALLOW_LAUNCH": "1",
        "SC2_GAME_PYTHON": sys.executable,
        "SC2_GAME_REQUIRED_RELEASE": os.environ.get("SC2_GAME_REQUIRED_RELEASE", "v0.1.0-dev.12"),
    }
    args.output.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(prefix="run-", dir=args.output.resolve()))
    report = {"status": "failed", "source": config["sourceMap"], "gameLaunches": 0}
    try:
        run(manifest, config, server, toolkit, game_exe, environment, output, report)
        report["status"] = "passed"
    except (WorkflowError, OSError, KeyError, ValueError, subprocess.SubprocessError) as error:
        report["error"] = str(error)
        print(error, file=sys.stderr)
    finally:
        path = output / "report.json"
        path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(path, flush=True)
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(main())
