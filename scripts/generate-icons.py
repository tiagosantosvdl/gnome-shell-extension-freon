#!/usr/bin/env python3
"""Generate Freon's device temperature icons (symbolic SVGs).

Each icon is a full-size device glyph on a 16x16 grid with a small
thermometer badge in the bottom-right corner; the glyph is clipped around the
badge. GNOME Shell recolours `*-symbolic.svg` icons to the panel's foreground
colour, so shapes are filled paths only: solids clockwise, holes
counter-clockwise (non-zero fill rule), no strokes or masks. Holes never
overlap more than one solid shape. The clip path is geometry only and is not
affected by recolouring.

Run from the repository root; writes into the extension's icons/ directory.
"""
import math
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "extension/icons"
FILL = "#bebebe"  # replaced by the theme colour when rendered


def num(v):
    return f"{v:.3f}".rstrip("0").rstrip(".")


def rect(x, y, w, h, hole=False):
    """Axis-aligned rectangle; clockwise when solid, counter-clockwise for a hole."""
    pts = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
    if hole:
        pts.reverse()
    return "M" + " L".join(f"{num(a)} {num(b)}" for a, b in pts) + " Z"


def circle(cx, cy, r, hole=False):
    sweep = 0 if hole else 1
    return (f"M{num(cx - r)} {num(cy)} A{num(r)} {num(r)} 0 1 {sweep} {num(cx + r)} {num(cy)} "
            f"A{num(r)} {num(r)} 0 1 {sweep} {num(cx - r)} {num(cy)} Z")


def polygon(pts, hole=False):
    # Points are given clockwise (screen coordinates, y down).
    if hole:
        pts = list(reversed(pts))
    return "M" + " L".join(f"{num(a)} {num(b)}" for a, b in pts) + " Z"


def arc_band(cx, cy, r_in, r_out, start, end):
    """Solid ring segment between angles (degrees, 0 = right, clockwise, y down)."""
    def pt(r, a):
        return cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))
    large = 1 if (end - start) % 360 > 180 else 0
    (x1, y1), (x2, y2) = pt(r_out, start), pt(r_out, end)
    (x3, y3), (x4, y4) = pt(r_in, end), pt(r_in, start)
    return (f"M{num(x1)} {num(y1)} A{num(r_out)} {num(r_out)} 0 {large} 1 {num(x2)} {num(y2)} "
            f"L{num(x3)} {num(y3)} A{num(r_in)} {num(r_in)} 0 {large} 0 {num(x4)} {num(y4)} Z")


# Full thermometer (plain icon): tube with a rounded top and an open bore,
# and a solid bulb; centred by translating 5 px to the right.
THERMOMETER = [
    "M2 11 L2 3 A1.5 1.5 0 0 1 5 3 L5 11 Z",
    rect(3, 3, 1, 5, hole=True),
    circle(3.5, 12.5, 2.5),
]

# Badge thermometer in the bottom-right corner of device icons: 3 px tube with
# an open bore and a wider bulb, so it does not read as an arrow at 16 px.
BADGE = [
    "M11 12 L11 6.5 A1.5 1.5 0 0 1 14 6.5 L14 12 Z",
    rect(12, 6.5, 1, 4, hole=True),
    circle(12.5, 13.5, 2.5),
]
# The glyph is clipped away around the badge (1 px gap), so both stay legible.
BADGE_GAP = "M9 16 L9 6.5 A3.5 3.5 0 0 1 16 6.5 L16 16 Z"

# Device glyphs on the full 16x16 grid, each with a distinct outline; the
# bottom-right corner is covered by the badge.
GLYPHS = {
    # Processor: square package, die opening, two pins on every side.
    "cpu": [
        rect(2, 2, 9, 9), rect(5, 5, 3, 3, hole=True),
        rect(4, 0, 1, 2), rect(8, 0, 1, 2),
        rect(4, 11, 1, 2), rect(8, 11, 1, 2),
        rect(0, 4, 2, 1), rect(0, 8, 2, 1),
        rect(11, 4, 2, 1), rect(11, 8, 2, 1),
    ],
    # Graphics card: wide board with a large fan opening and a contact strip.
    "gpu": [
        rect(0, 3, 16, 8), circle(5.5, 7, 2.75, hole=True), circle(5.5, 7, 1),
        rect(2, 11, 6, 2),
    ],
    # Memory module: long flat board with three chips and a notched contact strip.
    "memory": [
        rect(0, 1, 15, 5),
        rect(1, 2, 3, 3, hole=True), rect(6, 2, 3, 3, hole=True), rect(11, 2, 3, 3, hole=True),
        rect(0, 7, 6, 2), rect(7, 7, 3, 2),
    ],
    # Drive: round platter with a spindle opening.
    "drive": [
        circle(7, 7, 6.5), circle(7, 7, 1.5, hole=True),
    ],
    # Wi-Fi: dot and two arcs.
    "wifi": [
        circle(6.5, 12, 1.75),
        arc_band(6.5, 12.5, 3.5, 5.5, 225, 315),
        arc_band(6.5, 12.5, 7, 9, 225, 315),
    ],
    # Ethernet: RJ45 port.
    "network": [
        rect(0, 1, 10, 11),
        polygon([(2, 5), (3, 5), (3, 3), (7, 3), (7, 5), (8, 5), (8, 10), (2, 10)], hole=True),
    ],
    # Motherboard: board outline with a processor socket and expansion slots.
    "motherboard": [
        rect(0, 0, 15, 15), rect(1, 1, 13, 13, hole=True),
        rect(3, 3, 4, 4), rect(9, 3, 3, 1), rect(9, 5, 3, 1), rect(3, 9, 5, 1), rect(3, 11, 5, 1),
    ],
    # System (firmware thermal zone): computer with screen and stand.
    "system": [
        rect(0, 1, 14, 9), rect(1, 2, 12, 7, hole=True),
        rect(5, 10, 3, 2), rect(2, 12, 7, 1),
    ],
    # Cooling (liquid cooler or fan hub): water drop.
    "cooling": [
        "M6 1 C8 4 10.5 6.5 10.5 9.5 A4.5 4.5 0 0 1 1.5 9.5 C1.5 6.5 4 4 6 1 Z",
    ],
}


def svg(paths, dx=0):
    d = " ".join(paths)
    transform = f' transform="translate({dx} 0)"' if dx else ""
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<!-- Generated by scripts/generate-icons.py; GPL-2.0, part of Freon. -->\n'
            '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">\n'
            f'  <path fill="{FILL}" fill-rule="nonzero"{transform} d="{d}"/>\n'
            '</svg>\n')


def badged_svg(glyph):
    """Device glyph clipped around the corner badge, plus the badge.

    The clip uses geometry only, so GNOME Shell's recolouring (which overrides
    fill colours) does not affect it, unlike a mask."""
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<!-- Generated by scripts/generate-icons.py; GPL-2.0, part of Freon. -->\n'
            '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">\n'
            '  <defs>\n'
            '    <clipPath id="badge-gap">\n'
            f'      <path clip-rule="evenodd" d="M0 0 L16 0 L16 16 L0 16 Z {BADGE_GAP}"/>\n'
            '    </clipPath>\n'
            '  </defs>\n'
            f'  <path fill="{FILL}" fill-rule="nonzero" clip-path="url(#badge-gap)" d="{" ".join(glyph)}"/>\n'
            f'  <path fill="{FILL}" fill-rule="nonzero" d="{" ".join(BADGE)}"/>\n'
            '</svg>\n')


def main():
    for kind, glyph in GLYPHS.items():
        path = OUT / f"freon-temperature-{kind}-symbolic.svg"
        path.write_text(badged_svg(glyph))
        print(path.relative_to(OUT.parent.parent))
    # Thermometer alone, centred, for readings without a device kind icon.
    path = OUT / "freon-temperature-plain-symbolic.svg"
    path.write_text(svg(THERMOMETER, dx=5))
    print(path.relative_to(OUT.parent.parent))


if __name__ == "__main__":
    main()
