"""Loopback-only toy inference service. Token arrives over stdin, never argv."""
import hmac
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from evidence_advisory import infer

token = sys.stdin.readline().strip()
if len(token) != 64 or any(c not in '0123456789abcdef' for c in token):
    raise SystemExit(1)

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_POST(self):
        self.connection.settimeout(4)
        supplied = self.headers.get('Authorization', '').encode('utf-8')
        if self.path != '/v1/infer' or not hmac.compare_digest(supplied, ('Bearer ' + token).encode('ascii')):
            self.send_response(403)
            self.end_headers()
            return
        try:
            length = int(self.headers.get('Content-Length', '-1'))
            if length < 1 or length > 65536:
                raise ValueError('invalid-length')
            value = json.loads(self.rfile.read(length))
            body = json.dumps(infer(value), allow_nan=False).encode('utf-8')
            self.send_response(200)
        except (ValueError, TypeError, KeyError, OSError):
            body = b'{"error":"invalid-request"}'
            self.send_response(400)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

class BoundedServer(ThreadingHTTPServer):
    daemon_threads = True
    slots = threading.BoundedSemaphore(4)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(4)  # Includes slow headers, before the handler runs.
        return connection, address

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


server = BoundedServer(('127.0.0.1', 0), Handler)
print(json.dumps({'port': server.server_port}), flush=True)
try:
    server.serve_forever()
finally:
    server.server_close()
