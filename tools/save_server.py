"""Lokale ontwikkelserver: serveert de projectmap (zoals `python -m http.server`) en laat
de converter-pagina bestanden bewaren in assets/models/ via POST /save?name=Bestand.glb.

Alleen bedoeld voor lokaal gebruik (luistert enkel op 127.0.0.1).
Starten vanuit de projectmap:  python tools/save_server.py 8124
"""
import os
import re
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "models")
SAFE_NAME = re.compile(r"^[A-Za-z0-9_\-]+\.glb$")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_POST(self):
        url = urlparse(self.path)
        name = parse_qs(url.query).get("name", [""])[0]
        if url.path != "/save" or not SAFE_NAME.match(name):
            self.send_error(400, "gebruik /save?name=Naam.glb")
            return
        length = int(self.headers.get("Content-Length", 0))
        data = self.rfile.read(length)
        os.makedirs(OUT_DIR, exist_ok=True)
        with open(os.path.join(OUT_DIR, name), "wb") as f:
            f.write(data)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(f"bewaard: {name} ({len(data)} bytes)".encode())


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8124
    print(f"Serveert {ROOT} op http://127.0.0.1:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
