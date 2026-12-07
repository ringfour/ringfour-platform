# Ringfour documentation

Use the [shared Ringfour style guide](https://github.com/ringfour/ringfour-meta-docs/blob/main/agents/style.md). When both repositories are checked out together, read the local copy in `ringfour-meta-docs/agents/style.md` before editing.

## Ownership

Own CLI docs in `public-docs/cli/` and the `ringfour-cli-docs.tar.gz` release asset. Use Console and Daemon behavior to flag changes to the corresponding public pages in Meta Docs.

## Verify against the built CLI

- Use help output for command names, arguments, flags, and defaults. Read handlers and tests for effects, permissions, and behavior after a partial failure or retry.
- For each command explain what it changes, what it returns, and what to do next. Make release, installation, operation, and run IDs explicit. Explain the effect of wait options and how the reader checks the result.
- Keep sign-in, publishing, and install-and-run workflows task based. Show the commands in order and tell readers which output to use at the next step.
- Run `python -m unittest discover -s scripts -p 'test_package_public_docs.py'`. For release-level verification, follow the CLI packaging steps in `.github/workflows/components.yml` and check the docs against the built CLI.
- When Studio labels, screens, or workflows change, identify the affected Meta Docs walkthroughs and report which screenshots need refreshing.

## Finish the sweep

Run the checks for the pages you changed. Report what passed and what still needs a simulator, hardware, or live UI check. Record the source commit or release and link any related changes in other repositories. Preserve public routes and anchors or coordinate redirects with the website.
