import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile
from catalog import build_catalog, save_catalog

class CatalogTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.out = Path(temp.name)
        self.archive = self.out / "docs.zip"
        with ZipFile(self.archive, "w") as z:
            z.writestr("docs/features/test.mdx",
                       "---\ntitle: 'Firecrawl API'\n---\nRead https://api.firecrawl.dev/v2/scrape\n")
            z.writestr("docs/fr/features/test.mdx", "ignored")
            z.writestr("docs/features/secret.env", "ignored")
            z.writestr("docs/.github/internal.md", "ignored")

    def test_stable_local_citations_and_preserved_records(self):
        catalog = build_catalog(self.archive, {"papers": [{"paperId": "a"}]})
        self.assertEqual(catalog["papers"][0]["paperId"], "a")
        [item] = catalog["developer"]
        self.assertEqual(item["title"], "Smartcrawl API")
        self.assertIn("http://localhost:3002/v2/scrape", item["text"])
        self.assertEqual(item["url"], "http://localhost:3002/v2/search/developer/documents/" + item["id"])
        self.assertEqual(build_catalog(self.archive,catalog),catalog)
        path = self.out / "index.json"
        save_catalog(path,catalog)
        with self.assertRaises(FileExistsError):
            save_catalog(path,{})
        self.assertEqual(json.loads(path.read_text()),catalog)

    def test_drift_duplicates_and_oversize_are_refused(self):
        with self.assertRaises(ValueError):
            build_catalog(self.archive, {"developer":[{"id":"a"},{"id":"a"}]})
        with self.assertRaises(ValueError):
            build_catalog(self.archive, {"unknown": []})
        with self.assertRaises(ValueError):
            save_catalog(self.out/"index.json",{"papers":["x"*17000000]})
        with ZipFile(self.archive, "a") as z:
            z.writestr("docs/features/../invalid.mdx","test")
        with self.assertRaises(ValueError):
            build_catalog(self.archive,{})

if __name__ == "__main__":
    unittest.main()
