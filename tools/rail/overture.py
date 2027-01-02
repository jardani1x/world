"""rows of Overture Maps in a box, read straight from S3: ov.py THEME/TYPE W,S,E,N OUT.parquet [col,col…]"""

import concurrent.futures as cf
import io
import re
import ssl
import sys
import time
import urllib.request

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

B = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
REL = 'release/2026-12-16.0/'
ctx = ssl.create_default_context()  # SSL_CERT_FILE names another set of certificates, where one is needed


def get(url, a=None, b=None):
    for k in range(4):
        try:
            r = urllib.request.Request(url, headers={'Range': f'bytes={a}-{b}'} if a is not None else {})
            return urllib.request.urlopen(r, timeout=60, context=ctx).read()
        except Exception:
            if k == 3:
                raise
            time.sleep(1 + k)


class F(io.RawIOBase):
    def __init__(s, url, size):
        s.u, s.n, s.p, s.c = url, size, 0, []

    def readable(s):
        return True

    def seekable(s):
        return True

    def seek(s, o, w=0):
        s.p = o if w == 0 else s.p + o if w == 1 else s.n + o
        return s.p

    def tell(s):
        return s.p

    def read(s, n=-1):
        n = s.n - s.p if n < 0 else min(n, s.n - s.p)
        if n <= 0:
            return b''
        for a, d in s.c:
            if a <= s.p and s.p + n <= a + len(d):
                r = d[s.p - a : s.p - a + n]
                s.p += n
                return r
        m = max(n, 1 << 16 if s.p < s.n - (1 << 21) else 1 << 21)
        a = s.p if s.p + m <= s.n else max(0, s.n - m)
        d = get(s.u, a, min(s.n, a + m) - 1)
        s.c = (s.c + [(a, d)])[-6:]
        r = d[s.p - a : s.p - a + n]
        s.p += n
        return r


def main():
    tt, box, out = sys.argv[1:4]
    cols = sys.argv[4].split(',') if len(sys.argv) > 4 else None
    W, S_, E, N = map(float, box.split(','))
    th, ty = tt.split('/')
    x = get(f'{B}?list-type=2&prefix={REL}theme={th}/type={ty}/').decode()
    files = [(k, int(s)) for k, s in re.findall(r'<Key>([^<]*)</Key>.*?<Size>(\d+)', x)]

    def one(f):
        k, n = f
        h = F(B + k, n)
        p = pq.ParquetFile(h)
        md = p.metadata
        res = []
        names = [md.schema.column(i).path for i in range(md.num_columns)]
        ix = {c: names.index('bbox.' + c) for c in ('xmin', 'xmax', 'ymin', 'ymax')}
        for g in range(md.num_row_groups):
            rg = md.row_group(g)
            st = {c: rg.column(i).statistics for c, i in ix.items()}
            if any(v is None for v in st.values()):
                continue
            if st['xmin'].min > E or st['xmax'].max < W or st['ymin'].min > N or st['ymax'].max < S_:
                continue
            t = p.read_row_group(g, columns=cols)
            b = t['bbox'].combine_chunks()
            m = pc.and_(
                pc.and_(pc.less_equal(b.field('xmin'), E), pc.greater_equal(b.field('xmax'), W)),
                pc.and_(pc.less_equal(b.field('ymin'), N), pc.greater_equal(b.field('ymax'), S_)),
            )
            t = t.filter(m)
            if t.num_rows:
                res.append(t)
        return res

    t0 = time.time()
    ts = []
    with cf.ThreadPoolExecutor(24) as ex:
        for r in ex.map(one, files):
            ts += r
    t = pa.concat_tables(ts, promote_options='default')
    pq.write_table(t, out)
    print(tt, t.num_rows, 'rows', round(time.time() - t0), 's')


main()
