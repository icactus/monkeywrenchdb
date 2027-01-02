import json
import re
import socket
import subprocess
import unittest
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent

_CATALOG = None


def catalog():
    global _CATALOG
    if _CATALOG is None:
        manifest = php_json("library-manifest.php")
        asset = ROOT / manifest["url"]
        _CATALOG = json.loads(asset.read_text(encoding="utf-8"))
    return _CATALOG


PART_KEYS = {"metric_arr_id", "instrument_id", "instrument_name", "part_number",
             "instrument_key", "edition_label", "is_score"}
PIECE_KEYS = {"piece_id", "piece_name", "composer_first", "composer_last",
              "category_name", "solo_instrument_id", "recording_count", "parts"}


def php_include(script, get=None):
    get = get or {}
    code = "$_GET = json_decode('%s', true); include %s;" % (
        json.dumps(get), json.dumps(script))
    proc = subprocess.run(["php", "-r", code], cwd=ROOT,
                          capture_output=True, text=True, timeout=120)
    return proc


def php_json(script, get=None):
    proc = php_include(script, get)
    assert proc.returncode == 0, "php %s failed: %s" % (script, proc.stderr[-500:])
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError:
        raise AssertionError("php %s returned non-JSON: %r" % (script, proc.stdout[:300]))


def db_available():
    try:
        data = catalog()
        return isinstance(data, dict) and "pieces" in data
    except Exception:
        return False


class CatalogLiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not db_available():
            raise unittest.SkipTest("local database unavailable")
        cls.catalog = catalog()

    def test_top_level_shape(self):
        self.assertIn("pieces", self.catalog)
        self.assertIn("instruments", self.catalog)
        self.assertGreater(len(self.catalog["pieces"]), 200)
        self.assertGreater(len(self.catalog["instruments"]), 10)

    def test_piece_and_part_schema(self):
        for piece in self.catalog["pieces"]:
            self.assertTrue(PIECE_KEYS <= set(piece), piece.get("piece_id"))
            self.assertIsInstance(piece["recording_count"], int)
            self.assertGreaterEqual(piece["recording_count"], 0)
            self.assertGreater(len(piece["parts"]), 0)
            for part in piece["parts"]:
                self.assertTrue(PART_KEYS <= set(part), part)
                self.assertIsInstance(part["is_score"], bool)

    def test_instrument_list_is_stable_and_unique(self):
        names = self.catalog["instruments"]
        self.assertEqual(len(names), len(set(names)))
        self.assertTrue(all(name.strip() for name in names))
        manifest = php_json("library-manifest.php")
        again = json.loads((ROOT / manifest["url"]).read_text(encoding="utf-8"))["instruments"]
        self.assertEqual(names, again)

    def test_instruments_exclude_scores(self):
        for name in self.catalog["instruments"]:
            self.assertNotIn("score", name.lower())

    def test_never_embeds_sync_payloads(self):
        manifest = php_json("library-manifest.php")
        raw = (ROOT / manifest["url"]).read_text(encoding="utf-8")
        self.assertNotIn("metric_arr_data", raw)
        self.assertNotIn("times_arr_data", raw)
        self.assertLess(len(raw), 512 * 1024)

    def test_recording_count_matches_piece_snapshot(self):
        piece = next(p for p in self.catalog["pieces"] if p["recording_count"] > 0)
        manifest = php_json("library-manifest.php", {"pieceId": piece["piece_id"]})
        snap = json.loads((ROOT / manifest["url"]).read_text(encoding="utf-8"))
        self.assertEqual(len(snap["recordings"]), piece["recording_count"])
        for row in snap["recordings"]:
            self.assertIn("recording_id", row)
            self.assertNotIn("times_arr_data", row)
            self.assertNotIn("metric_arr_data", row)


class CatalogHttpHeadersTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.port = 8139
        try:
            cls.server = subprocess.Popen(
                ["php", "-S", "127.0.0.1:%d" % cls.port, "-t", str(ROOT)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError:
            raise unittest.SkipTest("php built-in server unavailable")
        for _ in range(50):
            try:
                socket.create_connection(("127.0.0.1", cls.port), timeout=0.2).close()
                break
            except OSError:
                import time
                time.sleep(0.1)
        else:
            cls.server.terminate()
            raise unittest.SkipTest("php built-in server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.server.terminate()
        cls.server.wait(timeout=10)

    def test_catalog_serves_json_with_revalidation(self):
        with urllib.request.urlopen(
                "http://127.0.0.1:%d/library-manifest.php" % self.port, timeout=60) as res:
            self.assertIn("application/json", res.headers.get("Content-Type", ""))
            cache = res.headers.get("Cache-Control", "")
            self.assertIn("no-cache", cache)
            self.assertIn("must-revalidate", cache)
            body = json.load(res)
        self.assertIn("url", body)


class HomepageWiringTests(unittest.TestCase):
    def src(self, name):
        return (ROOT / name).read_text()

    def test_initial_recording_target_requires_recording_or_preview_for_part_links(self):
        for extra in ({}, {"recordingId": 91}, {"preview": 1}):
            with self.subTest(extra=extra):
                page = php_include("index.php", {"metricArrId": 42, **extra})
                self.assertEqual(page.returncode, 0, page.stderr)
                self.assertNotIn("Undefined variable", page.stderr)
                self.assertEqual(bool(re.search(r'<body[^>]*initial-recording-target', page.stdout)), bool(extra))

    def test_homepage_php_provides_every_id_the_js_expects(self):
        php = self.src("phpfiles/homepage.php")
        for name in set(re.findall(r"\$\('([a-z-]+)'\)", self.src("js/homepage.js"))):
            self.assertIn('id="study-%s"' % name, php, "study-" + name)

    def test_player_dropdown_lives_in_player_dom(self):
        self.assertIn("recordings-dropdown",
                      self.src("index.php") + self.src("stripped-synpdf.js"))

    def test_index_wires_homepage_module(self):
        index = self.src("index.php")
        self.assertIn("homepage.php", index)
        self.assertIn("js/homepage.js", index)
        self.assertIn("assets/css/homepage.css", index)
        self.assertIn("MWLibrary.catalog()", self.src("js/homepage.js"))
        self.assertIn("js/library-data.js", index)

    def test_preview_editor_renders_desktop_only_mobile_notice(self):
        page = php_include("preview-editor.php")
        self.assertEqual(page.returncode, 0, page.stderr)
        self.assertNotIn("Undefined variable", page.stderr)
        self.assertIn("preview-editor-mode", page.stdout)
        self.assertIn('id="preview-editor-mobile-notice"', page.stdout)
        self.assertIn("synpdf-editor-extension.js", page.stdout)


if __name__ == "__main__":
    unittest.main()
