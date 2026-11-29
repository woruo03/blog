#!/usr/bin/env python3
"""Static linter + built-HTML verifier + dark/light PNG preview renderer for
inline <svg> and {{< mermaid >}} diagrams in this Hugo + Blowfish blog.

Usage:
    python3 .agents/skills/blog-diagram/scripts/verify_diagrams.py <post.md>
            [--html <built/index.html>] [--out <preview_dir>] [--no-render]
"""

import argparse
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

BLOWFISH_VARS = {
    "var(--color-neutral)": "255, 255, 255",
    "var(--color-neutral-50)": "248, 250, 252",
    "var(--color-neutral-100)": "241, 245, 249",
    "var(--color-neutral-200)": "226, 232, 240",
    "var(--color-neutral-300)": "203, 213, 225",
    "var(--color-neutral-400)": "148, 163, 184",
    "var(--color-neutral-500)": "100, 116, 139",
    "var(--color-neutral-600)": "71, 85, 105",
    "var(--color-neutral-700)": "51, 65, 85",
    "var(--color-neutral-800)": "30, 41, 59",
    "var(--color-neutral-900)": "15, 23, 42",
    "var(--color-primary-50)": "239, 246, 255",
    "var(--color-primary-100)": "219, 234, 254",
    "var(--color-primary-200)": "191, 219, 254",
    "var(--color-primary-300)": "147, 197, 253",
    "var(--color-primary-400)": "96, 165, 250",
    "var(--color-primary-500)": "59, 130, 246",
    "var(--color-primary-600)": "37, 99, 235",
    "var(--color-primary-700)": "29, 78, 216",
    "var(--color-primary-800)": "30, 64, 175",
    "var(--color-primary-900)": "30, 58, 138",
    "var(--color-secondary-50)": "236, 254, 255",
    "var(--color-secondary-100)": "207, 250, 254",
    "var(--color-secondary-200)": "165, 243, 252",
    "var(--color-secondary-300)": "103, 232, 249",
    "var(--color-secondary-400)": "34, 211, 238",
    "var(--color-secondary-500)": "6, 182, 212",
    "var(--color-secondary-600)": "8, 145, 178",
    "var(--color-secondary-700)": "14, 116, 144",
    "var(--color-secondary-800)": "21, 94, 117",
    "var(--color-secondary-900)": "22, 78, 99",
}

SVG_NS = "{http://www.w3.org/2000/svg}"


def strip_fenced_code(md: str) -> str:
    return re.sub(r"```[\s\S]*?```", "", md)


def lint_svgs(md: str) -> tuple[list[str], list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    cleaned = strip_fenced_code(md)

    figure_blocks = re.findall(r"<figure\b[^>]*>[\s\S]*?</figure>", cleaned)
    svg_blocks: list[str] = []
    seen_ids: dict[str, int] = {}
    seen_prefixes: dict[str, int] = {}

    for idx, fig in enumerate(figure_blocks, 1):
        if "<svg" not in fig:
            continue
        if re.search(r"\n[ \t]*\n", fig):
            errors.append(
                f"SVG #{idx}: found blank line inside <figure>/<svg> (Goldmark will truncate HTML block)"
            )
        m = re.search(r"<svg\b[\s\S]*?</svg>", fig)
        if m:
            svg_blocks.append(m.group(0))

    # Also catch standalone <svg> not wrapped in <figure>
    outside = re.sub(r"<figure\b[^>]*>[\s\S]*?</figure>", "", cleaned)
    for m in re.finditer(r"<svg\b[\s\S]*?</svg>", outside):
        svg_str = m.group(0)
        idx = len(svg_blocks) + 1
        warnings.append(f"SVG #{idx}: recommend wrapping in <figure class=\"not-prose my-6\">")
        if re.search(r"\n[ \t]*\n", svg_str):
            errors.append(f"SVG #{idx}: found blank line inside <svg>")
        svg_blocks.append(svg_str)

    for idx, svg in enumerate(svg_blocks, 1):
        try:
            root = ET.fromstring(svg)
        except ET.ParseError as exc:
            errors.append(f"SVG #{idx}: XML parse error: {exc}")
            continue

        if root.attrib.get("role") != "img" or not root.attrib.get("aria-label", "").strip():
            warnings.append(f"SVG #{idx}: missing role=\"img\" or non-empty aria-label")

        vb = root.attrib.get("viewBox", "")
        parts = vb.split()
        vw = vh = None
        if len(parts) == 4:
            try:
                _, _, vw, vh = [float(x) for x in parts]
                if vw < 640 or vw > 960:
                    warnings.append(
                        f"SVG #{idx}: viewBox width {vw:g} outside recommended 640..960 range"
                    )
            except ValueError:
                errors.append(f"SVG #{idx}: invalid viewBox '{vb}'")
        else:
            errors.append(f"SVG #{idx}: missing or malformed viewBox '{vb}'")

        # Check duplicate element IDs across page
        for el in root.iter():
            el_id = el.attrib.get("id")
            if el_id:
                if el_id in seen_ids:
                    errors.append(
                        f"SVG #{idx}: duplicate id='{el_id}' (already used in SVG #{seen_ids[el_id]})"
                    )
                else:
                    seen_ids[el_id] = idx

            if el.tag in (f"{SVG_NS}g", "g") and el.attrib.get("class"):
                cls = el.attrib["class"].split()[0]
                if cls in seen_prefixes and seen_prefixes[cls] != idx:
                    errors.append(
                        f"SVG #{idx}: duplicate root CSS prefix '.{cls}' (already used in SVG #{seen_prefixes[cls]})"
                    )
                else:
                    seen_prefixes[cls] = idx

            if vw and vh and el.tag in (f"{SVG_NS}text", "text"):
                try:
                    tx = float(el.attrib.get("x", "0"))
                    ty = float(el.attrib.get("y", "0"))
                    if tx < 0 or tx > vw or ty < 0 or ty > vh:
                        warnings.append(
                            f"SVG #{idx}: <text> '{(el.text or '').strip()}' at ({tx:g},{ty:g}) outside viewBox"
                        )
                except ValueError:
                    pass

        # Inspect <style> font sizes and hardcoded light/dark colors
        style_text = "\n".join((el.text or "") for el in root.iter() if el.tag in (f"{SVG_NS}style", "style"))
        for fs_m in re.finditer(r"font-size\s*:\s*([0-9.]+)\s*px", style_text):
            if float(fs_m.group(1)) < 11.0:
                warnings.append(f"SVG #{idx}: font-size {fs_m.group(1)}px is below 11px readability floor")

        if re.search(r"fill\s*:\s*(#fff\b|#ffffff\b|white\b|#000\b|#000000\b|black\b)", style_text, re.I):
            warnings.append(
                f"SVG #{idx}: found hardcoded white/black fill in <style>; prefer Blowfish CSS vars"
            )
        if style_text and "html.dark" not in style_text:
            warnings.append(f"SVG #{idx}: <style> has no html.dark overrides for dark-mode adaptation")

    return errors, warnings, svg_blocks


def lint_mermaid(md: str) -> tuple[list[str], list[str], int]:
    errors: list[str] = []
    warnings: list[str] = []
    cleaned = strip_fenced_code(md)
    blocks = re.findall(r"\{\{<\s*mermaid\s*>\}\}([\s\S]*?)\{\{<\s*/mermaid\s*>\}\}", cleaned)

    for idx, raw in enumerate(blocks, 1):
        block = raw.strip()
        if re.search(r"-\.-\|", block):
            errors.append(
                f"Mermaid #{idx}: invalid dotted label syntax '-.-|...|'; use '-. label .-'"
            )

        is_lr = bool(re.search(r"^\s*(flowchart|graph)\s+LR\b", block, re.M))
        if is_lr and re.search(r"\bdirection\s+TB\b|~~~", block):
            warnings.append(
                f"Mermaid #{idx}: flowchart LR combined with direction TB / ~~~ causes dagre horizontal squishing; use inline SVG or flowchart TB"
            )
        if is_lr:
            nodes = set(re.findall(r"\b([A-Za-z_][A-Za-z0-9_]*)\s*[\[\(\{]", block))
            if len(nodes) >= 6:
                warnings.append(
                    f"Mermaid #{idx}: flowchart LR has {len(nodes)} nodes (risk of tiny text); consider flowchart TB"
                )

        if re.search(r"^\s*(classDef|style)\b[^\n]*\bfill\s*:", block, re.M):
            warnings.append(
                f"Mermaid #{idx}: hardcoded fill: in classDef/style breaks Blowfish dark/light auto-switch; use stroke-only highlights"
            )

        for line in block.splitlines():
            s = line.strip()
            if not s or s.startswith(("%%", "classDef", "class ", "style ", "subgraph ")):
                continue
            # Detect unquoted [...] containing parentheses
            for m in re.finditer(r"\[([^\]\"]*)\]", s):
                inner = m.group(1)
                if "(" in inner or ")" in inner:
                    warnings.append(
                        f"Mermaid #{idx}: unquoted node label with parentheses '[{inner}]'; wrap in quotes"
                    )

    return errors, warnings, len(blocks)


def verify_built_html(html_path: Path, expected_svgs: int, expected_mermaid: int) -> list[str]:
    errors: list[str] = []
    html = html_path.read_text(encoding="utf-8")
    built_svgs = re.findall(r'<svg\b[^>]*class="w-full h-auto"[\s\S]*?</svg>', html)
    if len(built_svgs) != expected_svgs:
        errors.append(
            f"HTML check: expected {expected_svgs} responsive inline <svg>, found {len(built_svgs)} (possible Goldmark truncation)"
        )
    built_mermaid = len(re.findall(r'<pre class="not-prose mermaid">', html))
    if built_mermaid != expected_mermaid:
        errors.append(
            f"HTML check: expected {expected_mermaid} Mermaid block(s), found {built_mermaid}"
        )
    for m in re.finditer(r"<pre><code[^>]*>([\s\S]*?)</code></pre>", html):
        if re.search(r"&lt;(rect|path|text|line|/svg|g)\b", m.group(1)):
            errors.append("HTML check: detected leaked SVG tags inside <pre><code> block!")
            break
    return errors


def substitute_vars(svg: str) -> str:
    for key, val in BLOWFISH_VARS.items():
        svg = svg.replace(key, val)
    return svg


def inject_backdrop(svg: str, color: str) -> str:
    rect = f'<rect width="100%" height="100%" fill="{color}"/>'
    if "</defs>" in svg:
        return svg.replace("</defs>", f"</defs>{rect}", 1)
    if "</style>" in svg:
        return svg.replace("</style>", f"</style>{rect}", 1)
    return re.sub(r"(<svg\b[^>]*>)", rf"\1{rect}", svg, count=1)


def render_previews(svgs: list[str], out_dir: Path) -> list[str]:
    if not svgs:
        return []
    if shutil.which("magick") is None:
        return ["Render error: ImageMagick `magick` not found in PATH."]
    out_dir.mkdir(parents=True, exist_ok=True)
    for idx, svg in enumerate(svgs, 1):
        dark_svg = substitute_vars(svg.replace("html.dark ", ""))
        dark_svg = inject_backdrop(dark_svg, "#1e293b")
        dark_src = out_dir / f"diagram_{idx}_dark.svg"
        dark_png = out_dir / f"diagram_{idx}_dark.png"
        dark_src.write_text(dark_svg, encoding="utf-8")
        subprocess.run(["magick", "-density", "144", str(dark_src), str(dark_png)], check=True)

        # Strip both single-line and multi-line html.dark rules for light preview
        light_svg = re.sub(r"html\.dark[^{]*\{[^}]*\}", "", svg, flags=re.S)
        light_svg = substitute_vars(light_svg)
        light_svg = inject_backdrop(light_svg, "#ffffff")
        light_src = out_dir / f"diagram_{idx}_light.svg"
        light_png = out_dir / f"diagram_{idx}_light.png"
        light_src.write_text(light_svg, encoding="utf-8")
        subprocess.run(["magick", "-density", "144", str(light_src), str(light_png)], check=True)

        print(f"PREVIEW diagram #{idx}:")
        print(f"  dark:  {dark_png}")
        print(f"  light: {light_png}")
    return []


def main() -> int:
    parser = argparse.ArgumentParser(description="Lint and preview blog SVG & Mermaid diagrams.")
    parser.add_argument("markdown", type=Path, help="Path to post Markdown file")
    parser.add_argument("--html", type=Path, default=None, help="Path to built Hugo HTML file")
    parser.add_argument("--out", type=Path, default=Path("/tmp/svg-preview"), help="Output directory for PNG previews")
    parser.add_argument("--no-render", action="store_true", help="Skip PNG rendering")
    args = parser.parse_args()

    md = args.markdown.read_text(encoding="utf-8")
    svg_err, svg_warn, svgs = lint_svgs(md)
    mmd_err, mmd_warn, mmd_count = lint_mermaid(md)
    html_err = verify_built_html(args.html, len(svgs), mmd_count) if args.html else []

    all_errors = svg_err + mmd_err + html_err
    all_warnings = svg_warn + mmd_warn

    print(f"[{args.markdown}] SVGs: {len(svgs)}, Mermaid: {mmd_count}, Errors: {len(all_errors)}, Warnings: {len(all_warnings)}")
    for w in all_warnings:
        print(f"  WARN:  {w}")
    for e in all_errors:
        print(f"  ERROR: {e}")

    if not all_errors and not args.no_render and svgs:
        render_err = render_previews(svgs, args.out)
        for e in render_err:
            print(f"  ERROR: {e}")
        all_errors.extend(render_err)

    return 1 if all_errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
