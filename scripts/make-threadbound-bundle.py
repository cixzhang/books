#!/usr/bin/env python3
"""Pack a book + augmentation into ONE .threadbound bundle.

Usage:
  make-threadbound-bundle.py book.epub augmentation.threadbound \
      out.threadbound
  make-threadbound-bundle.py book.pdf - out.threadbound   (no aug)

Bundle layout (native/src/bundle.ts is the reader):
  manifest.json             {format, version, book, augmentation?}
  book.epub | book.pdf
  augmentation.threadbound  (optional, threadbound-augmentation JSON)

Opening the one file in Threadbound installs the book with its
augmentation views merged — same content-addressed slug as
importing the inner EPUB/PDF alone, so progress survives.
"""
import json, sys, zipfile

def main(argv):
    if len(argv) != 4:
        print(__doc__)
        return 2
    book_path, aug_path, out_path = argv[1:4]
    lower = book_path.lower()
    if lower.endswith('.epub'):
        book_entry = 'book.epub'
    elif lower.endswith('.pdf'):
        book_entry = 'book.pdf'
    else:
        print(f'book must be .epub or .pdf: {book_path}',
              file=sys.stderr)
        return 2
    manifest = {'format': 'threadbound-bundle', 'version': 1,
                'book': book_entry}
    if aug_path != '-':
        with open(aug_path, encoding='utf-8') as f:
            aug = json.load(f)
        if aug.get('format') != 'threadbound-augmentation':
            print('augmentation must be a '
                  'threadbound-augmentation package',
                  file=sys.stderr)
            return 2
        manifest['augmentation'] = 'augmentation.threadbound'
    with zipfile.ZipFile(out_path, 'w',
                         zipfile.ZIP_DEFLATED) as z:
        z.writestr('manifest.json',
                   json.dumps(manifest, indent=1))
        z.write(book_path, book_entry)
        if aug_path != '-':
            z.write(aug_path, 'augmentation.threadbound')
    print(out_path)
    return 0

if __name__ == '__main__':
    sys.exit(main(sys.argv))
