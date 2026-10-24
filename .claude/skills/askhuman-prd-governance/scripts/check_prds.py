#!/usr/bin/env python3
"""Read-only structural checks for AskHuman's general PRD register."""

import argparse
from collections import Counter
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit


REGISTER = Path("docs/PRDs/PRD-Geral-Implementacao.md")
LINK = re.compile(r"\[[^\]\n]*\]\((<[^>]+>|[^\s)]+)\)")


def visible_markdown(text):
    """Exclude fenced examples from structural checks."""
    marker = None
    for line in text.splitlines():
        fence = re.match(r"^\s*(`{3,}|~{3,})(.*)$", line)
        if fence:
            token, suffix = fence.groups()
            if marker is None:
                marker = token
            elif token[0] == marker[0] and len(token) >= len(marker) and not suffix.strip():
                marker = None
            continue
        if marker is None:
            yield line


def local_path(base, target):
    target = target.strip("<>")
    url = urlsplit(target)
    if url.scheme or url.netloc or not url.path:
        return None
    return (base / unquote(url.path)).resolve()


def macro_children(indexed, contents, files, errors):
    """A macro owns stages explicitly linked in its E0/E1/... table rows."""
    owners = {}
    for macro in sorted(indexed):
        lines = list(visible_markdown(contents.get(macro, "")))
        if not any(re.match(r"^# PRD MACRO\b", line) for line in lines):
            continue
        stage_ids = set()
        for line in lines:
            cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
            if not line.startswith("|") or len(cells) < 2 or not re.fullmatch(r"E\d+[a-z]?", cells[0]):
                continue
            stage_id = cells[0]
            if stage_id in stage_ids:
                errors.append(f"Duplicate stage {stage_id} in macro: {macro}")
            stage_ids.add(stage_id)
            targets = LINK.findall(cells[1])
            child = local_path(macro.parent, targets[0]) if len(targets) == 1 else None
            if child not in files:
                errors.append(f"{macro.name} {stage_id}: expected one existing local stage PRD link")
                continue
            child_lines = visible_markdown(contents.get(child, ""))
            if not any(re.match(rf"^# PRD {re.escape(stage_id)}\b", item) for item in child_lines):
                errors.append(f"{macro.name} {stage_id}: linked PRD has no matching stage title: {child}")
                continue
            if child in owners:
                errors.append(f"Stage PRD has multiple ownership entries: {child}")
            owners[child] = macro
            if child in indexed:
                errors.append(f"Stage PRD must be indexed only by its macro, not by the general register: {child}")
    return set(owners)


def check(root):
    errors = []
    register = root / REGISTER
    if not register.is_file():
        return [f"Missing general register: {REGISTER.as_posix()}"], 0

    candidates = set(root.glob("*.md")) | set((root / "docs").rglob("*.md"))
    # Ordered packages use names such as 00-PRD-MACRO-Topic.md.
    files = {p for p in candidates if re.match(r"^(?:\d+-)?PRD.*\.md$", p.name)}
    files = {p.resolve() for p in files if p.is_file() and p.resolve() != register.resolve()}
    contents = {}
    for path in sorted(files | {register.resolve()}):
        try:
            contents[path] = path.read_text(encoding="utf-8", errors="strict")
        except (OSError, UnicodeError) as exc:
            errors.append(f"Cannot read UTF-8 document {path.relative_to(root)}: {exc}")
    if register.resolve() not in contents:
        return errors, len(files)

    lines = list(visible_markdown(contents[register.resolve()]))
    if any(re.match(r"^(?:#{1,6}\s+|\*\*)Hist[oó]rico\b", line) for line in lines):
        errors.append("General register must contain only the current version; move modification history to WORKLOG.md")
    entries = []
    details = []
    for line in lines:
        heading = re.match(r"^## (PRD-\d+)\b", line)
        if heading:
            details.append(heading.group(1))
        if not re.match(r"^\|\s*PRD-\d+\b", line):
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        entry_id = re.match(r"PRD-\d+", cells[0]).group(0)
        if len(cells) != 5 or any(not cell for cell in cells):
            errors.append(f"{entry_id}: expected five populated overview columns")
        targets = LINK.findall(cells[0])
        path = local_path(register.parent, targets[0]) if len(targets) == 1 else None
        if path is None or path.suffix.lower() != ".md":
            errors.append(f"{entry_id}: expected one local Markdown PRD link in the first column")
            continue
        entries.append((entry_id, path))

    if not entries:
        errors.append("No PRD overview entries found")
    for label, values in [("overview ID", [i for i, _ in entries]),
                          ("PRD path", [p for _, p in entries]),
                          ("detailed section", details)]:
        for value, count in Counter(values).items():
            if count > 1:
                errors.append(f"Duplicate {label}: {value}")
    ids = {i for i, _ in entries}
    for entry_id in sorted(ids - set(details)):
        errors.append(f"Missing detailed section: {entry_id}")
    for entry_id in sorted(set(details) - ids):
        errors.append(f"Detailed section has no overview entry: {entry_id}")
    indexed = {p for _, p in entries}
    children = macro_children(indexed, contents, files, errors)
    for path in sorted(files - indexed - children):
        errors.append(f"Unregistered PRD: {path.relative_to(root).as_posix()}")
    for entry_id, path in entries:
        if path not in files:
            errors.append(f"{entry_id}: target is missing or outside root/docs PRD discovery: {path}")
    for target in LINK.findall("\n".join(lines)):
        path = local_path(register.parent, target)
        if path is not None and not path.exists():
            errors.append(f"Broken local register link: {target}")
    return errors, len(files)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd(), help="Active AskHuman checkout")
    args = parser.parse_args()
    root = args.root.resolve()
    errors, count = check(root)
    for error in errors:
        print(f"ERROR: {error}")
    if errors:
        print(f"FAIL: {len(errors)} issue(s); no files changed.")
        return 1
    print(f"PASS: {count} PRD files; hierarchical coverage, IDs, detailed sections, UTF-8 and local links are consistent.")
    print("Acceptance, implementation truth, anchors and remote availability require manual review.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
