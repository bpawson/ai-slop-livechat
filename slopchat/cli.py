"""slopchat CLI: analyze -> generate -> render, each step cached in workspace/<video>/."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

from . import analyze, community, generate, openai_api, render, settings


def workspace(video: Path) -> Path:
    v = video.resolve()
    slug = re.sub(r"[^a-z0-9]+", "-", v.stem.lower()).strip("-")[:40] or "video"
    ws = settings.WORKSPACE / f"{slug}-{hashlib.sha1(str(v).encode()).hexdigest()[:6]}"
    ws.mkdir(parents=True, exist_ok=True)
    (ws / "source.txt").write_text(str(v))
    return ws


def chat_path(ws: Path, cfg: dict) -> Path:
    return ws / f"chat.{cfg['chat']['style']}.json"


def load_cfg(args) -> dict:
    sets = list(args.set or [])
    if getattr(args, "style", None):
        sets.append(f"chat.style={args.style}")
    return settings.load(args.config, sets)


def ensure_chat(video: Path, cfg: dict, regen: bool = False, comments: Path | None = None,
                offset: float = 0.0) -> dict:
    ws = workspace(video)
    p = chat_path(ws, cfg)
    if p.exists() and not regen:
        return json.loads(p.read_text())
    a = analyze.analyze_video(video, ws, cfg)
    real = None
    if comments:
        real = community.load(comments)
        for x in real:
            if "t" in x:
                x["t"] = max(0.0, x["t"] + offset)
        print(f"{len(real)} real viewer messages from {comments}", file=sys.stderr)
    chat = generate.generate(a, cfg, real)
    generate.save(chat, p)
    print(f"chat: {p}\n  {generate.stats(chat)}", file=sys.stderr)
    return chat


def cmd_analyze(args, cfg):
    ws = workspace(args.video)
    a = analyze.analyze_video(args.video, ws, cfg, force=args.force)
    static = sum(m.get("static", False) for m in a["moments"])
    print(f"{len(a['moments'])} moments ({static} static, skipped vision), {len(a['transcript'])} speech segments"
          f"\n-> {ws / 'moments.json'}")


def cmd_generate(args, cfg):
    ensure_chat(args.video, cfg, regen=True, comments=args.comments, offset=args.comments_offset)


def cmd_sample(args, cfg):
    chat = ensure_chat(args.video, cfg)
    print(generate.format_sample(chat, args.start, args.duration))


def cmd_still(args, cfg):
    chat = ensure_chat(args.video, cfg)
    out = Path(args.output or workspace(args.video) / f"still.{cfg['chat']['style']}.{args.at:g}.jpg")
    render.render_still(args.video, chat, cfg, args.at, out)
    print(out)


def cmd_render(args, cfg):
    chat = ensure_chat(args.video, cfg)
    tag = f".{args.start:g}-{args.duration:g}" if args.duration else ""
    tag += ".greenscreen" if args.green_screen else ""
    out = Path(args.output or workspace(args.video) / f"{args.video.stem}.slopchat.{cfg['chat']['style']}{tag}.mp4")
    render.render_video(args.video, chat, cfg, out, args.start, args.duration, green_screen=args.green_screen)
    print(out)


def cmd_styles(args, cfg):
    for s in settings.list_styles():
        print(f"{s['name']:<14} {s['label']:<14} {s.get('tagline', '')}")


def _read_json(path: Path) -> dict:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise settings.SlopchatError(f"can't read {path}: {e}") from None


def _chat_label(path: Path, other: Path | None = None) -> str:
    name = path.name.removesuffix(".json").removeprefix("chat.")
    if other is not None and other.name.removesuffix(".json").removeprefix("chat.") == name:
        name = f"{path.parent.name}/{name}"   # same file name in two folders: say which folder
    return name


def cmd_eval(args, cfg):
    from . import evaluate
    chat = _read_json(args.chat)
    ana_path = args.analysis or evaluate.find_analysis(args.chat)
    if ana_path and not args.analysis:
        print(f"analysis: {ana_path}", file=sys.stderr)
    analysis = _read_json(ana_path) if ana_path else None
    a = evaluate.score(chat, analysis)
    other = _read_json(args.vs) if args.vs else None
    b = evaluate.score(other, analysis) if other is not None else None
    if args.judge and other is None:
        raise settings.SlopchatError("--judge compares two chats: add --vs OTHER.json")
    j = None
    if args.judge:
        j = evaluate.judge(chat, other, analysis, cfg, windows=args.windows or cfg["eval"]["judge_windows"])
    if args.json:
        print(json.dumps(a if b is None and j is None else {"a": a, "b": b, "judge": j}, indent=1, ensure_ascii=False))
        return
    names = (_chat_label(args.chat, args.vs), _chat_label(args.vs, args.chat) if args.vs else "")
    print(evaluate.format_scorecard(a, b, names, color=sys.stdout.isatty()))
    if j:
        print()
        print(evaluate.format_judgement(j, names))


def cmd_settings(args, cfg):
    print(json.dumps({k: v for k, v in cfg.items() if not k.startswith("_")}, indent=2))


def main(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(prog="slopchat", description="AI SLOP LIVECHAT: a fake, openly-AI live chat for your videos")
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--config", help="TOML config (default: ./slopchat.toml if present)")
    common.add_argument("--set", action="append", metavar="SECTION.KEY=VALUE", help="override any setting")
    common.add_argument("--style", help="shortcut for --set chat.style=NAME")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def add(name, fn, video=True, help=""):
        p = sub.add_parser(name, parents=[common], help=help)
        if video:
            p.add_argument("video", type=Path)
        p.set_defaults(fn=fn)
        return p

    add("analyze", cmd_analyze, help="sample frames + transcribe -> moments.json").add_argument("--force", action="store_true")
    p = add("generate", cmd_generate, help="write chat for the chosen style -> chat.<style>.json")
    p.add_argument("--comments", type=Path, help="real viewer messages to weave in: drop-page JSON, "
                   "'name: text' lines, or a YouTube Premiere replay (*.live_chat.json from yt-dlp)")
    p.add_argument("--comments-offset", type=float, default=0.0,
                   help="seconds to shift timed (Premiere) messages, e.g. minus the countdown length")
    p = add("sample", cmd_sample, help="print the chat for a time window")
    p.add_argument("--start", type=float, default=0); p.add_argument("--duration", type=float, default=60)
    p = add("still", cmd_still, help="one frame with the overlay, to judge the look")
    p.add_argument("--at", type=float, required=True); p.add_argument("-o", "--output")
    p = add("render", cmd_render, help="burn the chat into a copy of the video")
    p.add_argument("--start", type=float, default=0); p.add_argument("--duration", type=float)
    p.add_argument("--green-screen", action="store_true",
                   help="the chat alone on #00FF00 instead of the video, for a chroma key (OBS's defaults key it cleanly)")
    p.add_argument("-o", "--output")
    add("styles", cmd_styles, video=False, help="list chat styles")
    add("settings", cmd_settings, video=False, help="print the effective settings")
    p = add("eval", cmd_eval, video=False, help="scorecard for a chat file (offline, free); --vs compares two")
    p.add_argument("chat", type=Path, help="chat.<style>.json")
    p.add_argument("--analysis", type=Path, help="moments.json (default: the one beside the chat, if any)")
    p.add_argument("--vs", type=Path, metavar="OTHER.json", help="second chat: side-by-side scorecard with deltas")
    p.add_argument("--judge", action="store_true", help="also run a blind LLM A/B on --vs (eval.judge_model, ~$0.01)")
    p.add_argument("--windows", type=int, help="windows for --judge (default eval.judge_windows)")
    p.add_argument("--json", action="store_true", help="print the metrics as JSON")

    args = ap.parse_args(argv)
    try:
        cfg = load_cfg(args)
        args.fn(args, cfg)
    except settings.SlopchatError as e:
        sys.exit(f"slopchat: {e}")
    finally:
        if openai_api.LEDGER.rows:
            print(openai_api.LEDGER.summary(), file=sys.stderr)
