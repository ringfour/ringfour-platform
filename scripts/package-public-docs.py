"""Validate and package the public CLI docs for a Platform release."""

import argparse
import gzip
import io
import json
import re
import shlex
import subprocess
import tarfile
import zipfile
from email.parser import Parser
from pathlib import Path
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "public-docs" / "cli"
PREFIX = "ringfour-cli-docs"
ASSET_SUFFIXES = {".svg", ".png", ".jpg", ".jpeg", ".webp"}
LINK = re.compile(r"(!?)\[[^\]]*\]\(([^)]+)\)")
FENCE = re.compile(r"^```(?:sh|bash)\s*$")
TAG = re.compile(r"^main-[0-9]+-[0-9]+$")
SHA = re.compile(r"^[0-9a-f]{40}$")


def fail(message: str) -> None:
    raise ValueError(message)


def wheel_version(wheel: Path) -> str:
    with zipfile.ZipFile(wheel) as archive:
        metadata = [name for name in archive.namelist() if name.endswith(".dist-info/METADATA")]
        if len(metadata) != 1:
            fail("Expected one wheel METADATA file")
        fields = Parser().parsestr(archive.read(metadata[0]).decode("utf-8"))
    if fields.get("Name", "").lower().replace("_", "-") != "ringfour-cli":
        fail("The wheel must contain ringfour-cli")
    version = fields.get("Version")
    if not version or not re.fullmatch(r"[0-9A-Za-z.+_-]+", version):
        fail("The wheel has no valid version")
    return version


CLI_SCHEMA = """
import json
from importlib.metadata import version
from typer.core import TyperArgument, TyperOption
from typer.main import get_command
from ringfour_cli.main import app

def describe(command):
    return {
        "options": {
            name: {"takes_value": not param.is_flag}
            for param in command.params if isinstance(param, TyperOption)
            for name in param.opts + param.secondary_opts
        },
        "required_options": [
            param.opts + param.secondary_opts
            for param in command.params if isinstance(param, TyperOption) and param.required
        ],
        "arguments": [
            {"name": param.name, "required": param.required, "nargs": param.nargs}
            for param in command.params if isinstance(param, TyperArgument)
        ],
        "commands": {name: describe(child) for name, child in getattr(command, "commands", {}).items()},
    }

print(json.dumps({"version": version("ringfour-cli"), "tree": describe(get_command(app))}))
"""


def installed_cli(cli_python: Path, version: str) -> dict:
    result = subprocess.run(
        [str(cli_python), "-c", CLI_SCHEMA],
        check=True,
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    schema = json.loads(result.stdout)
    if schema["version"] != version:
        fail(f"Installed CLI {schema['version']} does not match wheel {version}")
    return schema["tree"]


def cli_examples(page: Path) -> list[str]:
    commands = []
    in_shell = False
    for line in page.read_text(encoding="utf-8").splitlines():
        if FENCE.fullmatch(line):
            in_shell = True
            continue
        if line.startswith("```"):
            in_shell = False
            continue
        if in_shell and line.startswith("ringfour-cli "):
            commands.append(line)
        elif in_shell and "ringfour-cli " in line and not line.startswith("#"):
            fail(f"CLI example must be a single command line in {page.name}: {line}")
    return commands


def check_command(command: str, tree: dict) -> None:
    args = shlex.split(command)
    if args[0] != "ringfour-cli":
        fail(f"Not a CLI command: {command}")
    node = tree
    cursor = 1
    options = dict(node["options"])
    required_options = list(node["required_options"])
    while cursor < len(args) and args[cursor] in node["commands"]:
        node = node["commands"][args[cursor]]
        options.update(node["options"])
        required_options.extend(node["required_options"])
        cursor += 1
    if cursor == 1 and len(args) > 1 and not args[1].startswith("-"):
        fail(f"Unknown CLI command: {command}")
    if node["commands"] and cursor < len(args) and not args[cursor].startswith("-"):
        fail(f"Unknown CLI subcommand: {command}")
    if "--help" in args[cursor:]:
        return
    positionals = []
    seen_options = set()
    while cursor < len(args):
        value = args[cursor]
        if value.startswith("-"):
            name, separator, attached = value.partition("=")
            spec = options.get(name)
            if spec is None:
                fail(f"Unknown CLI option {name} in: {command}")
            seen_options.add(name)
            if spec["takes_value"] and not separator:
                cursor += 1
                if cursor == len(args) or args[cursor].startswith("-"):
                    fail(f"CLI option {name} needs a value in: {command}")
            elif not spec["takes_value"] and separator:
                fail(f"CLI flag {name} does not take a value in: {command}")
        else:
            positionals.append(value)
        cursor += 1
    for aliases in required_options:
        if not seen_options.intersection(aliases):
            fail(f"Required CLI option {aliases[0]} is missing in: {command}")
    minimum = sum(item["nargs"] for item in node["arguments"] if item["required"] and item["nargs"] > 0)
    maximum = sum(item["nargs"] for item in node["arguments"] if item["nargs"] > 0)
    if len(positionals) < minimum or (all(item["nargs"] >= 0 for item in node["arguments"]) and len(positionals) > maximum):
        fail(f"Wrong number of CLI arguments in: {command}")


def check_command_name(name: str, tree: dict) -> None:
    node = tree
    for part in name.split():
        node = node["commands"].get(part)
        if node is None:
            fail(f"Unknown command in reference: {name}")
    if node["commands"]:
        fail(f"Command reference needs a leaf command: {name}")


def source_files(tree: dict) -> tuple[dict[str, bytes], int]:
    meta = json.loads((SOURCE / "meta.json").read_text(encoding="utf-8"))
    pages = meta.get("pages")
    if not isinstance(pages, list) or not pages or pages[0] != "index":
        fail("meta.json must list index first")
    if len(set(pages)) != len(pages) or any(not re.fullmatch(r"[a-z][a-z-]*", name) for name in pages):
        fail("meta.json has invalid or duplicate page names")
    expected = {"meta.json", *(f"{name}.md" for name in pages)}
    found = {str(path.relative_to(SOURCE)) for path in SOURCE.rglob("*") if path.is_file()}
    assets = {name for name in found if name.startswith("assets/")}
    if any(Path(name).suffix.lower() not in ASSET_SUFFIXES for name in assets):
        fail("Only image assets belong in the public docs bundle")
    if found != expected | assets:
        fail(f"Unlisted public docs files: {sorted(found - expected - assets)}; missing: {sorted(expected - found)}")
    if any(path.is_symlink() for path in SOURCE.rglob("*")):
        fail("Public docs cannot contain symlinks")

    referenced_assets = set()
    examples = []
    for page_name in pages:
        page = SOURCE / f"{page_name}.md"
        body = page.read_text(encoding="utf-8")
        front = re.match(r"\A---\n(.*?)\n---\n", body, re.DOTALL)
        if not front or not all(re.search(rf"^{key}:\s*\S", front[1], re.MULTILINE) for key in ("title", "description")):
            fail(f"{page.name} needs title and description frontmatter")
        for kind, raw in LINK.findall(body):
            target = raw.split(' "', 1)[0]
            parsed = urlsplit(target)
            if parsed.scheme in {"http", "https", "mailto"}:
                if kind == "!":
                    fail(f"Image must be relative in {page.name}: {raw}")
                continue
            if parsed.scheme or parsed.netloc or target.startswith("/"):
                fail(f"Non-relative link in {page.name}: {raw}")
            local = unquote(parsed.path)
            resolved = (page.parent / local).resolve() if local else page
            if not resolved.is_relative_to(SOURCE.resolve()) or not resolved.is_file():
                fail(f"Broken local link in {page.name}: {raw}")
            relative = str(resolved.relative_to(SOURCE))
            if relative.startswith("assets/"):
                referenced_assets.add(relative)
            elif kind == "!":
                fail(f"Image must point to a bundled asset in {page.name}: {raw}")
            elif relative not in expected:
                fail(f"Link targets a file outside the public pages: {raw}")
        examples.extend(cli_examples(page))
    if not examples:
        fail("No CLI command examples were found")
    for command in examples:
        check_command(command, tree)
    for line in (SOURCE / "commands.md").read_text(encoding="utf-8").splitlines():
        if line.startswith("| `"):
            for name in re.findall(r"`([^`]+)`", line.split("|", 2)[1]):
                check_command_name(name, tree)
    if assets != referenced_assets:
        fail(f"Assets must be referenced by a page: {sorted(assets - referenced_assets)}")
    return {name: (SOURCE / name).read_bytes() for name in sorted(found)}, len(examples)


def verify_archive(path: Path, expected: dict[str, bytes]) -> None:
    with tarfile.open(path, "r:gz") as archive:
        members = archive.getmembers()
        names = [item.name for item in members]
        wanted = [f"{PREFIX}/{name}" for name in sorted(expected)]
        if names != wanted or any(not item.isfile() for item in members):
            fail("Archive layout does not match validated public docs")
        for member in members:
            if archive.extractfile(member).read() != expected[member.name.removeprefix(PREFIX + "/")]:
                fail(f"Archive content changed: {member.name}")


def package(output: Path, wheel: Path, cli_python: Path, tag: str, commit: str, clean_docs: bool) -> None:
    if not TAG.fullmatch(tag) or not SHA.fullmatch(commit):
        fail("Expected a main release tag and full source commit")
    actual = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if actual != commit:
        fail("source_commit must identify this exact checkout")
    if clean_docs:
        subprocess.run(["git", "diff", "--quiet", "HEAD", "--", "public-docs/cli"], cwd=ROOT, check=True)
        untracked = subprocess.check_output(
            ["git", "ls-files", "--others", "--exclude-standard", "public-docs/cli"], cwd=ROOT, text=True
        )
        if untracked:
            fail("Public docs contain untracked files")
    version = wheel_version(wheel)
    tree = installed_cli(cli_python, version)
    files, example_count = source_files(tree)
    manifest = {
        "component": "cli",
        "version": version,
        "release_tag": tag,
        "source_commit": commit,
    }
    files["manifest.json"] = (json.dumps(manifest, indent=2) + "\n").encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode="w") as archive:
                for name, content in sorted(files.items()):
                    member = tarfile.TarInfo(f"{PREFIX}/{name}")
                    member.size = len(content)
                    member.mode = 0o644
                    member.mtime = 0
                    archive.addfile(member, io.BytesIO(content))
    verify_archive(output, files)
    print(f"Validated {len(files) - 2} public docs files and {example_count} CLI examples against wheel {version}; wrote {output.name}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wheel", type=Path, required=True)
    parser.add_argument("--cli-python", type=Path, required=True)
    parser.add_argument("--release-tag", required=True)
    parser.add_argument("--source-commit", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--require-clean-docs", action="store_true")
    args = parser.parse_args()
    package(args.output, args.wheel, args.cli_python, args.release_tag, args.source_commit, args.require_clean_docs)


if __name__ == "__main__":
    main()
