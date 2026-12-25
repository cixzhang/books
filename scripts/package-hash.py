#!/usr/bin/env python3
"""Content hash for a book package (build 17).

meta.json "contentHash" = sha256 over the canonical meta (the
contentHash field itself excluded — a hash cannot cover its own
value), passages.json, views/index.json, and each listed view
file (path + NUL + bytes + NUL, in that order). Meta is included
so a meta-only change (title, settings, chapters) at an
unchanged version still repairs on device. Canonical meta =
JSON with recursively sorted keys and no whitespace, formatted
exactly as the native recompute (native/src/package-hash.ts):
JS string escaping and ECMAScript number formatting.

The native update probe repairs an installed copy whose hash
differs even when meta.version was not bumped (the build-16
ruby failure: segments were added to sanguo at version 4, so
devices holding the old v4 package never re-downloaded), and
fetchPackage recomputes this hash over the downloaded bytes
and refuses a mismatch. Any meta/passages/views edit must
refresh the hash AND bump meta.version:

    python3 scripts/package-hash.py sanguo three-kingdoms
    python3 scripts/package-hash.py --write sanguo

validate.py recomputes and fails on a stale hash.
"""
import hashlib, json, os, re, sys
from decimal import Decimal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _js_number(x):
    """ECMAScript Number::toString for a parsed JSON number,
    matching JSON.stringify in package-hash.ts canonicalJson."""
    if isinstance(x, int):
        # JSON.parse yields a double; integers past 2^53 lose
        # precision there, so format the double, not the int.
        x = float(x)
    if x == 0:
        return "0"
    neg = x < 0
    # Shortest round-trip digits from repr, as Decimal exponent form.
    d = Decimal(repr(abs(x))).normalize()
    digits = "".join(str(t) for t in d.as_tuple().digits)
    # value = digits * 10^exp; n = position of the decimal point
    # relative to the digit string (ECMAScript spec variable).
    exp = d.as_tuple().exponent
    k = len(digits)
    n = k + exp
    if k <= n <= 21:
        out = digits + "0" * (n - k)
    elif 0 < n <= 21:
        out = digits[:n] + "." + digits[n:]
    elif -6 < n <= 0:
        out = "0." + "0" * (-n) + digits
    else:
        mant = digits[0] + ("." + digits[1:] if k > 1 else "")
        e = n - 1
        out = mant + "e" + ("+" if e >= 0 else "-") + str(abs(e))
    return ("-" if neg else "") + out


def _js_string(s):
    """JSON.stringify(s), exactly. Python's json.dumps is NOT
    equivalent for surrogates: it emits a lone surrogate raw
    (CESU-8 once encoded), where well-formed JSON.stringify
    escapes it as \\udXXX — that byte difference made the
    publisher hash disagree with the on-device recompute for
    any meta carrying a lone surrogate (re-validation NO-GO).
    Adjacent high+low surrogate code points combine into the
    astral character, as they do in a JS string."""
    out = ['"']
    i = 0
    while i < len(s):
        cp = ord(s[i])
        if 0xD800 <= cp <= 0xDBFF and i + 1 < len(s) and \
                0xDC00 <= ord(s[i + 1]) <= 0xDFFF:
            out.append(chr(0x10000 + ((cp - 0xD800) << 10) +
                           (ord(s[i + 1]) - 0xDC00)))
            i += 2
            continue
        i += 1
        if cp == 0x22:
            out.append('\\"')
        elif cp == 0x5C:
            out.append("\\\\")
        elif cp == 0x08:
            out.append("\\b")
        elif cp == 0x0C:
            out.append("\\f")
        elif cp == 0x0A:
            out.append("\\n")
        elif cp == 0x0D:
            out.append("\\r")
        elif cp == 0x09:
            out.append("\\t")
        elif cp < 0x20 or 0xD800 <= cp <= 0xDFFF:
            out.append(f"\\u{cp:04x}")
        else:
            out.append(chr(cp))
    out.append('"')
    return "".join(out)


def _canonical(value):
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        return _js_number(value)
    if isinstance(value, str):
        return _js_string(value)
    if isinstance(value, list):
        return "[" + ",".join(_canonical(v) for v in value) + "]"
    if isinstance(value, dict):
        # Sort by UTF-16 code units, as JS Object.keys().sort().
        keys = sorted(value,
                      key=lambda s: s.encode("utf-16-be",
                                             "surrogatepass"))
        return "{" + ",".join(
            _js_string(k) + ":" +
            _canonical(value[k]) for k in keys) + "}"
    raise TypeError(f"not JSON: {value!r}")


def canonical_meta_bytes(meta):
    meta = {k: v for k, v in meta.items() if k != "contentHash"}
    # _js_string escapes lone surrogates (\\udXXX) exactly as
    # JSON.stringify does, so no raw surrogate reaches the
    # encoder; surrogatepass is belt-and-braces only.
    return _canonical(meta).encode("utf-8", "surrogatepass")


def package_hash(slug):
    base = os.path.join(ROOT, slug)
    with open(os.path.join(base, "meta.json")) as f:
        meta = json.load(f)
    with open(os.path.join(base, "views/index.json")) as f:
        views = json.load(f)["views"]
    d = hashlib.sha256()
    d.update(b"meta.json"); d.update(b"\0")
    d.update(canonical_meta_bytes(meta)); d.update(b"\0")
    for rel in ["passages.json", "views/index.json"] + \
            [f"views/{v}" for v in views]:
        d.update(rel.encode()); d.update(b"\0")
        with open(os.path.join(base, rel), "rb") as f:
            d.update(f.read())
        d.update(b"\0")
    return d.hexdigest()


if __name__ == "__main__":
    args = sys.argv[1:]
    write = "--write" in args
    for slug in [a for a in args if a != "--write"]:
        h = package_hash(slug)
        print(slug, h)
        if write:
            path = os.path.join(ROOT, slug, "meta.json")
            s = open(path).read()
            if '"contentHash"' in s:
                s = re.sub(r'"contentHash": "[0-9a-f]+"',
                           f'"contentHash": "{h}"', s, count=1)
            else:
                s = re.sub(r'("version": \d+)',
                           rf'\1,\n "contentHash": "{h}"', s, count=1)
            open(path, "w").write(s)
