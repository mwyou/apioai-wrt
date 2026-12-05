"""HTTPS fixtures for the two isolated WAN namespaces and the style downloads."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import ssl
import sys
from urllib.parse import parse_qs, urlsplit

directory = Path(sys.argv[1])
endpoint = sys.argv[2]


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/resolve":
            query = parse_qs(url.query)
            if query.get("name") != ["myip.ipip.net"] or query.get("type") != ["A"]:
                self.send_error(400)
                return
            result = {"Status": 0, "Answer": [{"type": 1, "data": endpoint}]}
        elif url.path == "/json":
            name = "移动" if directory.name == "phone" else "Test home ISP"
            result = {"ret": "ok", "data": {"ip": "192.0.2.1", "location": ["", "", "", "", name]}}
        else:
            return super().do_GET()
        body = json.dumps(result).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


with ThreadingHTTPServer(("", 443), partial(Handler, directory=str(directory))) as server:
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(directory.parent / "geoip.crt", directory.parent / "geoip.key")
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    server.serve_forever()
