from __future__ import annotations

import argparse
import json
import os
import struct
import zlib


PRESETS = {
    "cool_warm_day": {
        "display_name": "冷暗暖亮",
        "shadow": (0.24, 0.42, 0.38),
        "mid": (0.55, 0.64, 0.40),
        "light": (1.0, 0.78, 0.46),
        "saturation": 1.14,
        "contrast": 1.06,
        "warmth": 0.08,
    },
    "fresh_saturated": {
        "display_name": "清爽高饱和",
        "shadow": (0.28, 0.48, 0.48),
        "mid": (0.62, 0.78, 0.48),
        "light": (1.0, 0.88, 0.54),
        "saturation": 1.28,
        "contrast": 1.1,
        "warmth": 0.04,
    },
    "soft_low_contrast": {
        "display_name": "柔和低对比",
        "shadow": (0.38, 0.48, 0.46),
        "mid": (0.66, 0.70, 0.52),
        "light": (0.92, 0.80, 0.58),
        "saturation": 0.92,
        "contrast": 0.86,
        "warmth": 0.02,
    },
}


def parse_args():
    argv = []
    import sys

    if "--" in sys.argv:
        argv = sys.argv[sys.argv.index("--") + 1 :]
    else:
        argv = sys.argv[1:]
    parser = argparse.ArgumentParser(description="Create stylized BaseColor and Ramp textures.")
    parser.add_argument("--input-model", default="")
    parser.add_argument("--source-texture", required=True)
    parser.add_argument("--material-name", required=True)
    parser.add_argument("--preset", default="cool_warm_day", choices=sorted(PRESETS))
    parser.add_argument("--output-dir", required=True)
    return parser.parse_args(argv)


def main():
    args = parse_args()
    if args.input_model and not os.path.exists(args.input_model):
        raise FileNotFoundError("输入模型不存在: " + args.input_model)
    if not os.path.exists(args.source_texture):
        raise FileNotFoundError("BaseColor贴图不存在: " + args.source_texture)
    os.makedirs(args.output_dir, exist_ok=True)

    material_name = sanitize_name(args.material_name)
    preset = PRESETS[args.preset]
    image = load_image(args.source_texture)
    base_path = os.path.join(args.output_dir, f"{material_name}_{args.preset}_BaseColor_Stylized.png")
    ramp_path = os.path.join(args.output_dir, f"{material_name}_{args.preset}_Ramp.png")
    report_path = os.path.join(args.output_dir, f"{material_name}_{args.preset}_style_report.json")

    write_png(base_path, image["width"], image["height"], style_pixels(image["pixels"], preset))
    write_png(ramp_path, 16, 1, build_ramp_pixels(preset, 16, 1))

    report = {
        "ok": True,
        "input_model": args.input_model,
        "source_texture": args.source_texture,
        "material_name": material_name,
        "preset": args.preset,
        "preset_name": preset["display_name"],
        "output_basecolor": base_path,
        "output_ramp": ramp_path,
        "source_size": [image["width"], image["height"]],
    }
    with open(report_path, "w", encoding="utf-8") as writer:
        json.dump(report, writer, ensure_ascii=False, indent=2)
    print(json.dumps({"ok": True, "report_file": report_path, "output_basecolor": base_path, "output_ramp": ramp_path}, ensure_ascii=False))


def sanitize_name(value):
    cleaned = "".join(ch if ch.isalnum() or ch in ("_", "-", ".") else "_" for ch in value.strip())
    return cleaned or "Material"


def load_image(path):
    try:
        import bpy

        image = bpy.data.images.load(path, check_existing=False)
        width, height = image.size
        pixels = list(image.pixels)
        result = []
        for index in range(0, len(pixels), 4):
            result.append((to_byte(pixels[index]), to_byte(pixels[index + 1]), to_byte(pixels[index + 2]), to_byte(pixels[index + 3])))
        bpy.data.images.remove(image)
        return {"width": int(width), "height": int(height), "pixels": result}
    except Exception:
        if not path.lower().endswith(".png"):
            raise ValueError("普通 Python 验证路径仅支持 PNG；请用 Blender 处理此贴图格式。")
        return load_png(path)


def style_pixels(pixels, preset):
    styled = []
    for red, green, blue, alpha in pixels:
        r = red / 255.0
        g = green / 255.0
        b = blue / 255.0
        luma = clamp01(r * 0.299 + g * 0.587 + b * 0.114)
        ramp = sample_ramp(luma, preset)
        r = adjust_channel(r, luma, preset["saturation"], preset["contrast"])
        g = adjust_channel(g, luma, preset["saturation"], preset["contrast"])
        b = adjust_channel(b, luma, preset["saturation"], preset["contrast"])
        warmth = preset["warmth"] * smoothstep(0.35, 1.0, luma)
        styled.append((
            to_byte(clamp01(r * lerp(0.86, 1.12, ramp[0]) + warmth)),
            to_byte(clamp01(g * lerp(0.9, 1.06, ramp[1]))),
            to_byte(clamp01(b * lerp(1.08, 0.9, ramp[2]) - warmth * 0.35)),
            alpha,
        ))
    return styled


def adjust_channel(value, luma, saturation, contrast):
    return clamp01((luma + (value - luma) * saturation - 0.5) * contrast + 0.5)


def build_ramp_pixels(preset, width, height):
    pixels = []
    for _y in range(height):
        for x in range(width):
            color = sample_ramp(x / max(width - 1, 1), preset)
            pixels.append((to_byte(color[0]), to_byte(color[1]), to_byte(color[2]), 255))
    return pixels


def sample_ramp(t, preset):
    t = clamp01(t)
    if t < 0.5:
        return lerp3(preset["shadow"], preset["mid"], smoothstep(0.0, 0.5, t))
    return lerp3(preset["mid"], preset["light"], smoothstep(0.5, 1.0, t))


def lerp3(a, b, t):
    return (lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t))


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(edge0, edge1, x):
    t = clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def clamp01(value):
    return max(0.0, min(1.0, value))


def to_byte(value):
    return max(0, min(255, int(round(value * 255.0))))


def load_png(path):
    with open(path, "rb") as reader:
        data = reader.read()
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("不是有效 PNG: " + path)
    offset = 8
    width = height = bit_depth = color_type = None
    idat = bytearray()
    while offset < len(data):
        length = struct.unpack(">I", data[offset : offset + 4])[0]
        chunk_type = data[offset + 4 : offset + 8]
        chunk_data = data[offset + 8 : offset + 8 + length]
        offset += 12 + length
        if chunk_type == b"IHDR":
            width, height, bit_depth, color_type, _c, _f, _i = struct.unpack(">IIBBBBB", chunk_data)
        elif chunk_type == b"IDAT":
            idat.extend(chunk_data)
        elif chunk_type == b"IEND":
            break
    if bit_depth != 8 or color_type not in (2, 6):
        raise ValueError("仅支持 8-bit RGB/RGBA PNG")
    channels = 4 if color_type == 6 else 3
    stride = width * channels
    raw = zlib.decompress(bytes(idat))
    previous = bytes(stride)
    position = 0
    pixels = []
    for _y in range(height):
        filter_type = raw[position]
        position += 1
        row = bytearray(raw[position : position + stride])
        position += stride
        unfilter_row(row, previous, filter_type, channels)
        previous = bytes(row)
        for x in range(width):
            base = x * channels
            alpha = row[base + 3] if channels == 4 else 255
            pixels.append((row[base], row[base + 1], row[base + 2], alpha))
    return {"width": width, "height": height, "pixels": pixels}


def unfilter_row(row, previous, filter_type, bpp):
    for i in range(len(row)):
        left = row[i - bpp] if i >= bpp else 0
        up = previous[i]
        up_left = previous[i - bpp] if i >= bpp else 0
        if filter_type == 0:
            value = row[i]
        elif filter_type == 1:
            value = row[i] + left
        elif filter_type == 2:
            value = row[i] + up
        elif filter_type == 3:
            value = row[i] + ((left + up) // 2)
        elif filter_type == 4:
            value = row[i] + paeth(left, up, up_left)
        else:
            raise ValueError("不支持的 PNG filter: " + str(filter_type))
        row[i] = value & 0xFF


def paeth(a, b, c):
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def write_png(path, width, height, pixels):
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        start = y * width
        for r, g, b, a in pixels[start : start + width]:
            raw.extend((r, g, b, a))
    data = b"\x89PNG\r\n\x1a\n"
    data += png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
    data += png_chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    data += png_chunk(b"IEND", b"")
    with open(path, "wb") as writer:
        writer.write(data)


def png_chunk(chunk_type, data):
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", zlib.crc32(chunk_type + data) & 0xFFFFFFFF)


if __name__ == "__main__":
    main()
