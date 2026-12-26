import json
from pathlib import Path
import stat
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

import sources
from companions import localize


class SourceTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.local = self.root / "_local/platform"
        self.folder = self.local / "fixture"
        self.archive = self.root / "first.zip"
        self.lock = self.root / "lock.json"
        patcher = patch.multiple(sources, ROOT=self.root, LOCAL=self.local, LOCK=self.lock)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_duplicate_is_verified_and_drift_fails(self):
        with ZipFile(self.archive, "w") as z:
            z.writestr("project/src/main.py", "pass")
        duplicate = self.root / "copy.zip"
        duplicate.write_bytes(self.archive.read_bytes())
        self.lock.write_text(json.dumps({"fixture": {
            "sha256": sources.digest(self.archive), "copies": 2}}))
        self.assertEqual(list(sources.resolve(self.root)), ["fixture"])
        self.assertEqual(sources.sync(self.archive, self.folder, True), 1)
        self.assertEqual(sources.sync(self.archive, self.folder, False), 1)
        file = self.folder / "src/main.py"
        file.write_text("changed")
        with self.assertRaises(SystemExit):
            sources.sync(self.archive, self.folder, True)
        self.assertEqual(file.read_text(), "changed")
        duplicate.write_bytes(b"altered")
        with self.assertRaises(SystemExit):
            sources.resolve(self.root)

    def test_unsafe_paths_and_case_collisions(self):
        for name in ("root/../out", "/absolute", "root/C:/x", "root/.git/config",
                     "root/a\\b", "root/PRN.txt", "root/name.", "root/a:stream"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                sources.destination(self.folder, name)
        with ZipFile(self.archive, "w") as z:
            z.writestr("project/README", "one")
            z.writestr("project/Readme", "two")
        with self.assertRaises(ValueError):
            sources.sync(self.archive, self.folder, True)

    def test_links_stay_inert(self):
        entry = ZipInfo("root/link")
        entry.create_system = 3
        entry.external_attr = (stat.S_IFLNK | 0o777) << 16
        with ZipFile(self.archive, "w") as z:
            z.writestr(entry, "../../outside")
        sources.sync(self.archive, self.folder, True)
        self.assertFalse((self.folder / "link").exists())
        self.assertEqual((self.folder / "link.symlink.txt").read_text(), "../../outside")

    def test_companion_urls_use_the_correct_service_without_secret_paths(self):
        for key in ("{FIRECRAWL_API_KEY}", "${accessToken}"):
            target = localize("https://mcp.firecrawl.dev/" + key + "/v2/mcp")
            self.assertEqual(target, "http://127.0.0.1:3102/v2/mcp")
        credits = localize("https://api.firecrawl.dev/v1/team/credit-usage")
        self.assertEqual(credits, "http://localhost:3002/v2/team/credit-usage")

    def test_missing_and_retired_routes_are_distinct(self):
        docs = self.local / "docs/api-reference"
        docs.mkdir(parents=True)
        router = self.root / "apps/api/src/routes"
        router.mkdir(parents=True)
        (docs / "v2-openapi.json").write_text(json.dumps({"paths": {
            "/crawl/{id}": {"get": {}}, "/extract": {"post": {}}, "/monitor": {"get": {}},
        }}))
        (router / "v2.ts").write_text(
            'v2Router.get("/crawl/:jobId", wrap(getCrawl));\nv2Router.post("/extract", retiredExtract);'
        )
        self.assertEqual(sources.report(), ["GET /monitor"])
        report = json.loads((self.local / "routes.json").read_text())
        self.assertEqual(report["declared"], ["GET /crawl/{}"])
        self.assertEqual(report["retired"], ["POST /extract"])


if __name__ == "__main__":
    unittest.main()
