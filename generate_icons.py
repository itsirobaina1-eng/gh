import struct, zlib, os

def make_png(size):
    def chunk(name, data):
        c = zlib.crc32(name + data) & 0xffffffff
        return struct.pack('>I', len(data)) + name + data + struct.pack('>I', c)
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)
    raw = b''
    for y in range(size):
        row = b'\x00'
        for x in range(size):
            t = min(1, ((x-size/2)**2+(y-size/2)**2)**0.5 / (size*0.5))
            r = int(59*(1-t)+99*t); g = int(130*(1-t)+102*t); b = int(246*(1-t)+241*t)
            cr, sr = size*0.42, size*0.22
            if abs(((x-cr)**2+(y-cr)**2)**0.5 - sr) < size*0.07: r,g,b = 255,255,255
            hx,hy,hx2,hy2 = size*0.59,size*0.59,size*0.76,size*0.76
            t2 = max(0,min(1,((x-hx)*(hx2-hx)+(y-hy)*(hy2-hy))/((hx2-hx)**2+(hy2-hy)**2+1e-9)))
            px,py = hx+t2*(hx2-hx), hy+t2*(hy2-hy)
            if ((x-px)**2+(y-py)**2)**0.5 < size*0.06: r,g,b = 255,255,255
            row += bytes([r,g,b])
        raw += row
    idat = chunk(b'IDAT', zlib.compress(raw))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + idat + chunk(b'IEND', b'')

os.makedirs('extension/icons', exist_ok=True)
for s in [16, 32, 48, 128]:
    open(f'extension/icons/icon{s}.png','wb').write(make_png(s))
    print(f'icon{s}.png')
