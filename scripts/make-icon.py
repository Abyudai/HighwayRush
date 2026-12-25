"""Generates the Highway Rush application icon (PNG + multi-size ICO).

Usage: python scripts/make-icon.py
Requires Pillow. Pure offline generation, no external assets.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SIZE = 512


def load_font(size):
    for name in ("segoeuib.ttf", "arialbd.ttf", "bahnschrift.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def render():
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    # Vertical gradient body
    grad = Image.new("RGBA", (SIZE, SIZE))
    gd = ImageDraw.Draw(grad)
    for y in range(SIZE):
        t = y / (SIZE - 1)
        r = int(14 + (5 - 14) * t)
        g = int(26 + (9 - 26) * t)
        b = int(46 + (17 - 46) * t)
        gd.line([(0, y), (SIZE, y)], fill=(r, g, b, 255))
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle([18, 18, SIZE - 18, SIZE - 18], radius=112, fill=255)
    img.paste(grad, (0, 0), mask)

    # Cool horizon glow
    glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    gdr = ImageDraw.Draw(glow)
    gdr.ellipse([70, 250, 470, 620], fill=(86, 156, 226, 130))
    glow = glow.filter(ImageFilter.GaussianBlur(70))
    img.alpha_composite(Image.composite(glow, Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0)), mask))

    draw = ImageDraw.Draw(img)

    # Stylised highway: perspective lane converging toward the horizon
    draw.polygon([(196, 512), (316, 512), (276, 236), (240, 236)], fill=(8, 14, 24, 235))
    draw.line([(256, 250), (256, 512)], fill=(214, 232, 250, 200), width=10)
    for y0, y1, w in ((300, 340, 8), (372, 430, 12)):
        draw.line([(256, y0), (256, y1)], fill=(214, 232, 250, 170), width=w)
    # Guardrail chevrons
    draw.line([(150, 470), (228, 248)], fill=(150, 196, 236, 170), width=10)
    draw.line([(362, 470), (284, 248)], fill=(150, 196, 236, 170), width=10)

    # "HR" monogram
    font = load_font(188)
    text = "HR"
    box = draw.textbbox((0, 0), text, font=font)
    tw, th = box[2] - box[0], box[3] - box[1]
    tx, ty = (SIZE - tw) / 2 - box[0], 128 - box[1]
    shadow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).text((tx + 4, ty + 8), text, font=font, fill=(0, 0, 0, 170))
    shadow = shadow.filter(ImageFilter.GaussianBlur(10))
    img.alpha_composite(shadow)
    draw.text((tx, ty), text, font=font, fill=(244, 248, 253, 255))

    # Rim light
    draw.rounded_rectangle([18, 18, SIZE - 18, SIZE - 18], radius=112, outline=(186, 216, 245, 150), width=8)
    return img


def main():
    img = render()
    (ROOT / "build").mkdir(exist_ok=True)
    (ROOT / "public").mkdir(exist_ok=True)
    img.save(ROOT / "build" / "icon.png")
    img.resize((512, 512), Image.LANCZOS).save(ROOT / "public" / "icon.png")
    img.save(ROOT / "build" / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("icon written:", ROOT / "build" / "icon.ico")


if __name__ == "__main__":
    main()
