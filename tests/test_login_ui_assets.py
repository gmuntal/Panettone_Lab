import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class LoginUiAssetTests(unittest.TestCase):
    def test_login_inputs_use_ios_safe_font_size(self):
        css = (ROOT / "app/static/app.css").read_text()
        rule = re.search(r"\.login-card input\s*\{([^}]+)\}", css)
        self.assertIsNotNone(rule)
        self.assertRegex(rule.group(1), r"font-size:\s*16px(?:;|$)")
        self.assertNotIn("font:14px inherit", rule.group(1))

    def test_login_preserves_manual_zoom(self):
        html = (ROOT / "app/templates/login.html").read_text()
        self.assertIn('content="width=device-width, initial-scale=1"', html)
        self.assertNotIn("user-scalable=no", html)
        self.assertNotIn("maximum-scale=1", html)
