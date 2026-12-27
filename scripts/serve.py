"""Serve the viewer at http://127.0.0.1:8020

Run from the project folder:  python scripts/serve.py

Unlike plain "python -m http.server", this tells the browser to check for newer
files every time, so it never mixes old and new versions of the code.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"
PORT = 8020


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    print(f"Open http://127.0.0.1:{PORT}  (Ctrl+C to stop)")
    try:
        ThreadingHTTPServer(("127.0.0.1", PORT), partial(Handler, directory=WEB)).serve_forever()
    except KeyboardInterrupt:
        pass
