# Contributing

## Branches

Pull requests target `dev`. Maintainers fast-forward `main` before a release. Merging, tagging, deploying, and publishing are maintainer actions. CI runs on pull requests.

## Pull request descriptions

A description states the change, the work completed, and the checks actually run, in a Simplified Chinese section and a matching English section. Deployment and migration risks belong in the description. Deferred work belongs in an issue.

## Commit messages

Start the subject with a Conventional Commit type: `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `perf:`, `build:`, `ci:`, `chore:`, or `release:`. Add a scope in parentheses when it clarifies the area (`fix(paths):`). Follow the colon with one sentence describing the change. One commit carries one type; split unrelated changes into separate commits.

## Documentation

`README.md` and `README.en.md` change together. The paired documents under `docs/development/` change together, and `CHANGELOG.md` keeps its `简体中文` and `English` sections in step. Setup and verification detail stays in [CONTRIBUTING.en.md](../docs/development/CONTRIBUTING.en.md) and [CONTRIBUTING.zh-CN.md](../docs/development/CONTRIBUTING.zh-CN.md). Tracked files contain no personal paths, credentials, private host details, or one-off logs.

## Verification

Run `npm run check`, `python -m pytest -q`, and `ruff check apps/api/app apps/api/tests` from the repository root. A green result does not prove a production deployment. State which checks were not run.

## Version history

Release notes derive from the section for the tagged version in `CHANGELOG.md`. `docs/development/RELEASE.md` records the maintainer steps.

## Security reports

Security findings follow [SECURITY.md](SECURITY.md).
