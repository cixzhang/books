#!/usr/bin/env python3
"""Build dist/: copy static site, zip each book's epub-src/ into book.epub."""
import os, shutil, zipfile, glob
root=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
dist=os.path.join(root,'dist')
if os.path.exists(dist): shutil.rmtree(dist)
os.makedirs(dist)
skip={'dist','scripts','.git'}
for name in os.listdir(root):
    if name in skip: continue
    src=os.path.join(root,name)
    if os.path.isdir(src):
        shutil.copytree(src,os.path.join(dist,name),ignore=shutil.ignore_patterns('epub-src','book.epub'))
    else:
        shutil.copy2(src,os.path.join(dist,name))
for src in glob.glob(os.path.join(root,'*','epub-src')):
    book=os.path.basename(os.path.dirname(src))
    out=os.path.join(dist,book,'book.epub')
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        mt=os.path.join(src,'mimetype')
        if os.path.exists(mt): z.write(mt,'mimetype',compress_type=zipfile.ZIP_STORED)
        for dirpath,_,files in os.walk(src):
            for f in files:
                p=os.path.join(dirpath,f); arc=os.path.relpath(p,src)
                if arc!='mimetype': z.write(p,arc)
    print('built',out)
