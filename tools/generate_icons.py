"""Generate opaque PNG fallbacks for the EZ-DIT SVG install mark."""

from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
ICON_DIR = ROOT / "icons"
SCALE = 4


def scaled(points, factor):
    return [(round(x * factor), round(y * factor)) for x, y in points]


def draw_line(draw, points, fill, width, factor, joint="curve"):
    draw.line(scaled(points, factor), fill=fill, width=round(width * factor), joint=joint)


def render_icon(size, destination, maskable=False):
    canvas_size = size * SCALE
    factor = canvas_size / 512
    image = Image.new("RGB", (canvas_size, canvas_size), "#090d12")
    draw = ImageDraw.Draw(image)

    if not maskable:
        radius = round(104 * factor)
        draw.rounded_rectangle((0, 0, canvas_size - 1, canvas_size - 1), radius=radius, fill="#090d12")
        shield = [
            (256, 59), (413, 117), (413, 232), (407, 286), (386, 339),
            (344, 391), (300, 430), (256, 453), (212, 430), (168, 391),
            (126, 339), (105, 286), (99, 232), (99, 117),
        ]
        shield_width = 19
        e_segments = [[(163, 163), (259, 163)], [(163, 163), (163, 350)], [(163, 256), (240, 256)], [(163, 350), (259, 350)]]
        z_segments = [[(296, 163), (373, 163), (290, 350), (381, 350)]]
        letter_width = 29
        lightning = [(267, 112), (232, 224), (272, 224), (240, 317)]
        lightning_width = 14
    else:
        circle_box = tuple(round(value * factor) for value in (51, 51, 461, 461))
        draw.ellipse(circle_box, fill="#0d141d")
        shield = [
            (256, 92), (386, 140), (386, 235), (381, 279), (363, 323),
            (328, 366), (292, 399), (256, 418), (220, 399), (184, 366),
            (149, 323), (131, 279), (126, 235), (126, 140),
        ]
        shield_width = 16
        e_segments = [[(179, 178), (259, 178)], [(179, 178), (179, 333)], [(179, 255), (243, 255)], [(179, 333), (259, 333)]]
        z_segments = [[(289, 178), (353, 178), (284, 333), (360, 333)]]
        letter_width = 24
        lightning = [(265, 135), (236, 228), (269, 228), (242, 305)]
        lightning_width = 12

    shield_pixels = scaled(shield, factor)
    draw.polygon(shield_pixels, fill="#101923")
    draw.line(shield_pixels + [shield_pixels[0]], fill="#38f2bd", width=round(shield_width * factor), joint="curve")

    for segment in e_segments:
        draw_line(draw, segment, "#f3f7f5", letter_width, factor)
    for segment in z_segments:
        draw_line(draw, segment, "#f3f7f5", letter_width, factor)
    draw_line(draw, lightning, "#38f2bd", lightning_width, factor)

    image = image.resize((size, size), Image.Resampling.LANCZOS)
    image.save(destination, format="PNG", optimize=True)


def main():
    ICON_DIR.mkdir(exist_ok=True)
    render_icon(192, ICON_DIR / "ez-dit-192.png")
    render_icon(512, ICON_DIR / "ez-dit-512.png")
    render_icon(512, ICON_DIR / "ez-dit-maskable-512.png", maskable=True)
    render_icon(180, ICON_DIR / "apple-touch-icon.png")


if __name__ == "__main__":
    main()
