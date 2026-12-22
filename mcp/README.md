# Threadbound Books MCP server

Stdio MCP server (official Python SDK, FastMCP) exposing the agent
access model from `../SPEC.md`: tools are the interface. An agent can
list books, fetch a book packet, read passages by stable ID, import a
real EPUB, and install agent-built views/plugins (layout, pinyin,
translation augmentations anchored to passage IDs) into a book's local
view set. The host validates every install.

## Tools

| Tool | Purpose |
|---|---|
| `list_books()` | Library: slug, title, author, passage count, views |
| `get_book_packet(book)` | Metadata, chapters, passage ID index, installed views, view contract |
| `get_passages(book, start, count)` | Passage text by index range |
| `import_epub(path, slug="")` | Parse EPUB (container → OPF spine/nav → XHTML passages with stable IDs) into `imported/<slug>/` |
| `install_view(book, view_package)` | Validate + install a view/plugin package into `<book>/views/` |
| `list_views(book)` | Book-provided + agent-built views |
| `get_progress(book)` | `{spineIndex, passageId, percent}` |

Library root: `$THREADBOUND_LIBRARY`, default the parent of this
directory (book folders with `meta.json` + `passages.json`, plus
`imported/`).

## Run / test

```sh
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python test_client.py   # end-to-end over stdio
.venv/bin/python server.py        # serve (stdio)
```

## Connect from Muse / an MCP client

```json
{
  "mcpServers": {
    "threadbound-books": {
      "command": "/home/hatch/workspace/books/mcp/.venv/bin/python",
      "args": ["/home/hatch/workspace/books/mcp/server.py"],
      "env": { "THREADBOUND_LIBRARY": "/home/hatch/workspace/books" }
    }
  }
}
```

Then: `import_epub` a book you own → `get_book_packet` →
`get_passages` → author a view package (e.g. zh/pinyin/English layout
with per-passage augmentations) → `install_view`. The reader renders
installed views from `<book>/views/*.json`; wiring that render path in
web/native is the next step (validation + storage already here).
