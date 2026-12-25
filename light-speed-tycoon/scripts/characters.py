"""Cut the character sheets into the game's faces.

    python3 scripts/characters.py [id ...]

Each sheet in docs/light-speed-tycoon/characters/<id>.webp (or .png, .jpg) is
three poses across and two down on flat magenta (#FF00FF), in the order the
prompts in docs/light-speed-tycoon/characters.md ask for. Writes
src/assets/characters/<id>-<mood>.webp for every mood: the whole figure, made to
stand in front of a round badge. Hat and hands reach out past the circle; only
the bottom is cut, along the circle's own curve. The badge sits at the same place
in every picture (.face in src/ui/glance.css has the same numbers), so a face
does not jump when the mood changes. "buttons" cuts the six toy objects of
buttons.webp into src/assets/buttons. The game picks them up on the next build.
Needs Pillow and NumPy.
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

IDS = ("engineer", "accountant", "banker", "crew", "care", "rival", "investor")
MOODS = ("friendly", "explaining", "delighted", "thinking", "worried", "alarmed")
BUTTONS = ("tag", "customers", "megaphone", "trophy", "bank", "bulb")
COLUMNS, ROWS = 3, 2
# The picture around the badge, in badge diameters: .face img in glance.css says the same.
WIDE, ABOVE = 1.6, 0.3
# How much of the badge's height, from its bottom up, the figure's height is.
TALL = 1.2
# The figure's bottom follows the circle this far round from its lowest point, then runs on straight and up,
# so an arm that reaches out of the circle keeps its hand.
TURN = np.radians(22)
# The badge's ring, which the figure stands inside at the bottom.
RING = 0.045
BADGE = 400
ROUND = 11
QUALITY = 86
ROOT = Path(__file__).resolve().parent.parent
SHEETS = ROOT.parent / "docs" / "light-speed-tycoon" / "characters"
OUT = ROOT / "src" / "assets" / "characters"
BUTTONS_OUT = ROOT / "src" / "assets" / "buttons"
# Buttons are about 30 px; this keeps them sharp on any screen.
BUTTON = 144


def blur(channel: np.ndarray, radius: float) -> np.ndarray:
    """A 0..1 channel, blurred."""
    image = Image.fromarray((np.clip(channel, 0, 1) * 255).astype(np.uint8))
    return np.asarray(image.filter(ImageFilter.GaussianBlur(radius))).astype(np.float32) / 255


def key_out(image: Image.Image) -> Image.Image:
    """Magenta to clear, with a smooth outline and the background's pink glow taken back out."""
    rgb = np.asarray(image.convert("RGB")).astype(np.float32)
    # How magenta a pixel is: red and blue together, over green.
    pink = np.minimum(rgb[..., 0], rgb[..., 2]) - rgb[..., 1]
    clear = pink > 125
    # The background shines a few pixels into the figure. Only there, so a purple suit stays purple inside.
    near = blur(clear, 3) > 0.03

    # The figure's own color at its edge, spread outward from just inside.
    core = Image.fromarray(np.dstack([rgb, ~near * 255.0]).astype(np.uint8), "RGBA").convert("RGBa")
    own, found = np.zeros_like(rgb), np.zeros(pink.shape, bool)
    for reach in (2.5, 5, 10):
        spread = np.asarray(core.filter(ImageFilter.GaussianBlur(reach)).convert("RGBA")).astype(np.float32)
        new = ~found & (spread[..., 3] > 10)
        own[new] = spread[new][:, :3]
        found |= new

    # A pixel at the edge is a mix of that color and the background: how much of each?
    apart = np.array([255, 0, 255], np.float32) - own
    mix = np.clip(((rgb - own) * apart).sum(-1) / np.maximum((apart**2).sum(-1), 1), 0, 1)
    solid = np.where(near, np.where(found, 1 - mix, 1 - np.clip(pink / 125, 0, 1)), 1)
    # The sheet's compression leaves steps along the outline: iron them out, then sharpen, a hair inside.
    alpha = np.clip((blur(solid, 1.8) - 0.5) * 2.4 + 0.4, 0, 1)

    # Toward the outline the figure's own color takes over from the pink-tinged one.
    edge = np.clip(blur(clear, 2.5) * 2.6, 0, 1)[..., None] * found[..., None]
    rgb = rgb * (1 - edge) + own * edge
    return Image.fromarray(np.dstack([np.clip(rgb, 0, 255), alpha * 255]).astype(np.uint8), "RGBA")


def head_of(pose: Image.Image) -> tuple[int, int, int]:
    """Where the head is in a pose: its middle, its top, and the figure's bottom."""
    solid = np.asarray(pose.getchannel("A")) > 128
    rows = np.flatnonzero(solid.sum(axis=1) > 6)
    top, bottom = int(rows[0]), int(rows[-1]) + 1
    # The head is the highest thing drawn, even beside a raised arm. Follow it down from there.
    x = int(np.median(np.flatnonzero(solid[top + 4])))
    lefts, rights = [], []
    for y in range(top + 4, top + round(pose.width * 0.42)):
        row = solid[y]
        if not row[x]:
            break
        left = x - int(np.argmin(row[x::-1])) if not row[: x + 1].all() else 0
        right = x + int(np.argmin(row[x:])) if not row[x:].all() else pose.width
        lefts.append(left)
        rights.append(right)
    # The middle of the widest part: ears, hat brim or headset.
    widths = np.subtract(rights, lefts)
    wide = widths >= np.quantile(widths, 0.7)
    return round(float(np.mean((np.array(lefts) + rights)[wide])) / 2), top, bottom


def only(sheet: Image.Image, x: int, y: int) -> Image.Image:
    """The sheet with nothing left but the figure at x, y: a raised hand may reach into a neighbor's cell."""
    small = 4
    alpha = sheet.getchannel("A")
    mask = alpha.resize((sheet.width // small, sheet.height // small), Image.Resampling.BOX).point(lambda a: 255 if a > 60 else 0)
    ImageDraw.floodfill(mask, (x // small, y // small), 128)
    mask = mask.point(lambda a: 255 if a == 128 else 0).filter(ImageFilter.MaxFilter(3)).resize(sheet.size, Image.Resampling.NEAREST)
    out = sheet.copy()
    out.putalpha(Image.composite(alpha, Image.new("L", sheet.size), mask))
    return out


def stand(pose: Image.Image, x: int, bottom: int, scale: float) -> Image.Image:
    """The figure in front of its badge: x in the middle, its bottom at the circle's, and cut along the curve."""
    width, height = round(WIDE * BADGE), round((1 + ABOVE) * BADGE)
    room = Image.new("RGBA", (round(width / scale), round(height / scale)))
    room.paste(pose, (round(room.width / 2 - x), room.height - bottom))
    figure = room.convert("RGBa").resize((width, height), Image.Resampling.LANCZOS).convert("RGBA")

    radius = BADGE * (0.5 - RING)
    across = np.abs(np.arange(width) + 0.5 - width / 2)
    down = np.arange(height)[:, None] + 0.5
    middle = height - BADGE / 2
    turn_x, turn_y = radius * np.sin(TURN), radius * np.cos(TURN)
    edge = middle + np.where(across <= turn_x, np.sqrt(np.maximum(radius**2 - across**2, 0)), turn_y - (across - turn_x) * np.tan(TURN))
    alpha = np.asarray(figure.getchannel("A")).astype(np.float32) * np.clip(edge[None, :] - down + 0.5, 0, 1)

    # An elbow cut outside the circle gets a round corner, like a sleeve.
    soft = np.asarray(Image.fromarray(alpha.astype(np.uint8)).filter(ImageFilter.GaussianBlur(ROUND))).astype(np.float32)
    rounded = np.minimum(alpha, np.clip((soft - 118) * 7, 0, 255))
    outside = np.hypot(across[None, :], down - middle) > radius
    alpha = np.where(outside & (down > edge[None, :] - 3 * ROUND), rounded, alpha)
    figure.putalpha(Image.fromarray(alpha.astype(np.uint8)))
    return figure


def cut(who: str, path: Path) -> None:
    sheet = key_out(Image.open(path))
    w, h = sheet.width / COLUMNS, sheet.height / ROWS
    poses, heads = [], []
    for r in range(ROWS):
        for c in range(COLUMNS):
            left, up = round(c * w), round(r * h)
            x, top, bottom = head_of(sheet.crop((left, up, round((c + 1) * w), round((r + 1) * h))))
            pose = only(sheet, left + x, up + top + round(w * 0.2))
            poses.append(pose)
            heads.append((left + x, up + top, up + bottom))
    # One size for all six moods.
    scale = TALL * BADGE / max(bottom - top for _, top, bottom in heads)
    OUT.mkdir(parents=True, exist_ok=True)
    for mood, pose, (x, _, bottom) in zip(MOODS, poses, heads):
        stand(pose, x, bottom, scale).save(OUT / f"{who}-{mood}.webp", quality=QUALITY, method=4)
    print(f"{who}: {len(MOODS)} moods")


def cut_buttons(path: Path) -> None:
    sheet = key_out(Image.open(path))
    w, h = sheet.width / COLUMNS, sheet.height / ROWS
    BUTTONS_OUT.mkdir(parents=True, exist_ok=True)
    for i, name in enumerate(BUTTONS):
        c, r = i % COLUMNS, i // COLUMNS
        cell = sheet.crop((round(c * w), round(r * h), round((c + 1) * w), round((r + 1) * h)))
        thing = cell.crop(cell.getchannel("A").point(lambda a: 255 if a > 40 else 0).getbbox())
        side = max(thing.size)
        square = Image.new("RGBA", (side, side))
        square.paste(thing, ((side - thing.width) // 2, (side - thing.height) // 2))
        square = square.convert("RGBa").resize((BUTTON, BUTTON), Image.Resampling.LANCZOS).convert("RGBA")
        square.save(BUTTONS_OUT / f"{name}.webp", quality=QUALITY, method=4)
    print(f"buttons: {len(BUTTONS)}")


def main() -> None:
    wanted = sys.argv[1:] or [*IDS, "buttons"]
    if unknown := [who for who in wanted if who not in (*IDS, "buttons")]:
        sys.exit(f"no such sheet: {', '.join(unknown)}. Use {', '.join(IDS)} or buttons")
    sheets = {who: next(iter(sorted(SHEETS.glob(f"{who}.*"))), None) for who in wanted}
    if missing := [who for who, sheet in sheets.items() if sheet is None]:
        sys.exit(f"no sheet for {', '.join(missing)} in {SHEETS}")
    with ProcessPoolExecutor(2) as pool:
        list(pool.map(cut, (who for who in wanted if who != "buttons"), (sheet for who, sheet in sheets.items() if who != "buttons")))
    if "buttons" in sheets:
        cut_buttons(sheets["buttons"])


if __name__ == "__main__":
    main()
