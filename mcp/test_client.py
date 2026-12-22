#!/usr/bin/env python3
"""End-to-end MCP client test: spawn server over stdio, list tools,
import the built Three Kingdoms EPUB, fetch packet/passages, install a
demo agent view (zh+pinyin+en layout plugin augmenting passages),
list views, and verify a bad install is rejected."""
import asyncio
import json
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

HERE = Path(__file__).resolve().parent
EPUB = HERE.parent / "three-kingdoms" / "book.epub"


def payload(result):
    # FastMCP returns a list result as one content block per item.
    items = [json.loads(c.text) for c in result.content]
    return items[0] if len(items) == 1 else items


async def main():
    params = StdioServerParameters(
        command=sys.executable, args=[str(HERE / "server.py")])
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as s:
            await s.initialize()
            tools = [t.name for t in (await s.list_tools()).tools]
            print("TOOLS:", tools)

            books = payload(await s.call_tool("list_books", {}))["books"]
            print("BOOKS:", [(b["slug"], b["passages"]) for b in books])

            imp = payload(await s.call_tool(
                "import_epub", {"path": str(EPUB)}))
            print("IMPORT:", json.dumps(imp, ensure_ascii=False))
            slug = imp["slug"]

            packet = payload(await s.call_tool(
                "get_book_packet", {"book": slug}))
            print("PACKET:", packet["meta"]["title"],
                  "| passages:", packet["passageCount"],
                  "| first ids:", packet["passageIds"][:3])

            got = payload(await s.call_tool(
                "get_passages",
                {"book": slug, "start": 0, "count": 3}))
            for p in got["passages"]:
                print("PASSAGE:", json.dumps(p, ensure_ascii=False))

            # Demo agent view: layout plugin augmenting the imported
            # EPUB with zh / pinyin / English columns + toggles. The
            # augmentations are built from the passages just fetched,
            # anchored by stable passage ID — exactly what an agent
            # adding pinyin/translation to a plain EPUB would install.
            view = {
                "id": "zh-py-en-layout",
                "title": "中文 · Pinyin · English",
                "surface": "inline",
                "capabilities": ["inline-renderers", "text-pipeline"],
                "source": "agent",
                "layout": {
                    "columns": [
                        {"field": "zh", "lang": "zh",
                         "font": "Songti SC", "size": 21},
                        {"field": "py", "style": "italic",
                         "opacity": 0.68},
                        {"field": "en", "lang": "en"},
                    ],
                    "mode": "side-by-side",
                },
                "settings": [
                    {"id": "showPinyin", "label": "Show pinyin",
                     "type": "toggle", "default": True},
                    {"id": "showEnglish", "label": "Show English",
                     "type": "toggle", "default": True},
                    {"id": "columnMode", "label": "Layout",
                     "type": "segmented",
                     "options": ["side-by-side", "stacked"],
                     "default": "side-by-side"},
                ],
                "augmentations": [
                    {"passageId": p["id"], "zh": p.get("zh"),
                     "py": p.get("py"), "en": p.get("en")}
                    for p in got["passages"]],
            }
            installed = payload(await s.call_tool(
                "install_view", {"book": slug, "view_package": view}))
            print("INSTALL:", installed)

            bad = payload(await s.call_tool("install_view", {
                "book": slug,
                "view_package": {
                    "id": "bad-view", "title": "Bad",
                    "surface": "inline",
                    "augmentations": [{"passageId": "nope-999"}]}}))
            print("BAD INSTALL REJECTED:", bad)

            views = payload(await s.call_tool(
                "list_views", {"book": slug}))["views"]
            print("VIEWS:", [(v["id"], v.get("source")) for v in views])

            prog = payload(await s.call_tool(
                "get_progress", {"book": slug}))
            print("PROGRESS:", prog)

            assert installed["ok"] and not bad["ok"]
            assert any(v["id"] == "zh-py-en-layout" for v in views)
            print("ALL CHECKS PASSED")


if __name__ == "__main__":
    asyncio.run(main())
