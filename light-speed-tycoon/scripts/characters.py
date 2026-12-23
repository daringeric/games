"""Cut a character sheet into the game's faces.

    python3 scripts/characters.py juno-sheet.png engineer

The sheet is three across and two down on flat magenta (#FF00FF), in the order
the prompts in docs/light-speed-tycoon/characters.md ask for. Writes
src/assets/characters/<id>-<mood>.png and <id>.png (the friendly one); the game
picks them up on the next build. Needs Pillow and NumPy.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

IDS = ("engineer", "accountant", "banker", "crew", "care", "rival")
MOODS = ("friendly", "explaining", "delighted", "thinking", "worried", "alarmed")
COLUMNS, ROWS = 3, 2
SIZE = 320
OUT = Path(__file__).resolve().parent.parent / "src" / "assets" / "characters"


def key_out(image: Image.Image) -> Image.Image:
    """Magenta to clear, soft at the edges, with the pink spill taken back out."""
    rgb = np.asarray(image.convert("RGB")).astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    # How magenta a pixel is: red and blue together, over green.
    magenta = np.minimum(r, b) - g
    alpha = 1 - np.clip((magenta - 70) / 110, 0, 1)
    spill = np.where(alpha < 1, np.maximum(magenta, 0), 0)
    # Only next to the background: a purple shirt keeps its purple.
    rgb[..., 0] -= spill
    rgb[..., 2] -= spill
    out = np.dstack([np.clip(rgb, 0, 255), alpha * 255]).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def cells(sheet: Image.Image) -> list[Image.Image]:
    w, h = sheet.width / COLUMNS, sheet.height / ROWS
    return [
        sheet.crop((round(c * w), round(r * h), round((c + 1) * w), round((r + 1) * h)))
        for r in range(ROWS)
        for c in range(COLUMNS)
    ]


def main() -> None:
    if len(sys.argv) != 3 or sys.argv[2] not in IDS:
        sys.exit(f"usage: python3 scripts/characters.py <sheet.png> <{'|'.join(IDS)}>")
    sheet, who = key_out(Image.open(sys.argv[1])), sys.argv[2]
    poses = cells(sheet)
    boxes = [pose.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox() for pose in poses]
    empty = [mood for mood, box in zip(MOODS, boxes) if box is None]
    if empty:
        sys.exit(f"nothing drawn in: {', '.join(empty)}. Is the sheet three across and two down?")
    # One square for all six, so the face does not jump when the mood changes.
    side = max(max(box[2] - box[0], box[3] - box[1]) for box in boxes)
    OUT.mkdir(parents=True, exist_ok=True)
    for mood, pose, box in zip(MOODS, poses, boxes):
        square = Image.new("RGBA", (side, side))
        cut = pose.crop(box)
        square.paste(cut, ((side - cut.width) // 2, side - cut.height))
        square = square.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
        square.save(OUT / f"{who}-{mood}.png", optimize=True)
        if mood == "friendly":
            square.save(OUT / f"{who}.png", optimize=True)
    print(f"{who}: {len(MOODS)} faces in {OUT}")


if __name__ == "__main__":
    main()
