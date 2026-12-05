import math
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD_DIR = os.path.join(ROOT, "build")
ICON_PATH = os.path.join(ROOT, "resources", "icon.png")

BG_VOID = (7, 5, 7)       # #070507
BG_MID = (18, 11, 16)     # #120B10
BG_CANVAS = (11, 7, 10)   # #0B070A (exact MUI_BGCOLOR)
EMBER_CRIMSON = (255, 18, 79)   # #FF124F
EMBER_RED = (255, 51, 61)       # #FF333D
EMBER_ORANGE = (255, 122, 0)    # #FF7A00
PILL_BG = (20, 14, 18)          # #140E12
TEXT_WHITE = (255, 255, 255)
TEXT_SOFT = (245, 240, 243)     # #F5F0F3
TEXT_MUTED = (196, 180, 190)    # #C4B4BE


def load_font(candidates, size):
    fonts_dir = r"C:\Windows\Fonts"
    for name in candidates:
        path = os.path.join(fonts_dir, name)
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                pass
    return ImageFont.load_default()


def lerp_color(c1, c2, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(c1[i] + (c2[i] - c1[i]) * t)) for i in range(3))


def ember_gradient_color(t):
    t = max(0.0, min(1.0, t))
    if t < 0.45:
        return lerp_color(EMBER_CRIMSON, EMBER_RED, t / 0.45)
    return lerp_color(EMBER_RED, EMBER_ORANGE, (t - 0.45) / 0.55)


def make_vertical_obsidian(width, height):
    img = Image.new("RGBA", (width, height))
    px = img.load()
    for y in range(height):
        t = y / max(1, height - 1)
        if t < 0.45:
            col = lerp_color(BG_VOID, BG_MID, t / 0.45)
        else:
            col = lerp_color(BG_MID, BG_CANVAS, (t - 0.45) / 0.55)
        rgba = col + (255,)
        for x in range(width):
            px[x, y] = rgba
    return img


def add_radial_glow(base, cx, cy, radius, color, peak_alpha):
    overlay = Image.new("RGBA", base.size, (0, 0, 0, 0))
    px = overlay.load()
    w, h = base.size
    x0 = max(0, int(cx - radius))
    x1 = min(w, int(cx + radius) + 1)
    y0 = max(0, int(cy - radius))
    y1 = min(h, int(cy + radius) + 1)
    r_sq = float(radius * radius)
    for y in range(y0, y1):
        dy = y - cy
        dy_sq = dy * dy
        for x in range(x0, x1):
            dx = x - cx
            d_sq = dx * dx + dy_sq
            if d_sq < r_sq:
                t = 1.0 - math.sqrt(d_sq) / radius
                alpha = int(peak_alpha * (t ** 2.2))
                if alpha > 0:
                    px[x, y] = color + (alpha,)
    return Image.alpha_composite(base, overlay)


def draw_filmstrip_accents(base, dimmed=False):
    w, h = base.size
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    alpha_line = 16 if dimmed else 26
    alpha_frame = 10 if dimmed else 18

    # Subtle diagonal cinematic rays
    draw.polygon(
        [(-40, 120), (w + 40, -10), (w + 40, 45), (-40, 175)],
        fill=(255, 40, 70, alpha_frame),
    )
    draw.polygon(
        [(-40, h - 140), (w + 40, h - 250), (w + 40, h - 210), (-40, h - 100)],
        fill=(255, 122, 0, alpha_frame),
    )

    # Subtle film perforations along left edge
    hole_w, hole_h = 8, 12
    for y in range(28, h - 28, 28):
        draw.rounded_rectangle(
            (10, y, 10 + hole_w, y + hole_h),
            radius=2,
            fill=(255, 255, 255, alpha_line),
        )
    return Image.alpha_composite(base, layer)


def build_ringed_logo(logo_img, size, ring_width=4, dimmed=False):
    margin = 22
    total = size + ring_width * 2 + margin * 2
    canvas = Image.new("RGBA", (total, total), (0, 0, 0, 0))
    cx = cy = total / 2.0
    outer_r = size / 2.0 + ring_width
    inner_r = size / 2.0

    # Neon glow halo behind the ring (ample margin avoids any blur box clipping)
    halo = Image.new("RGBA", (total, total), (0, 0, 0, 0))
    hdraw = ImageDraw.Draw(halo)
    glow_alpha = 85 if dimmed else 145
    hdraw.ellipse(
        (cx - outer_r - 3, cy - outer_r - 3, cx + outer_r + 3, cy + outer_r + 3),
        fill=(255, 45, 65, glow_alpha),
    )
    halo = halo.filter(ImageFilter.GaussianBlur(radius=6))
    canvas = Image.alpha_composite(canvas, halo)

    # Ember gradient ring
    ring = Image.new("RGBA", (total, total), (0, 0, 0, 0))
    rpx = ring.load()
    for y in range(total):
        for x in range(total):
            dx = x - cx + 0.5
            dy = y - cy + 0.5
            dist = math.hypot(dx, dy)
            if inner_r - 1.5 <= dist <= outer_r:
                t = (x + y) / max(1.0, (total - 1) * 2.0)
                col = ember_gradient_color(t)
                if dimmed:
                    col = lerp_color(col, BG_MID, 0.28)
                edge_alpha = 255
                if dist > outer_r - 1.2:
                    edge_alpha = int(255 * max(0.0, outer_r - dist) / 1.2)
                rpx[x, y] = col + (edge_alpha,)
    canvas = Image.alpha_composite(canvas, ring)

    # Circular clipped logo
    resized = logo_img.resize((size, size), Image.Resampling.LANCZOS)
    mask = Image.new("L", (size, size), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.ellipse((0, 0, size - 1, size - 1), fill=255)
    offset = (total - size) // 2
    canvas.paste(resized, (offset, offset), mask)
    return canvas


def draw_centered_pill(img, y_center, text, font, border_alpha=72):
    draw = ImageDraw.Draw(img)
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    pad_x = 18
    pad_y = 8
    pw = tw + pad_x * 2
    ph = th + pad_y * 2
    x0 = (img.width - pw) // 2
    y0 = y_center - ph // 2
    x1 = x0 + pw
    y1 = y0 + ph

    pill = Image.new("RGBA", img.size, (0, 0, 0, 0))
    pdraw = ImageDraw.Draw(pill)
    pdraw.rounded_rectangle(
        (x0, y0, x1, y1),
        radius=ph // 2,
        fill=PILL_BG + (225,),
        outline=(255, 255, 255, border_alpha),
        width=1,
    )
    # Subtle top highlight line
    pdraw.line(
        [(x0 + ph // 2, y0 + 1), (x1 - ph // 2, y0 + 1)],
        fill=(255, 255, 255, 42),
        width=1,
    )
    img = Image.alpha_composite(img, pill)

    draw = ImageDraw.Draw(img)
    tx = x0 + pad_x - bbox[0]
    ty = y0 + pad_y - bbox[1]
    draw.text((tx, ty), text, font=font, fill=TEXT_SOFT)
    return img


def draw_ember_divider(img, y, width_px, height_px=3, dimmed=False):
    x0 = (img.width - width_px) // 2
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    px = layer.load()
    for x in range(x0, x0 + width_px):
        t = (x - x0) / max(1, width_px - 1)
        col = ember_gradient_color(t)
        if dimmed:
            col = lerp_color(col, BG_MID, 0.35)
        edge_fade = min(1.0, min(t, 1.0 - t) / 0.12)
        alpha = int(235 * edge_fade)
        for dy in range(height_px):
            px[x, y + dy] = col + (alpha,)
    return Image.alpha_composite(img, layer)


def blend_right_edge_to_canvas(img, fade_px=20):
    w, h = img.size
    px = img.load()
    start_x = max(0, w - fade_px)
    for x in range(start_x, w):
        t = (x - start_x) / max(1, fade_px - 1)
        for y in range(h):
            r, g, b, _ = px[x, y]
            nr, ng, nb = lerp_color((r, g, b), BG_CANVAS, t)
            px[x, y] = (nr, ng, nb, 255)
    return img


def generate_sidebar(logo_img, out_path, pill_text, bottom_text, dimmed=False):
    w, h = 530, 850
    img = make_vertical_obsidian(w, h)
    img = draw_filmstrip_accents(img, dimmed=dimmed)

    # Radial cinema glows
    img = add_radial_glow(
        img, w * 0.48, 250, 240, EMBER_CRIMSON, 48 if dimmed else 88
    )
    img = add_radial_glow(
        img, w * 0.56, 315, 190, EMBER_ORANGE, 30 if dimmed else 58
    )
    img = add_radial_glow(
        img, w * 0.45, 760, 160, EMBER_CRIMSON, 18 if dimmed else 32
    )

    # Larger, ultra-sharp ringed logo
    ringed = build_ringed_logo(logo_img, size=206, ring_width=5, dimmed=dimmed)
    lx = (w - ringed.width) // 2 - 6
    ly = 128
    img.alpha_composite(ringed, (lx, ly))

    # Fonts (sized so 2x -> 1x GDI downscale at 100% DPI remains super crisp)
    font_title = load_font(["segoeuib.ttf", "bahnschrift.ttf", "arialbd.ttf"], 50)
    font_pill = load_font(["segoeuib.ttf", "bahnschrift.ttf", "arialbd.ttf"], 20)
    font_sub = load_font(["segoeuib.ttf", "segoeui.ttf", "arial.ttf"], 24)
    font_tag = load_font(["segoeuib.ttf", "segoeui.ttf", "arial.ttf"], 20)

    # Brand title
    draw = ImageDraw.Draw(img)
    title = "HDREZKA"
    tb = draw.textbbox((0, 0), title, font=font_title)
    tw = tb[2] - tb[0]
    tx = (w - tw) // 2 - tb[0] - 6
    ty = 398 - tb[1]
    draw.text((tx, ty + 3), title, font=font_title, fill=(0, 0, 0, 185))
    draw.text((tx, ty), title, font=font_title, fill=TEXT_WHITE)

    # Pill badge
    img = draw_centered_pill(img, 486, pill_text, font_pill, border_alpha=88)

    # Ember gradient divider
    img = draw_ember_divider(img, 546, 260, height_px=4, dimmed=dimmed)

    # Bottom subtitle
    draw = ImageDraw.Draw(img)
    sb = draw.textbbox((0, 0), bottom_text, font=font_sub)
    sw = sb[2] - sb[0]
    sx = (w - sw) // 2 - sb[0] - 6
    sy = 582 - sb[1]
    draw.text((sx, sy), bottom_text, font=font_sub, fill=TEXT_SOFT)

    # Bottom cinema edition tag
    tag = "NEON EMBER CINEMA"
    tgb = draw.textbbox((0, 0), tag, font=font_tag)
    tgw = tgb[2] - tgb[0]
    tgx = (w - tgw) // 2 - tgb[0] - 6
    tgy = h - 62 - tgb[1]
    draw.text((tgx, tgy), tag, font=font_tag, fill=(196, 180, 190))

    # Bottom accent line
    img = draw_ember_divider(img, h - 26, 170, height_px=3, dimmed=True)

    # Seamless blend on right edge into exact #0B070A
    img = blend_right_edge_to_canvas(img, fade_px=32)

    img.convert("RGB").save(out_path, format="BMP")
    print(f"Generated {out_path} ({w}x{h})")


def generate_header(logo_img, out_path):
    w, h = 440, 164
    img = Image.new("RGBA", (w, h), BG_CANVAS + (255,))

    # Subtle radial crimson-ember aura on right side only (left stays pure #0B070A)
    img = add_radial_glow(img, w - 82, h // 2 - 2, 108, EMBER_CRIMSON, 68)
    img = add_radial_glow(img, w - 58, h // 2 + 10, 74, EMBER_ORANGE, 44)

    # Enforce pure #0B070A on far left so header image blends invisibly with MUI_BGCOLOR
    px = img.load()
    for x in range(0, 110):
        t = x / 110.0
        for y in range(h):
            r, g, b, _ = px[x, y]
            px[x, y] = lerp_color(BG_CANVAS, (r, g, b), t) + (255,)

    # Crisp ringed logo on the right
    ringed = build_ringed_logo(logo_img, size=98, ring_width=3, dimmed=False)
    lx = w - ringed.width - 14
    ly = (h - ringed.height) // 2 - 1
    img.alpha_composite(ringed, (lx, ly))

    # Bottom-right 3px Neon Ember accent bar fading smoothly to #0B070A on the left
    bar = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bpx = bar.load()
    for x in range(60, w):
        t = (x - 60) / max(1, w - 61)
        col = ember_gradient_color(t)
        alpha = int(235 * (t ** 1.4))
        for dy in range(3):
            bpx[x, h - 3 + dy] = col + (alpha,)
    img = Image.alpha_composite(img, bar)

    img.convert("RGB").save(out_path, format="BMP")
    print(f"Generated {out_path} ({w}x{h})")


def main():
    os.makedirs(BUILD_DIR, exist_ok=True)
    if not os.path.exists(ICON_PATH):
        raise FileNotFoundError(f"Missing icon at {ICON_PATH}")

    logo_img = Image.open(ICON_PATH).convert("RGBA")
    generate_sidebar(
        logo_img,
        os.path.join(BUILD_DIR, "installerSidebar.bmp"),
        pill_text="WINDOWS PC",
        bottom_text="Full HD  ·  4K  ·  Sync",
        dimmed=False,
    )
    generate_sidebar(
        logo_img,
        os.path.join(BUILD_DIR, "uninstallerSidebar.bmp"),
        pill_text="UNINSTALL",
        bottom_text="HDREZKA  ·  Setup",
        dimmed=True,
    )
    generate_header(
        logo_img,
        os.path.join(BUILD_DIR, "installerHeader.bmp"),
    )


if __name__ == "__main__":
    main()
