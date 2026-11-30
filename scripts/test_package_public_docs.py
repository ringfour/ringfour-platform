"""Failure cases for the public documentation release gate."""

import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).with_name("package-public-docs.py")
SPEC = importlib.util.spec_from_file_location("package_public_docs", SCRIPT)
docs = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(docs)


class PublicDocsValidationTests(unittest.TestCase):
    def test_broken_local_link_blocks_bundle(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary) / "cli"
            shutil.copytree(docs.SOURCE, source)
            index = source / "index.md"
            index.write_text(index.read_text().replace("./installation.md", "./missing.md"))
            with patch.object(docs, "SOURCE", source):
                with self.assertRaisesRegex(ValueError, "Broken local link"):
                    docs.source_files({})

    def test_unlisted_file_blocks_bundle(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary) / "cli"
            shutil.copytree(docs.SOURCE, source)
            (source / "internal-notes.txt").write_text("not public")
            with patch.object(docs, "SOURCE", source):
                with self.assertRaisesRegex(ValueError, "Unlisted public docs files"):
                    docs.source_files({})

    def test_missing_image_blocks_bundle(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary) / "cli"
            shutil.copytree(docs.SOURCE, source)
            (source / "assets" / "app-release-flow.svg").unlink()
            with patch.object(docs, "SOURCE", source):
                with self.assertRaisesRegex(ValueError, "Broken local link"):
                    docs.source_files({})

    def test_unknown_option_blocks_bundle(self):
        tree = {
            "options": {},
            "required_options": [],
            "arguments": [],
            "commands": {
                "version": {
                    "options": {},
                    "required_options": [],
                    "arguments": [],
                    "commands": {},
                }
            },
        }
        with self.assertRaisesRegex(ValueError, "Unknown CLI option"):
            docs.check_command("ringfour-cli version --made-up", tree)
        with self.assertRaisesRegex(ValueError, "Unknown command in reference"):
            docs.check_command_name("version typo", tree)


if __name__ == "__main__":
    unittest.main()
