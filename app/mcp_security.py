"""Small ASGI bearer gate for the loopback-only MCP endpoint."""

import hmac
import json


class BearerTokenASGI:
    def __init__(self, app, token):
        if not isinstance(token, str) or len(token) < 32:
            raise RuntimeError("MCP_INGRESS_TOKEN ha de tenir com a mínim 32 caràcters")
        self.app = app
        self.token = token

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)
        supplied = b""
        for key, value in scope.get("headers", []):
            if key.lower() == b"authorization":
                supplied = value
                break
        prefix = b"Bearer "
        valid = supplied.startswith(prefix)
        if valid:
            try:
                candidate = supplied[len(prefix):].decode("ascii")
            except UnicodeDecodeError:
                candidate = ""
            valid = hmac.compare_digest(candidate, self.token)
        if valid:
            return await self.app(scope, receive, send)
        body = json.dumps({"error": "MCP bearer credential required"}).encode("utf-8")
        await send({"type": "http.response.start", "status": 401,
                    "headers": [(b"content-type", b"application/json"),
                                (b"cache-control", b"no-store"),
                                (b"www-authenticate", b"Bearer")]})
        await send({"type": "http.response.body", "body": body})
