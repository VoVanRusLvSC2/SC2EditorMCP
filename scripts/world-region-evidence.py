"""Verify local campaign component manifests and measure region event geometry.

Run with an extracted campaign study directory. Outputs aggregate JSON only.
No archives, region coordinates, scripts or scenario identifiers are redistributed.
"""
from pathlib import Path
import hashlib
import json
import math
import re
import statistics
import sys
import xml.etree.ElementTree as ET


def measure(root, row):
    mid = row["id"]
    if not re.fullmatch("[a-z0-9_]+", mid):
        raise ValueError(mid)
    folder = root / "evidence" / "wol" / mid
    components = {}

    def read(name):
        data = (folder / name).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        expected = row["observed"][name]
        if digest != expected["sha256"] or len(data) != expected["length"]:
            raise ValueError(f"{mid}/{name} component mismatch")
        components[name] = digest
        return data.decode("utf-8-sig")

    galaxy = read("mapscript.galaxy")
    regions = ET.fromstring(read("regions"))
    terrain = ET.fromstring(read("t3terrain.xml"))
    active = re.sub(r'//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\])*"', ' ', galaxy, flags=re.S)
    references = set(re.findall(r'\bRegionFromId\(\s*(\d+)\s*\)', active))
    events = re.findall(r'\bTriggerAddEventUnitRegion\([^;\n]*?\bRegionFromId\(\s*(\d+)\s*\)\s*,\s*true\s*\)', active)
    regions_by_id = {r.attrib["id"]: r for r in regions.findall("region")}
    if len(regions_by_id) != len(regions.findall("region")):
        raise ValueError(f"duplicate region in {mid}")
    samples = []
    for rid in sorted(set(events) & regions_by_id.keys()):
        shapes = regions_by_id[rid].findall("shape")
        if len(shapes) != 1 or shapes[0].get("type") != "circle":
            continue
        shape = shapes[0]
        center = tuple(map(float, shape.find("center").attrib["value"].split(",")))
        radius = float(shape.find("radius").attrib["value"])
        if len(center) != 2 or not all(map(math.isfinite, (*center, radius))) or radius <= 0:
            raise ValueError(f"invalid circle in {mid}")
        samples.append((center, radius))
    spacing = [min(math.dist(p, q) for j, (q, _) in enumerate(samples) if j != i)
               for i, (p, _) in enumerate(samples) if len(samples) > 1]
    return dict(id=mid, components=components, regions=len(regions_by_id),
                ramps=len(terrain.findall(".//ramp")), directRegions=len(references),
                missingRegions=len(references - regions_by_id.keys()),
                entryBindings=len(events), entryRegions=len(set(events)),
                singleCircles=len(samples),
                medianRadius=round(statistics.median(r for _, r in samples), 2) if samples else None,
                medianNeighbour=round(statistics.median(spacing), 2) if spacing else None)


if __name__ == "__main__":
    root = Path(sys.argv[1])
    rows = json.loads((root / "sources.json").read_text("utf-8-sig"))
    result = [measure(root, r) for r in rows if r["campaign"] == "wol"]
    if len(result) != len(set(r["id"] for r in result)):
        raise ValueError("duplicate source")
    print(json.dumps(result, indent=2))
