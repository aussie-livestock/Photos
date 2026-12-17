#!/usr/bin/env python3
"""Packs a folder into an unsigned .msix (for Microsoft Store upload, which signs it).

Follows the layout of Microsoft's open-source MSIX SDK (github.com/microsoft/msix-packaging,
src/msix/pack): ZIP entries with data descriptors and a Zip64 end record, each file deflated in
64 KB blocks flushed separately so the block map can describe them, then AppxManifest.xml,
AppxBlockMap.xml and [Content_Types].xml last.

usage: makemsix.py <folder containing AppxManifest.xml> <out.msix>
"""
import base64, hashlib, os, struct, sys, time, zlib
from xml.sax.saxutils import escape

BLOCK = 65536
# Extensions MSIX stores without compression (already compressed), from the SDK's ContentType table.
STORE = {'appx', 'cab', 'docm', 'docx', 'dotm', 'dotx', 'gz', 'potm', 'potx', 'ppam', 'ppsm', 'ppsx', 'pptm', 'pptx', 'rar',
         'tar', 'xap', 'xlam', 'xlsb', 'xlsm', 'xlsx', 'xltm', 'xltx', 'zip', 'm4a', 'mp3', 'wma', 'gif', 'jpg', 'jpeg', 'png',
         'avi', 'mpeg', 'mpg', 'mov', 'wmv'}
TYPES = {'dll': 'application/x-msdownload', 'exe': 'application/x-msdownload', 'json': 'application/json', 'png': 'image/png',
         'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'gif': 'image/gif', 'ico': 'image/vnd.microsoft.icon', 'svg': 'image/svg+xml',
         'js': 'application/x-javascript', 'css': 'text/css', 'htm': 'text/html', 'html': 'text/html', 'txt': 'text/plain',
         'xml': 'text/xml', 'zip': 'application/x-zip-compressed', 'pdf': 'application/pdf', 'mp3': 'audio/mpeg',
         'wav': 'audio/wav', 'mov': 'video/quicktime', 'bmp': 'image/bmp', 'tif': 'image/tiff', 'tiff': 'image/tiff'}
# Characters MSIX percent-encodes in ZIP entry names (the SDK's PercentageEncoding table).
PCT = set(' !#$%&\'()+,;=@[]^`{}')
MANIFEST_TYPE = 'application/vnd.ms-appx.manifest+xml'
BLOCKMAP_TYPE = 'application/vnd.ms-appx.blockmap+xml'
FOOTPRINT = {'appxmanifest.xml', 'appxblockmap.xml', 'appxsignature.p7x', '[content_types].xml'}


def encode(name):
    out = []
    for ch in name:
        if ch in PCT or ord(ch) > 0x7f:
            out += ['%%%02X' % b for b in ch.encode('utf-8')]
        elif ch == '\\':
            out.append('/')
        else:
            out.append(ch)
    return ''.join(out)


def dos_time(t):
    lt = time.localtime(t)
    return ((lt.tm_hour << 11) | (lt.tm_min << 5) | (lt.tm_sec // 2),
            ((lt.tm_year - 1980) << 9) | (lt.tm_mon << 5) | lt.tm_mday)


class Writer:
    def __init__(self, path):
        self.f = open(path, 'wb')
        self.cd = []
        self.blockmap = []
        self.defaults, self.overrides = {}, []
        self.t, self.d = dos_time(time.time())

    def content_type(self, name, ctype):
        enc = encode(name)
        base = enc.rsplit('/', 1)[-1]
        if '.' in base:
            ext = base.rsplit('.', 1)[1]
            low = ext.lower()
            if low in self.defaults:
                if self.defaults[low][1] != ctype:
                    self.overrides.append(('/' + enc, ctype))
            else:
                self.defaults[low] = (ext, ctype)
        else:
            self.overrides.append(('/' + enc, ctype))

    def add(self, name, data, compress, ctype, in_blockmap):
        zname = encode(name) if ctype is not None else name
        if ctype is not None:
            self.content_type(name, ctype)
        nb = zname.encode('utf-8')
        off = self.f.tell()
        lfh = struct.pack('<IHHHHHIIIHH', 0x04034b50, 45, 0x0008, 8 if compress else 0, self.t, self.d, 0, 0, 0, len(nb), 0) + nb
        self.f.write(lfh)
        blocks, crc, csize = [], 0, 0
        z = zlib.compressobj(zlib.Z_DEFAULT_COMPRESSION, zlib.DEFLATED, -15) if compress else None
        for i in range(0, len(data), BLOCK):
            blk = data[i:i + BLOCK]
            crc = zlib.crc32(blk, crc)
            out = (z.compress(blk) + z.flush(zlib.Z_FULL_FLUSH)) if compress else blk
            self.f.write(out)
            csize += len(out)
            blocks.append((base64.b64encode(hashlib.sha256(blk).digest()).decode(), len(out)))
        if compress:  # stream terminator (2 bytes), not part of any block, as makeappx does
            tail = z.flush(zlib.Z_FINISH)
            self.f.write(tail)
            csize += len(tail)
        assert csize < 0xFFFFFFFF and len(data) < 0xFFFFFFFF and off < 0xFFFFFFFF, 'files over 4 GB are not supported'
        self.f.write(struct.pack('<IIQQ', 0x08074b50, crc, csize, len(data)))
        self.cd.append(struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 45, 45, 0x0008, 8 if compress else 0, self.t, self.d,
                                   crc, csize, len(data), len(nb), 0, 0, 0, 0, 0, off) + nb)
        if in_blockmap:
            self.blockmap.append((name.replace('/', '\\'), len(data), len(lfh), blocks, compress))

    def blockmap_xml(self):
        x = ['<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
             '<BlockMap xmlns="http://schemas.microsoft.com/appx/2010/blockmap" HashMethod="http://www.w3.org/2001/04/xmlenc#sha256">']
        for name, size, lfh, blocks, comp in self.blockmap:
            x.append('<File Name="%s" Size="%d" LfhSize="%d">' % (escape(name, {'"': '&quot;'}), size, lfh))
            for h, s in blocks:
                x.append('<Block Hash="%s" Size="%d"/>' % (h, s) if comp else '<Block Hash="%s"/>' % h)
            x.append('</File>')
        x.append('</BlockMap>')
        return '\r\n'.join(x).encode('utf-8')

    def types_xml(self):
        x = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
             '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">']
        for ext, ct in self.defaults.values():
            x.append('<Default ContentType="%s" Extension="%s"/>' % (ct, escape(ext)))
        for part, ct in self.overrides:
            x.append('<Override ContentType="%s" PartName="%s"/>' % (ct, escape(part, {'"': '&quot;'})))
        x.append('</Types>')
        return '\r\n'.join(x).encode('utf-8')

    def close(self):
        start = self.f.tell()
        for c in self.cd:
            self.f.write(c)
        size = self.f.tell() - start
        z64 = self.f.tell()
        n = len(self.cd)
        self.f.write(struct.pack('<IQHHIIQQQQ', 0x06064b50, 44, 45, 45, 0, 0, n, n, size, start))
        self.f.write(struct.pack('<IIQI', 0x07064b50, 0, z64, 1))
        self.f.write(struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, 0xFFFF, 0xFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 0))
        self.f.close()


def main(src, out):
    manifest = os.path.join(src, 'AppxManifest.xml')
    if not os.path.isfile(manifest):
        sys.exit('AppxManifest.xml not found in ' + src)
    files = []
    for root, dirs, names in os.walk(src):
        dirs.sort()
        for n in sorted(names):
            rel = os.path.relpath(os.path.join(root, n), src).replace(os.sep, '/')
            if rel.lower() in FOOTPRINT:
                continue
            files.append(rel)
    w = Writer(out)
    for rel in files:
        with open(os.path.join(src, rel), 'rb') as fh:
            data = fh.read()
        ext = rel.rsplit('/', 1)[-1].rsplit('.', 1)[1].lower() if '.' in rel.rsplit('/', 1)[-1] else ''
        w.add(rel, data, ext not in STORE, TYPES.get(ext, 'application/octet-stream'), True)
    with open(manifest, 'rb') as fh:
        w.add('AppxManifest.xml', fh.read(), True, MANIFEST_TYPE, True)
    w.add('AppxBlockMap.xml', w.blockmap_xml(), True, BLOCKMAP_TYPE, False)
    w.add('[Content_Types].xml', w.types_xml(), True, None, False)
    w.close()
    print('%s: %d files, %.1f MB' % (out, len(files) + 1, os.path.getsize(out) / 1048576))


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
