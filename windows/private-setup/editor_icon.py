"""Build an installer ICO from the app icon in a local SC2 Editor EXE (Windows, Pillow)."""
import argparse
import ctypes
import io
import os
import struct
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont


def editor_icon(path):
    dll = ctypes.WinDLL("kernel32", use_last_error=True)
    pointer = ctypes.c_void_p

    def bind(name, result, *args):
        fun = getattr(dll, name)
        fun.argtypes = args
        fun.restype = result
        return fun

    load = bind("LoadLibraryExW", pointer, ctypes.c_wchar_p, pointer, ctypes.c_uint)
    find = bind("FindResourceW", pointer, pointer, pointer, pointer)
    size = bind("SizeofResource", ctypes.c_uint, pointer, pointer)
    load_resource = bind("LoadResource", pointer, pointer, pointer)
    lock = bind("LockResource", pointer, pointer)
    free = bind("FreeLibrary", ctypes.c_int, pointer)
    callback = ctypes.WINFUNCTYPE(ctypes.c_int, pointer, pointer, pointer, ctypes.c_ssize_t)
    enum = bind("EnumResourceNamesW", ctypes.c_int, pointer, pointer, callback, ctypes.c_ssize_t)
    module = load(str(path.resolve(strict=True)), None, 2)
    if not module:
        raise ctypes.WinError(ctypes.get_last_error())

    def resource(kind, name):
        handle = find(module, name, kind)
        if not handle:
            raise ctypes.WinError(ctypes.get_last_error())
        return ctypes.string_at(lock(load_resource(module, handle)), size(module, handle))

    try:
        # Windows Explorer uses the first icon group for the application's default icon.
        groups = []

        @callback
        def collect(_, kind, name, __):
            groups.append(resource(kind, name))
            return 1

        if not enum(module, 14, collect, 0) or not groups:
            raise ValueError("No application icon found")
        group = groups[0]
        count = struct.unpack_from("<H", group, 4)[0]
        offset = 6 + 16 * count
        header = bytearray(group[:6])
        frames = bytearray()
        for index in range(count):
            entry = group[6 + 14 * index:20 + 14 * index]
            frame = resource(3, struct.unpack_from("<H", entry, 12)[0])
            header.extend(entry[:12] + struct.pack("<I", offset))
            frames.extend(frame)
            offset += len(frame)
        ico = Image.open(io.BytesIO(header + frames))
        return {size: ico.ico.getimage(size).convert("RGBA") for size in ico.ico.sizes()}
    finally:
        free(module)


def apply_badge(frames, width):
    candidates = sorted(frames, key=lambda s: s[0])
    best = next((s for s in candidates if s[0] >= width), candidates[-1])
    image = frames[best].resize((width, width), Image.Resampling.LANCZOS)
    # Keep the original pixels outside the badge, including the native small-size variants.
    layer = Image.new("RGBA", (width * 4, width * 4))
    draw = ImageDraw.Draw(layer)
    w = layer.width
    x, y = round(w * .54), round(w * .59)
    draw.rounded_rectangle((x, y, w - 1, w - 1), radius=w // 20, fill="#071408",
                           outline="#9fff62", width=max(2, w // 100))
    text = "AI" if width <= 32 else "AI\nMCP"
    font_path = Path(os.environ["WINDIR"]) / "Fonts" / "segoeuib.ttf"
    font = ImageFont.truetype(str(font_path), int(w * (.27 if width <= 32 else .17)))
    box = draw.multiline_textbbox((0, 0), text, font=font, spacing=0, align="center")
    center = ((x + w - box[2] - box[0]) / 2, (y + w - box[3] - box[1]) / 2)
    draw.multiline_text(center, text, fill="#d5ffb8", font=font, spacing=0, align="center")
    image.alpha_composite(layer.resize(image.size, Image.Resampling.LANCZOS))
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("editor", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    frames = editor_icon(args.editor)
    variants = [apply_badge(frames, s) for s in (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)]
    variants[-1].save(args.output, format="ICO", sizes=[im.size for im in variants],
                      append_images=variants[:-1])
    print("Original icon sizes:", sorted(frames))


if __name__ == "__main__":
    main()
