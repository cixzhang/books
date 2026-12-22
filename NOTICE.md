# Attribution & provenance

Threadbound Books is a reader + format experiment. Book packages in this
repository mix public-domain texts, original/agent-generated layers, and
AI-generated artwork. Provenance per package:

## sanguo/ — 三國志演義 (Romance of the Three Kingdoms)
- Base text: Luo Guanzhong, traditional Chinese, from Project Gutenberg
  eBook #23950 (https://www.gutenberg.org/ebooks/23950), public domain in
  the USA, distributed under the Project Gutenberg License. The original
  EPUB is kept at `sanguo/book.epub`; Project Gutenberg header/license
  material in that file must be retained if redistributed.
- Pinyin layer (`sanguo/views/pinyin-layer.json`): machine-generated for
  this project; may contain errors (polyphonic characters).
- English layer (`sanguo/views/english-layer.json`): original translation
  created for this project (agent-assisted), Chapter 1 only, partly
  abridged relative to the base text. Not derived from any published
  translation.
- Cover (`sanguo/cover.jpg`): extracted from the Project Gutenberg EPUB.

## three-kingdoms/ — 三国演义 bilingual demo
- Chinese text: Luo Guanzhong (public domain), lightly trimmed/compressed
  for the demo; Chapter 1 only.
- Pinyin and English: original, created for this project (agent-assisted).
  Not derived from any published translation (e.g. not Moss Roberts or
  Brewitt-Taylor).
- Cover (`three-kingdoms/cover.jpg`): AI-generated artwork for this project.

## alice/ — Alice's Adventures in Wonderland
- Text: Lewis Carroll (1865), public domain; Chapter 1 excerpt.
- Cover (`alice/cover.jpg`): AI-generated artwork for this project.
  No John Tenniel illustrations are included.

## App icon / web icons
- AI-generated artwork, refined programmatically (stab-binding stitch
  geometry), for this project.

## Code
- Original code in this repository (reader, native app, MCP server,
  scripts, spec) — see LICENSE.
- Third-party dependencies keep their own licenses (see package.json /
  package-lock.json; Astryx, Expo, React Native, MCP Python SDK, etc.).
