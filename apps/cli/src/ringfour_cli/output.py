"""Console output options shared by CLI commands."""

import json
from typing import Annotated

import typer


def _verbose_option(context: typer.Context, value: bool) -> bool:
    return value or bool(context.find_root().params.get("verbose"))


Verbose = Annotated[
    bool,
    typer.Option("--verbose", "--json", callback=_verbose_option, help="Print the full result as JSON."),
]


def print_result(value, verbose, summary):
    typer.echo(json.dumps(value, ensure_ascii=False) if verbose else summary)
