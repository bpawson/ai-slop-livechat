"""Contrast gate for the design tokens in web/css/app.css (WCAG 2.2 AA).

Reads the custom properties from the :root blocks and from the .band-paper / .band-brand / .band-tint blocks,
resolves var() references, composites translucent tints over their surfaces and checks every pair that the
visual language promises:   text >= 4.5:1   ·   UI parts (icons, borders, focus ring) >= 3:1
That includes the well (fields, facts cut into a card) and every rung of the five area ladders (a section with an
area class re-maps its surfaces to its own ladder: well, deep, band, card and its hover/control rungs), each with
every text token, every area's text colour, the line and focus tokens and every area's base colour.

usage: python3 tools/check_contrast.py [--json]     exit code 1 if any pair fails
The style guide (/styleguide.html) shows the same ratios live from the browser's computed colours.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

CSS = Path(__file__).resolve().parent.parent / "web" / "css" / "app.css"
AREAS = ["ai", "look", "real", "export", "editor"]


def strip_comments(s: str) -> str:
    return re.sub(r"/\*.*?\*/", "", s, flags=re.S)


def top_level_blocks(css: str):
    """(selector, body) for rules outside @media/@supports (depth-0 rules only)."""
    out, depth, i, start, sel_start = [], 0, 0, None, 0
    while i < len(css):
        c = css[i]
        if c == "{":
            if depth == 0:
                sel = css[sel_start:i].strip()
                start = i + 1
                cur_sel = sel
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                if not cur_sel.startswith("@"):
                    out.append((cur_sel, css[start:i]))
                sel_start = i + 1
        i += 1
    return out


def props(body: str) -> dict:
    return {m.group(1): m.group(2).strip() for m in re.finditer(r"(--[\w-]+)\s*:\s*([^;]+);", body)}


def parse_color(v: str):
    v = v.strip().lower()
    if v in ("#fff", "white"):
        return (255, 255, 255, 1.0)
    m = re.fullmatch(r"#([0-9a-f]{6})", v)
    if m:
        h = m.group(1)
        return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 1.0)
    m = re.fullmatch(r"#([0-9a-f]{3})", v)
    if m:
        h = m.group(1)
        return tuple(int(c * 2, 16) for c in h) + (1.0,)
    m = re.fullmatch(r"rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)", v)
    if m:
        return (float(m.group(1)), float(m.group(2)), float(m.group(3)), float(m.group(4) or 1))
    return None


def over(fg, bg):
    a = fg[3]
    return tuple(fg[i] * a + bg[i] * (1 - a) for i in range(3)) + (1.0,)


def lum(c):
    def f(x):
        x /= 255
        return x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])


def ratio(a, b):
    la, lb = lum(a), lum(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


class Scope:
    def __init__(self, *layers: dict):
        self.v = {}
        for layer in layers:
            self.v.update(layer)

    def get(self, name: str, depth=0):
        raw = self.v.get(name)
        if raw is None or depth > 10:
            return None
        m = re.fullmatch(r"var\((--[\w-]+)(?:\s*,\s*(.+))?\)", raw.strip())
        if m:
            got = self.get(m.group(1), depth + 1)
            return got if got is not None else (parse_color(m.group(2)) if m.group(2) else None)
        return parse_color(raw)


def main():
    css = strip_comments(CSS.read_text())
    blocks = top_level_blocks(css)
    root = {}
    for sel, body in blocks:
        if sel == ":root":
            root.update(props(body))
    def block(prefix):
        d = {}
        for sel, body in blocks:
            if sel.split(",")[0].strip() == prefix:
                d.update(props(body))
        return d
    dark = Scope(root)
    paper = Scope(root, block(".band-paper"))
    brand = Scope(root, block(".band-brand"))
    tint_band = Scope(root, block(".band-tint"))

    results = []

    def check(ctx, fg_name, fg, bg_name, bg, need):
        r = ratio(fg, bg)
        results.append({"context": ctx, "fg": fg_name, "bg": bg_name, "ratio": round(r, 2), "need": need, "ok": r >= need})

    D_SURF = ["--bg", "--bg-2", "--panel", "--panel-2", "--panel-3"]
    surf = {n: dark.get(n) for n in D_SURF}
    # core dark text + UI
    for t in ["--text", "--muted", "--faint", "--brand-hot", "--ok-text", "--bad-text", "--gold"]:
        for n, s in surf.items():
            check("dark", t, dark.get(t), n, s, 4.5)
    for t in ["--line-strong", "--focus"]:
        for n, s in surf.items():
            check("dark", t, dark.get(t), n, s, 3.0)
    # text on the brand fill reads --brand-ink (toxic slime: dark text on the slime green); the hover fill too
    check("dark", "--brand-ink", dark.get("--brand-ink"), "--brand", dark.get("--brand"), 4.5)
    check("dark", "--brand-ink", dark.get("--brand-ink"), "--brand-hover", dark.get("--brand-hover"), 4.5)
    check("paper", "--brand-ink (paper)", paper.get("--brand-ink"), "paper --brand", paper.get("--brand"), 4.5)
    # areas on dark
    for a in AREAS:
        base, text = dark.get(f"--area-{a}"), dark.get(f"--area-{a}-text")
        fill, ink, tint = dark.get(f"--area-{a}-fill"), dark.get(f"--area-{a}-ink"), dark.get(f"--area-{a}-tint")
        check(f"area {a}", f"--area-{a}-ink", ink, f"--area-{a}-fill", fill, 4.5)
        for n, s in surf.items():
            check(f"area {a}", f"--area-{a}", base, n, s, 3.0)
            check(f"area {a}", f"--area-{a}-text", text, n, s, 4.5)
        for n in ["--bg", "--bg-2", "--panel", "--panel-2"]:
            t_bg = over(tint, surf[n])
            check(f"area {a} tint", f"--area-{a}-text", text, f"{a}-tint over {n}", t_bg, 4.5)
            check(f"area {a} tint", "--text", dark.get("--text"), f"{a}-tint over {n}", t_bg, 4.5)
            check(f"area {a} tint", "--muted", dark.get("--muted"), f"{a}-tint over {n}", t_bg, 4.5)
            check(f"area {a} tint", "--faint (.band-tint)", tint_band.get("--faint"), f"{a}-tint over {n}", t_bg, 4.5)
    # the well and the five area ladders (app.css "area ladders"): a section with an area class re-maps --well, --bg-2,
    # --bg (its band rung), --panel.. to its own ladder, and anything can sit on any rung of it: text, links, status
    # text, another area's chip or icon, a field's border, the focus ring
    L_TEXT = ["--text", "--muted", "--faint", "--brand-hot", "--ok-text", "--bad-text", "--gold"] + [f"--area-{a}-text" for a in AREAS]
    L_UI = ["--line-strong", "--focus"] + [f"--area-{a}" for a in AREAS]
    RUNGS = ["well", "deep", "band", "panel", "panel-2", "panel-3"]
    ladders = {"neutral": {"well": dark.get("--well")}}
    for a in AREAS:
        ladders[a] = {r: dark.get(f"--area-{a}-{r}") for r in RUNGS}
    for lad, rungs in ladders.items():
        for r, bg in rungs.items():
            if bg is None:
                sys.exit(f"check_contrast: no colour for the {lad} ladder's {r} rung in {CSS.name}")
            for t in L_TEXT:
                check(f"ladder {lad}", t, dark.get(t), f"{lad} {r}", bg, 4.5)
            for t in L_UI:
                check(f"ladder {lad}", t, dark.get(t), f"{lad} {r}", bg, 3.0)
    # the control kit (app.css CONTROLS, the broadcast console): bezels, status lights and the switch knob on every rung
    # of the base ladder and the five area ladders (well to panel-4); the text on every key (a key is lit: its top stop
    # is 5% white over its rung), the chosen key's text and its slime light, a danger key under the pointer, and dark
    # ink on the slime key in every state
    def mix(a, b, p):  # color-mix(in srgb, a p, b)
        return tuple(a[i] * p + b[i] * (1 - p) for i in range(3)) + (1.0,)
    white = parse_color("#ffffff")
    K_RUNGS = ["well", "panel", "panel-2", "panel-3", "panel-4"]
    k_ladders = {"neutral": {r: dark.get(f"--{r}") for r in K_RUNGS}}
    for a in AREAS:
        k_ladders[a] = {r: dark.get(f"--area-{a}-{r}") for r in K_RUNGS}
    K_UI = ["--k-bezel", "--k-bezel-hi", "--k-led-ok", "--k-led-warn", "--k-led-bad", "--k-led-info", "--k-led-off", "--focus"]
    for lad, rungs in k_ladders.items():
        for r, bg in rungs.items():
            if bg is None:
                sys.exit(f"check_contrast: no colour for the {lad} ladder's {r} rung in {CSS.name}")
            for t in K_UI:
                if dark.get(t) is None:
                    sys.exit(f"check_contrast: {t} is missing from app.css (CONTROLS)")
                check(f"controls {lad}", t, dark.get(t), f"{lad} {r}", bg, 3.0)
        check(f"controls {lad}", "--k-knob (switch, off)", dark.get("--k-knob"), f"{lad} well", rungs["well"], 3.0)
        for t in ["--text", "--muted"]:
            check(f"controls {lad}", t, dark.get(t), f"{lad} well (fields, readouts, chips)", rungs["well"], 4.5)
        # a key rests on panel-3 and lights to panel-4 under the pointer; a danger key never does (on hover it turns red,
        # with #ffb0b0 text: checked below), so its red text is checked on the resting key only
        for key, texts in [("panel-3", ["--text", "--muted", "--bad-text"]), ("panel-4", ["--text", "--muted"])]:
            top = mix(white, rungs[key], .05)
            for t in texts:
                check(f"controls {lad}", t, dark.get(t), f"key on {lad} {key}", top, 4.5)
        on = mix(dark.get("--brand"), rungs["panel-4"], .14)
        check(f"controls {lad}", "--text", dark.get("--text"), f"chosen key on {lad}", on, 4.5)
        check(f"controls {lad}", "--brand (the chosen key's light)", dark.get("--brand"), f"chosen key on {lad}", on, 3.0)
        danger = mix(white, mix(dark.get("--bad"), rungs["panel-3"], .16), .05)
        check(f"controls {lad}", "#ffb0b0 (danger key, hover)", parse_color("#ffb0b0"), f"danger key on {lad}", danger, 4.5)
    for fill in ["--brand", "--brand-hover"]:
        check("controls", "--brand-ink", dark.get("--brand-ink"), f"slime key {fill}", dark.get(fill), 4.5)
    check("controls", "--brand-ink", dark.get("--brand-ink"), "slime key pressed #4ee21f", parse_color("#4ee21f"), 4.5)
    # paper band
    P_SURF = ["--bg", "--bg-2", "--panel", "--panel-2", "--panel-3"]
    psurf = {n: paper.get(n) for n in P_SURF}
    for t in ["--text", "--muted", "--faint", "--brand-hot", "--ok-text", "--bad-text", "--warn-text"]:
        for n, s in psurf.items():
            check("paper", t, paper.get(t), n, s, 4.5)
    for t in ["--line-strong", "--focus"]:
        for n, s in psurf.items():
            check("paper", t, paper.get(t), n, s, 3.0)
    for n, s in psurf.items():
        check("paper", "--brand (button fill edge)", paper.get("--brand"), n, s, 3.0)
    for a in AREAS:
        pc = paper.get(f"--area-{a}-paper")
        for n, s in psurf.items():
            check(f"paper area {a}", f"--area-{a}-paper", pc, n, s, 4.5)
        tile = over(pc[:3] + (0.10,), parse_color("#ffffff"))
        check(f"paper area {a}", f"--area-{a}-paper", pc, "icon-tile tint", tile, 4.5)
        tint = over(dark.get(f"--area-{a}-tint"), psurf["--bg"])
        check(f"paper area {a}", f"--area-{a}-paper", pc, f"{a}-tint over paper", tint, 4.5)
    # brand band (gradient stops, read from --grad-brand) and its white button's text (.band-brand .btn.primary --c)
    stops = re.findall(r"#[0-9a-fA-F]{6}", root.get("--grad-brand", "")) or ["#006f1a", "#6724ad", "#9b0086"]
    for stop in stops:
        for t in ["--text", "--muted"]:
            check("brand band", t, brand.get(t), f"stop {stop}", parse_color(stop), 4.5)
        check("brand band", "--focus", brand.get("--focus"), f"stop {stop}", parse_color(stop), 3.0)
    m = re.search(r"\.band-brand \.btn\.primary\s*\{[^}]*--c:\s*(#[0-9a-fA-F]{6})", css)
    btn = m.group(1) if m else "#095717"
    check("brand band", f"primary button {btn}", parse_color(btn), "#fff", parse_color("#fff"), 4.5)

    fails = [r for r in results if not r["ok"]]
    if "--json" in sys.argv:
        print(json.dumps(results, indent=1))
    else:
        width = max(len(f"{r['fg']} on {r['bg']}") for r in results)
        for r in results:
            if not r["ok"] or "-v" in sys.argv:
                print(f"{'FAIL' if not r['ok'] else ' ok '}  {r['context']:18} {(r['fg'] + ' on ' + r['bg']):{width}}  {r['ratio']:5.2f} (need {r['need']})")
        worst = {}
        for r in results:
            k = (r["context"].split(" tint")[0], r["need"])
            worst[k] = min(worst.get(k, 99), r["ratio"])
        print(f"\n{len(results)} pairs checked, {len(fails)} failing.  Lowest ratio per context:")
        for (ctx, need), lo in sorted(worst.items()):
            print(f"  {ctx:20} need {need}: min {lo:.2f}")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
