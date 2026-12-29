"""Local test server: serves the site and fakes the two GitHub API calls the app uses,
and the sheet in Drive (http://127.0.0.1:8080/api/drive – the last update is kept in drive.json).

    python tools/dev_server.py            then open http://127.0.0.1:8080/?dev
    Admin token for local testing: dev

Data is written to tools/.devdb/ (git-ignored).
"""
import base64
import hashlib
import json
import os
import re
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = Path(__file__).resolve().parent / ".devdb"
REPO = "/api/repos/dev/poker"
TOKEN = "dev"


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authed(self):
        return self.headers.get("Authorization", "") in (f"Bearer {TOKEN}", f"token {TOKEN}")

    def _file(self):
        rel = self.path.split("?")[0][len(REPO + "/contents/"):]
        return DB / re.sub(r"[^\w.-]", "_", rel.replace("/", "__"))  # never leave the DB folder

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == REPO:
            return self._json(200, {"full_name": "dev/poker", "permissions": {"push": self._authed()}})
        if path.startswith(REPO + "/contents/"):
            f = self._file()
            if not f.exists():
                return self._json(404, {"message": "Not Found"})
            raw = f.read_bytes()
            return self._json(200, {"content": base64.encodebytes(raw).decode(), "encoding": "base64",
                                    "sha": hashlib.sha1(raw).hexdigest()})
        if path.startswith("/api/"):
            return self._json(404, {"message": "Not Found"})
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/drive":
            return self._json(404, {"message": "Not Found"})
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        DB.mkdir(exist_ok=True)
        f = DB / "drive.json"
        if f.exists() and json.loads(f.read_text("utf-8"))["key"] != body["key"]:
            return self._json(200, {"ok": False, "error": "bad key"})
        f.write_text(json.dumps(body, ensure_ascii=False), "utf-8")
        return self._json(200, {"ok": True, "name": "Poker (test)", "url": "https://docs.google.com/spreadsheets/d/test/edit"})

    def do_PUT(self):
        if not self.path.split("?")[0].startswith(REPO + "/contents/"):
            return self._json(404, {"message": "Not Found"})
        if not self._authed():
            return self._json(401, {"message": "Bad credentials"})
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        f = self._file()
        current = hashlib.sha1(f.read_bytes()).hexdigest() if f.exists() else None
        if current != body.get("sha"):
            return self._json(409, {"message": "sha mismatch"})
        raw = base64.b64decode(body["content"])
        DB.mkdir(exist_ok=True)
        f.write_bytes(raw)
        return self._json(200, {"content": {"sha": hashlib.sha1(raw).hexdigest()}})


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    print(f"http://127.0.0.1:{port}/?dev   (admin token: {TOKEN})", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
