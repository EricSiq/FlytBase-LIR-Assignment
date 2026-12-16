import json
import subprocess
import socket
import sys
import unittest
import urllib.error
import urllib.request
from pathlib import Path


class ServiceTests(unittest.TestCase):
    def test_authentication_and_invalid_request_recovery(self):
        service = subprocess.Popen([sys.executable, '-B', str(Path(__file__).resolve().parents[1] / 'service.py')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            service.stdin.write('a' * 64 + '\n')
            service.stdin.flush()
            port = json.loads(service.stdout.readline())['port']
            url = f'http://127.0.0.1:{port}/v1/infer'
            def post(payload, token):
                request = urllib.request.Request(url, data=json.dumps(payload).encode(), method='POST', headers={'Authorization': token, 'Content-Type': 'application/json'})
                return urllib.request.urlopen(request, timeout=3)
            with self.assertRaises(urllib.error.HTTPError) as denied:
                post({'schemaVersion': 1, 'window': None}, 'Bearer wrong')
            self.assertEqual(denied.exception.code, 403)
            with self.assertRaises(urllib.error.HTTPError) as invalid:
                post({'schemaVersion': 1, 'window': {'bad': True}}, 'Bearer ' + 'a' * 64)
            self.assertEqual(invalid.exception.code, 400)
            with post({'schemaVersion': 1, 'window': None}, 'Bearer ' + 'a' * 64) as response:
                self.assertTrue(json.load(response)['abstained'])
            # A client that never completes headers must not block another request.
            with socket.create_connection(('127.0.0.1', port), timeout=2) as stalled:
                stalled.sendall(b'POST /v1/infer HTTP/1.1\r\nHost: localhost\r\n')
                with post({'schemaVersion': 1, 'window': None}, 'Bearer ' + 'a' * 64) as response:
                    self.assertTrue(json.load(response)['abstained'])
        finally:
            service.terminate()
            service.communicate(timeout=5)


if __name__ == '__main__':
    unittest.main()
