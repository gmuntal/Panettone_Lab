import asyncio
import unittest

from app.mcp_security import BearerTokenASGI
from app.config import Settings, validate_api_tokens
from app import config


class BearerTokenASGITests(unittest.TestCase):
    def test_api_scopes_reject_reused_tokens(self):
        old = config.settings
        try:
            config.settings = Settings(readonly_api_token="same-token-with-at-least-32-characters-000",
                                       fermentation_write_api_token="same-token-with-at-least-32-characters-000",
                                       thermal_simulation_api_token="different-token-with-at-least-32-chars-00")
            with self.assertRaises(RuntimeError):
                validate_api_tokens()
        finally:
            config.settings = old

    def test_requires_a_long_token(self):
        with self.assertRaises(RuntimeError):
            BearerTokenASGI(lambda *_: None, "short")

    def test_rejects_missing_or_wrong_bearer_without_calling_app(self):
        called = []

        async def app(scope, receive, send):
            called.append(True)

        gate = BearerTokenASGI(app, "ingress-token-with-enough-entropy-000000")
        for supplied in (None, b"Basic no", b"Bearer wrong"):
            messages = []

            async def send(message):
                messages.append(message)

            headers = [] if supplied is None else [(b"authorization", supplied)]
            asyncio.run(gate({"type": "http", "headers": headers}, None, send))
            self.assertEqual(messages[0]["status"], 401)
        self.assertEqual(called, [])

    def test_accepts_exact_bearer(self):
        called = []

        async def app(scope, receive, send):
            called.append(True)

        token = "ingress-token-with-enough-entropy-000000"
        gate = BearerTokenASGI(app, token)
        asyncio.run(gate({"type": "http", "headers": [(b"authorization", f"Bearer {token}".encode())]}, None, None))
        self.assertEqual(called, [True])
