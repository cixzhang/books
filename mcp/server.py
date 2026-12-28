#!/usr/bin/env python3
"""Threadbound Books MCP server (stdio).

Tools are the interface (SPEC.md, "Agent access model"): an agent lists
books, fetches a book packet (metadata + spine/nav + passages with stable
IDs), reads passage ranges, and installs agent-built views/plugins into a
book's local view set. The host validates every install: schema, surface,
and that every referenced passage ID exists in the book.

Library layout: book folders under $THREADBOUND_LIBRARY (default: the
parent of this mcp/ directory, i.e. the books repo root). A book folder
has meta.json + passages.json. Imported EPUBs land in imported/<slug>/.
Installed views land in <book>/views/<view-id>.json.
"""
import hashlib
import json
import os
import re
import time
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from mcp.server.fastmcp import FastMCP

LIBRARY = Path(os.environ.get(
    "THREADBOUND_LIBRARY", Path(__file__).resolve().parent.parent))
SURFACES = {"full", "sheet", "panel", "popover", "inline"}
CAPABILITIES = {
    "text-pipeline", "inline-renderers", "popover-overlays",
    "anchored-overlays", "full-view", "drawer-panel", "data-store",
    "events", "commands", "widgets", "export",
}

mcp = FastMCP("threadbound-books")


# ---------------------------------------------------------------- library
def _book_dirs():
    """slug -> Path for every book folder (root books + imported/)."""
    out = {}
    roots = [LIBRARY, LIBRARY / "imported"]
    for root in roots:
        if not root.is_dir():
            continue
        for child in sorted(root.iterdir()):
            if child.is_dir() and (child / "meta.json").exists() \
                    and (child / "passages.json").exists():
                out[child.name] = child
    return out


def _load_book(slug: str):
    dirs = _book_dirs()
    if slug not in dirs:
        raise ValueError(
            f"unknown book {slug!r}; known: {sorted(dirs)}")
    path = dirs[slug]
    meta = json.loads((path / "meta.json").read_text())
    passages = json.loads((path / "passages.json").read_text())["passages"]
    return path, meta, passages


def _views(path: Path):
    vdir = path / "views"
    if not vdir.is_dir():
        return []
    return [json.loads(p.read_text())
            for p in sorted(vdir.glob("*.json")) if p.name != "index.json"]


# ---------------------------------------------------------------- tools
@mcp.tool()
def list_books() -> dict:
    """List books in the library with slug, title, author, passage count."""
    out = []
    for slug, path in _book_dirs().items():
        meta = json.loads((path / "meta.json").read_text())
        n = len(json.loads(
            (path / "passages.json").read_text())["passages"])
        out.append({
            "slug": slug,
            "title": meta.get("title"),
            "subtitle": meta.get("subtitle"),
            "author": meta.get("author"),
            "languagePair": meta.get("languagePair"),
            "passages": n,
            "version": meta.get("version"),
            "imported": path.parent.name == "imported",
            "views": [v["id"] for v in _views(path)],
        })
    return {"books": out}


@mcp.tool()
def get_book_packet(book: str) -> dict:
    """Book packet for agent work: metadata, chapters/spine, settings and
    plugin declarations, passage ID index, installed views, and the view
    contract. Fetch passage text with get_passages."""
    path, meta, passages = _load_book(book)
    return {
        "book": book,
        "meta": meta,
        "passageIds": [p["id"] for p in passages],
        "passageCount": len(passages),
        "installedViews": _views(path),
        "viewContract": {
            "required": ["id", "title", "surface"],
            "surfaces": sorted(SURFACES),
            "capabilities": sorted(CAPABILITIES),
            "notes": (
                "A view/plugin package is JSON: {id, title, surface, "
                "capabilities[], settings[] (schema like meta.json), "
                "layout{}, augmentations[{passageId, ...fields}]}. "
                "Augmentations anchor derived content (e.g. pinyin, "
                "translation) to stable passage IDs; the host validates "
                "that every passageId exists. Views run sandboxed with "
                "ctx capabilities only — no network/filesystem."),
        },
    }


@mcp.tool()
def get_passages(book: str, start: int = 0, count: int = 20) -> dict:
    """Passages by index range [start, start+count). Each passage has a
    stable id plus text fields (zh/py/en or en, depending on the book)."""
    _, _, passages = _load_book(book)
    start = max(0, start)
    return {
        "book": book,
        "total": len(passages),
        "start": start,
        "passages": passages[start:start + max(0, count)],
    }


@mcp.tool()
def install_view(book: str, view_package: dict) -> dict:
    """Install an agent-built view/plugin package into a book's local view
    set. Validates schema, surface, capabilities, and passage references.
    Reinstalling the same id updates it in place."""
    path, meta, passages = _load_book(book)
    pkg = view_package
    errors = []
    vid = pkg.get("id", "")
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", vid or ""):
        errors.append("id must be a lowercase slug")
    if not pkg.get("title"):
        errors.append("title is required")
    if pkg.get("surface") not in SURFACES:
        errors.append(f"surface must be one of {sorted(SURFACES)}")
    bad_caps = set(pkg.get("capabilities", [])) - CAPABILITIES
    if bad_caps:
        errors.append(f"unknown capabilities: {sorted(bad_caps)}")
    known_ids = {p["id"] for p in passages}
    augs = pkg.get("augmentations", [])
    missing = [a.get("passageId") for a in augs
               if a.get("passageId") not in known_ids]
    if missing:
        errors.append(f"augmentations reference unknown passageIds: "
                      f"{missing[:5]}")
    if errors:
        return {"ok": False, "book": book, "errors": errors}
    pkg = dict(pkg)
    pkg["source"] = pkg.get("source", "agent")
    pkg["book"] = book
    vdir = path / "views"
    vdir.mkdir(exist_ok=True)
    (vdir / f"{vid}.json").write_text(
        json.dumps(pkg, ensure_ascii=False, indent=1))
    return {"ok": True, "book": book, "viewId": vid,
            "augmentations": len(augs),
            "installedViews": [v["id"] for v in _views(path)]}


@mcp.tool()
def list_views(book: str) -> dict:
    """Views/plugins installed on a book (book-provided + agent-built)."""
    path, meta, _ = _load_book(book)
    book_views = [dict(p, source="book") for p in meta.get("plugins", [])]
    return {"book": book, "views": book_views + _views(path)}


def _coverage(path, passages):
    """Passages carrying pinyin/English, base fields + view layers."""
    known = {p["id"] for p in passages}
    py = {p["id"] for p in passages if (p.get("py") or "").strip() or
          any((sg.get("reading") or "").strip() for sg in p.get("segments") or [])}
    en = {p["id"] for p in passages if (p.get("en") or "").strip()}
    for v in _views(path):
        for a in v.get("augmentations", []):
            if a.get("passageId") not in known:
                continue
            if (a.get("py") or "").strip() or any((sg.get("reading") or "").strip()
                    for sg in a.get("segments") or []):
                py.add(a.get("passageId"))
            if (a.get("en") or "").strip():
                en.add(a.get("passageId"))
    return {"pinyin": len(py), "english": len(en),
            "total": len(passages)}


@mcp.tool()
def get_progress(book: str) -> dict:
    """Agent-readable reading progress: position, percent, furthest,
    last read, per-book daily history, and pinyin/English layer
    coverage — everything needed to work just ahead of the reader.
    Recorded by set_progress here, or exported from the app in a
    book packet / sync bundle (the device copy is authoritative
    for in-app reading)."""
    path, _, passages = _load_book(book)
    pf = path / "progress.json"
    base = {"book": book, "spineIndex": 0,
            "passageId": passages[0]["id"] if passages else None,
            "percent": 0, "note": "no progress recorded yet"}
    if pf.exists():
        try:
            stored = json.loads(pf.read_text())
        except (ValueError, OSError):
            stored = {}
        if isinstance(stored, dict):
            for k in ("spineIndex", "furthestIndex"):
                if type(stored.get(k)) is int and stored[k] >= 0:
                    base[k] = min(stored[k],
                                  max(0, len(passages) - 1))
            if stored.get("passageId") in {p["id"] for p in passages}:
                base["passageId"] = stored["passageId"]
            if isinstance(stored.get("percent"), (int, float)):
                base["percent"] = round(
                    min(100.0, max(0.0, stored["percent"])), 4)
            if type(stored.get("lastReadAt")) is int and \
                    stored["lastReadAt"] >= 0:
                base["lastReadAt"] = stored["lastReadAt"]
            if isinstance(stored.get("days"), dict):
                base["days"] = {
                    k: min(v, 86400) for k, v in
                    stored["days"].items()
                    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", k)
                    and type(v) in (int, float) and v > 0}
            base.pop("note", None)
    base["coverage"] = _coverage(path, passages)
    return base


@mcp.tool()
def set_progress(book: str, passage_id: str = "",
                 spine_index: int = -1, percent: float = -1,
                 last_read_at: int = 0) -> dict:
    """Record reading progress for a book (agent-side mirror of the
    app's per-book progress). Passage ID wins; percent derives
    from position when not given. Furthest only moves forward."""
    path, _, passages = _load_book(book)
    ids = [p["id"] for p in passages]
    if passage_id:
        if passage_id not in ids:
            return {"ok": False,
                    "errors": [f"unknown passageId {passage_id!r}"]}
        spine_index = ids.index(passage_id)
    elif spine_index < 0:
        return {"ok": False, "errors":
                ["passage_id or spine_index required"]}
    spine_index = max(0, min(spine_index, len(passages) - 1))
    if percent < 0:
        percent = (spine_index + 1) / max(1, len(passages)) * 100
    pf = path / "progress.json"
    prev = {}
    if pf.exists():
        try:
            loaded = json.loads(pf.read_text())
            if isinstance(loaded, dict):
                prev = loaded
        except (ValueError, OSError):
            prev = {}
    record = {
        "book": book, "spineIndex": spine_index,
        "passageId": ids[spine_index] if ids else None,
        "percent": round(min(100.0, max(0.0, percent)), 4),
        "furthestIndex": max(prev.get("furthestIndex", 0) if isinstance(prev.get("furthestIndex"), int) else 0,
                             spine_index),
        "lastReadAt": last_read_at or prev.get("lastReadAt", 0),
        "days": prev.get("days", {}),
    }
    pf.write_text(json.dumps(record, ensure_ascii=False, indent=1))
    return {"ok": True, **record,
            "coverage": _coverage(path, passages)}


@mcp.tool()
def translation_queue(book: str, ahead: int = 60,
                      start_index: int = -1) -> dict:
    """Just-in-time translation queue: the next passages ahead of
    the reading position still missing pinyin/English, with source
    text and the augmentation reply contract. Generate layers for
    these, install_view them (or attach in-app as an augmentation
    package), and the queue advances — no whole-book translation
    up front."""
    path, meta, passages = _load_book(book)
    if start_index < 0:
        start_index = get_progress(book).get("spineIndex", 0)
    ahead = max(1, min(120, ahead))
    covered_py, covered_en = set(), set()
    for v in _views(path):
        for a in v.get("augmentations", []):
            if (a.get("py") or "").strip() or any((sg.get("reading") or "").strip()
                    for sg in a.get("segments") or []):
                covered_py.add(a.get("passageId"))
            if (a.get("en") or "").strip():
                covered_en.add(a.get("passageId"))
    queue = []
    for i in range(max(0, start_index), len(passages)):
        if len(queue) >= ahead:
            break
        p = passages[i]
        if not p.get("zh"):
            continue
        missing = []
        if not ((p.get("py") or "").strip() or any((sg.get("reading") or "").strip()
                    for sg in p.get("segments") or [])
                or p["id"] in covered_py):
            missing.append("py")
        if not ((p.get("en") or "").strip() or p["id"] in covered_en):
            missing.append("en")
        if missing:
            queue.append({"index": i, "id": p["id"],
                          "zh": p["zh"], "missing": missing})
    return {
        "book": book, "startIndex": start_index,
        "coverage": _coverage(path, passages),
        "nextUncoveredIndex": queue[0]["index"] if queue else None,
        "passages": queue,
        "replyContract": [
            f"install_view a view {{id: 'jit-translation-"
            f"{queue[0]['index'] if queue else start_index}-"
            f"{int(time.time() * 1000):x}', title: "
            "'Pinyin + English (ahead)', surface: 'inline', "
            "capabilities: ['text-pipeline'], augmentations: "
            "[{passageId, py?, en?, segments?}]}",
            "segments preferred: [{text, reading?}] one hanzi per "
            "segment concatenating exactly to zh (ruby pinyin); "
            "py is tone-mark, one syllable per hanzi",
            "en: faithful translation of zh; only listed "
            "passageIds; never alter zh",
        ],
    }


# ---------------------------------------------------------------- EPUB
NS = {"opf": "http://www.idpf.org/2007/opf",
      "dc": "http://purl.org/dc/elements/1.1/",
      "c": "urn:oasis:names:tc:opendocument:xmlns:container",
      "x": "http://www.w3.org/1999/xhtml"}


def _text(el):
    return re.sub(r"\s+", " ", "".join(el.itertext())).strip()


def _parse_xhtml(data: bytes, chapter_id: str):
    """Passages from one spine document. Section.passage elements keep
    their ids and zh/py/en fields; otherwise block elements become
    passages with generated stable ids."""
    root = ET.fromstring(data)
    passages = []
    sections = [e for e in root.iter()
                if e.tag.endswith("}section")
                and "passage" in (e.get("class") or "")]
    if sections:
        for i, sec in enumerate(sections, 1):
            p = {"id": sec.get("id") or f"{chapter_id}-p{i:03d}"}
            for child in sec:
                cls = child.get("class") or ""
                if child.tag.endswith("}p") and cls in ("zh", "py", "en"):
                    p[cls] = _text(child)
            if len(p) > 1:
                passages.append(p)
        return passages
    n = 0
    for el in root.iter():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag in ("p", "h1", "h2", "h3", "blockquote", "li"):
            t = _text(el)
            if t:
                n += 1
                # generated ids: element ids in the wild collide
                # (heading vs first passage); sequence is stable
                # across re-imports of the same file
                passages.append(
                    {"id": f"{chapter_id}-p{n:03d}", "en": t})
    return passages


@mcp.tool()
def import_epub(path: str, slug: str = "") -> dict:
    """Import a real EPUB file into the library as a book folder:
    parses container.xml -> OPF (metadata, manifest, spine, nav),
    extracts passages with stable IDs from spine XHTML, writes
    imported/<slug>/{meta.json,passages.json} (+ cover if present).
    The imported book is then usable by every other tool, so an agent
    can augment it with views/plugins (pinyin, translation, layout)."""
    epub_path = Path(path).expanduser()
    if not epub_path.is_file():
        return {"ok": False, "errors": [f"no such file: {path}"]}
    with zipfile.ZipFile(epub_path) as z:
        names = set(z.namelist())
        container = ET.fromstring(z.read("META-INF/container.xml"))
        opf_name = container.find(
            ".//c:rootfile", NS).get("full-path")
        opf = ET.fromstring(z.read(opf_name))
        base = str(Path(opf_name).parent)
        base = "" if base == "." else base + "/"

        def dc(tag):
            el = opf.find(f".//dc:{tag}", NS)
            return _text(el) if el is not None else None

        manifest = {}
        cover_href = None
        for item in opf.findall(".//opf:manifest/opf:item", NS):
            manifest[item.get("id")] = item
            if "cover-image" in (item.get("properties") or ""):
                cover_href = item.get("href")
        spine = [r.get("idref")
                 for r in opf.findall(".//opf:spine/opf:itemref", NS)]

        passages, chapters = [], []
        for idx, idref in enumerate(spine):
            item = manifest.get(idref)
            if item is None or "xhtml" not in (
                    item.get("media-type") or ""):
                continue
            href = base + item.get("href")
            if href not in names or "cover" in item.get("href"):
                continue
            doc = z.read(href)
            ch_id = idref if re.fullmatch(r"[a-z0-9-]+", idref) \
                else f"ch{idx + 1}"
            ps = _parse_xhtml(doc, ch_id)
            if not ps:
                continue
            title_el = ET.fromstring(doc).find(".//x:title", NS)
            chapters.append({
                "id": ch_id,
                "title": _text(title_el) if title_el is not None
                else ch_id,
                "passages": len(ps)})
            seen = {q["id"] for q in passages}
            for q in ps:  # heading ids can collide with passage ids
                if q["id"] in seen:
                    q["id"] = q["id"] + "-h"
                seen.add(q["id"])
            passages.extend(ps)
        cover_bytes = None
        if cover_href and base + cover_href in names:
            cover_bytes = z.read(base + cover_href)

    title = dc("title") or epub_path.stem
    if not slug:
        stem = epub_path.stem.lower()
        if stem in ("book", "index", "content"):
            stem = epub_path.parent.name.lower()
        slug = re.sub(r"[^a-z0-9]+", "-", stem).strip("-") or "imported"
        if slug in _book_dirs():
            slug = slug + "-imported"
    dest = LIBRARY / "imported" / slug
    dest.mkdir(parents=True, exist_ok=True)
    meta = {
        "slug": slug, "title": title, "author": dc("creator"),
        "kind": "epub", "enhanced": False,
        "languagePair": [dc("language")] if dc("language") else [],
        "identifier": dc("identifier"),
        "sourceEpub": epub_path.name,
        "sourceSha256": hashlib.sha256(
            epub_path.read_bytes()).hexdigest()[:16],
        "chapters": chapters, "settings": [], "plugins": [],
        "version": 1,
    }
    (dest / "meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=1))
    (dest / "passages.json").write_text(json.dumps(
        {"passages": passages}, ensure_ascii=False, indent=1))
    if cover_bytes:
        (dest / "cover.jpg").write_bytes(cover_bytes)
    fields = sorted({k for p in passages for k in p if k != "id"})
    return {"ok": True, "slug": slug, "title": title,
            "author": meta["author"], "chapters": chapters,
            "passages": len(passages), "passageFields": fields,
            "firstPassageId": passages[0]["id"] if passages else None,
            "folder": str(dest)}


if __name__ == "__main__":
    mcp.run()  # stdio transport
