"""Use short relocatable names for pnpm's physical stores inside the staged ModKit tree."""
from pathlib import Path, PurePosixPath


def shorten_store(layout, links):
    base = PurePosixPath("extras/ModKit-Blizzard/node_modules/.pnpm")
    store = layout.joinpath(*base.parts)
    names = sorted(p.name for p in store.iterdir() if p.is_dir() and p.name != "node_modules")
    mapped = {name: f"p{i:04d}" for i, name in enumerate(names)}
    if set(names) & set(mapped.values()):
        raise ValueError("Unexpected existing short store names")
    for old, new in mapped.items():
        (store / old).rename(store / new)

    def convert(value):
        file = PurePosixPath(value)
        if file.is_relative_to(base):
            rest = file.relative_to(base).parts
            if rest and rest[0] in mapped:
                return str(base.joinpath(mapped[rest[0]], *rest[1:]))
        return value

    return [[convert(source), convert(target)] for source, target in links]
