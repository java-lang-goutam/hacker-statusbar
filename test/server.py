#!/usr/bin/env python3
"""Local pages for testing the Hacker Statusbar extension. Usage: server.py PORT"""
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PORT = int(sys.argv[1])
# localhost and 127.0.0.1 are different sites, so this iframe runs out of process.
OTHER = f"http://127.0.0.1:{PORT}"

INDEX = f"""<!doctype html><html><head><title>index</title>
<style>
body {{ font: 16px sans-serif; margin: 30px; }}
a {{ display: inline-block; padding: 6px 0; }}
iframe {{ border: 2px solid #888; }}
</style></head><body>
<h1>Hacker Statusbar test</h1>
<p><a id="slow" href="/slow?ms=2500">slow page</a></p>
<p><a id="long" href="/a/really/long/path/that/keeps/going/and/going/on/and/on/forever/and/ever/until/it/has/to/be/cut/off?query=hello%20world&amp;name=%E6%97%A5%E6%9C%AC&amp;x=1234567890abcdefghijklmnopqrstuvwxyz">long URL</a></p>
<p><svg width="160" height="30"><a id="svglink" href="/svg-target"><rect width="160" height="30" fill="#ccc"/></a></svg></p>
<p><a id="nohref">anchor without href</a></p>
<iframe id="same" src="/frame" width="300" height="80"></iframe>
<iframe id="cross" src="{OTHER}/frame" width="300" height="80"></iframe>
<div style="height: 2000px"></div>
</body></html>"""

FRAME = """<!doctype html><html><head><style>
body { margin: 0; font: 14px sans-serif; }
a { position: absolute; left: 10px; top: 10px; width: 200px; height: 30px; display: block; background: #eef; }
</style></head><body><a href="/inside-frame?from=iframe">link in iframe</a></body></html>"""

SLOW = """<!doctype html><html><head><title>slow</title></head><body>
<h1>Slow page</h1><p>The image below takes {img} ms, so the page keeps loading.</p>
<img src="/img?ms={img}" width="20" height="20"></body></html>"""

CSP = """<!doctype html><html><head><title>csp</title></head><body>
<p><a id="csplink" href="/csp-target">link on a strict-CSP page</a></p></body></html>"""

GIF = bytes.fromhex(
    "47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b"
)


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body=b"", ctype="text/html; charset=utf-8", headers=None):
        self.send_response(status)
        if status != 204:
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if status != 204:
            self.wfile.write(body)

    def do_GET(self):
        url = urlparse(self.path)
        query = parse_qs(url.query)
        delay = int(query.get("ms", ["0"])[0])
        if url.path in ("/slow", "/img", "/download", "/nocontent"):
            time.sleep(delay / 1000)

        if url.path == "/":
            self.reply(200, INDEX.encode())
        elif url.path == "/frame":
            self.reply(200, FRAME.encode())
        elif url.path == "/slow":
            self.reply(200, SLOW.format(img=query.get("img", ["2000"])[0]).encode())
        elif url.path == "/img":
            self.reply(200, GIF, "image/gif")
        elif url.path == "/download":
            self.reply(200, b"x" * 100, "application/octet-stream",
                       {"Content-Disposition": "attachment; filename=test.bin"})
        elif url.path == "/nocontent":
            self.reply(204)
        elif url.path == "/csp":
            self.reply(200, CSP.encode(), headers={
                "Content-Security-Policy":
                    "default-src 'self'; style-src 'self'; require-trusted-types-for 'script'"})
        else:
            self.reply(200, f"<!doctype html><title>{url.path}</title><p>{url.path}".encode())

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
