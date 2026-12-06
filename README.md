# base

A [projen](https://github.com/projen/projen) external project type that keeps the shared tooling in my personal repos in
sync. Each repo commits one file, `.github/base.yml`, that lists its stacks. base generates the rest: pre-commit hooks,
CI and release workflows, linter config, and Renovate and Mergify config.

## How a sync works

You don't run projen in a downstream repo. Instead, each tag pushed to this repo starts
[`propagate-update.yml`](.github/workflows/propagate-update.yml), which runs
[`propagate-repo.sh`](.github/scripts/propagate-repo.sh) once for each repo that has a `.github/base.yml`.

```mermaid
sequenceDiagram
    actor You
    participant Base as mxr/base
    participant Packages as GitHub Packages
    participant Repo as Downstream repo
    participant Mergify
    You->>Base: push tag vX.Y.Z
    Base->>Packages: publish @mxr/base
    Base->>Base: list repos with .github/base.yml
    loop each repo
        Base->>Repo: clone
        Base->>Base: write .projenrc.js from base.yml and synth
        alt files changed
            Base->>Repo: push base-update branch, open or update PR
            Mergify->>Repo: squash-merge PR
        end
    end
```

Synth reuses the repo's existing pins, so a sync changes only what base changed:

```mermaid
flowchart LR
    A[Read pinned hook revs and action refs from the repo] --> B[Render files. New hooks and actions get v0.0.0]
    B --> C[Merge managed tables into pyproject.toml]
    C --> D[git add managed files]
    D --> E[pinact on new actions]
    D --> F[pre-commit autoupdate --freeze on new hooks]
    E --> G[pre-commit run --all-files]
    F --> G
    G -->|pass| H{Diff against main?}
    G -->|fail| I[Stage fixes and rerun]
    I -->|pass, or fail with fixes| H
    I -->|fail with no changes| J[Error]
    H -->|yes| K[Open a PR]
    H -->|no| L[No-op]
```

Generated files start with a banner that says so. To change one, edit `.github/base.yml` or this repo, not the file.

## Configure a repo

Add `.github/base.yml` to the repo:

```yaml
stack: [python]
opt:
  python:
    min-version: '3.11'
    packaging: wheel
```

Keys under `opt` are kebab-case. The sync converts them to the camelCase options of `BaseProject`.

### Stacks

Some stacks imply others. For example, `python` also turns on `toml`, `github-actions`, and `gitignore`.

| Stack            | Implies                               | Generates                                                                                           |
| ---------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `frontend`       | `github-actions`, `gitignore`         | Next.js and Vercel config, CI and release workflows                                                 |
| `github-actions` |                                       | zizmor and actionlint hooks, `.github/actionlint.yml`                                               |
| `gitignore`      |                                       | gitignore-tidy hook                                                                                 |
| `javascript`     | `github-actions`                      | Browser JavaScript without Next.js. No `biome.json`                                                 |
| `mirror`         | `github-actions`                      | pre-commit-mirror-maker workflow, or with the `lockstep` engine a version bump workflow             |
| `openapi`        |                                       | openapi-generator validate and generate hooks                                                       |
| `python`         | `toml`, `github-actions`, `gitignore` | ruff, mypy, pyrefly, pyright, ty, and zuban hooks, managed `pyproject.toml` tables, tox CI workflow |
| `rust`           | `toml`, `github-actions`, `gitignore` | cargo fmt and clippy hooks, CI workflow, crates.io release workflow                                 |
| `shell`          | `github-actions`                      | shfmt and shellcheck hooks, a `bats` job in `main.yml` that runs every tracked `*.bats` file        |
| `sql`            | `toml`                                | sqlfluff hooks and config                                                                           |
| `toml`           |                                       | tombi hook                                                                                          |
| `typescript`     | `github-actions`, `gitignore`         | `biome.json`, `.gitignore`, `.gitattributes`, and a build and test `main.yml` for a jsii library    |

Every repo also gets the default hooks (pre-commit-hooks, pretty-format-yaml, and biome), `.github/renovate.jsonc`, and
`.github/mergify.yml`.

The generated release workflows create a GitHub release for each pushed tag. A tag with anything after `vX.Y.Z`, such as
`v2.0.0rc1` or `v2.0.0-rc.1`, becomes a prerelease.

### Options

All options are optional unless the description says so.

| Key                                            | Description                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `opt.python.min-version`                       | Minimum Python version, such as `'3.11'`. Required for `python`, except with `home-assistant` packaging.                 |
| `opt.python.packaging`                         | `wheel` publishes to PyPI. `home-assistant` releases a HACS integration on GitHub and adds hassfest and HACS validation. |
| `opt.python.custom-release`                    | Leave `release.yml` to the repo. Defaults to `false`.                                                                    |
| `opt.python.ci`                                | Generate the tox CI workflow and tox config. Defaults to `true`.                                                         |
| `opt.python.console-script`                    | Add a `<name> = "<module>._main:main"` script and lock with `uv`. Defaults to `false`.                                   |
| `opt.python.run-type-checks-in-github-actions` | Run mypy, pyrefly, pyright, ty, and zuban in `typing.yml` instead of pre-commit.ci. Defaults to `false`.                 |
| `opt.python.custom-managers`                   | Bump `.py` string constants annotated with `# renovate: datasource=... depName=...`. Defaults to `false`.                |
| `opt.python.tests-dir`                         | Directory that tox runs pytest on. Defaults to `tests`.                                                                  |
| `opt.python.extras.tests`                      | More test directories.                                                                                                   |
| `opt.python.extras.generated`                  | Generated-code directories that the type checkers skip.                                                                  |
| `opt.python.pyproject-path`                    | File to merge `pyproject.toml` tables into, such as a `.mustache` template.                                              |
| `opt.mirror.command`                           | The `pre-commit-mirror` command. Required for the `pre-commit-mirror-maker` engine.                                      |
| `opt.mirror.engine`                            | `pre-commit-mirror-maker` (default) or `lockstep`. See below.                                                            |
| `opt.mirror.package`                           | Upstream package that `lockstep` follows, such as `pyright`. Required for `lockstep`.                                    |
| `opt.mirror.registry`                          | Where `lockstep` looks up `package`: `npm` or `pypi`. Required for `lockstep`.                                           |
| `opt.mirror.version-file`                      | File with the `__version__ = "x"` line that `lockstep` bumps. Required for `lockstep`.                                   |
| `opt.openapi.spec`                             | Path to the OpenAPI spec that the hooks validate and generate from. Required for `openapi`.                              |
| `opt.openapi.generate-args`                    | `openapi-generator-cli generate` args after `-i <spec>`. When set, a hook regenerates code from the spec.                |
| `opt.github-actions.custom-managers`           | Renovate custom manager presets, such as `github-actions-versions`.                                                      |
| `opt.pre-commit.exclude`                       | Regexes for the top-level `exclude` in `.pre-commit-config.yaml`.                                                        |
| `opt.mergify.extras.rules`                     | More squash-merge rules, each with a `name` and `conditions`.                                                            |

[`src/base-project.ts`](src/base-project.ts) documents every option.

### Mirror engines

A `mirror` repo follows an upstream tool's releases with one of two engines:

- `pre-commit-mirror-maker` runs `opt.mirror.command` on a daily cron. It renders the hook files and tags each upstream
  version.
- `lockstep` is for a hand-written Python package that wraps the upstream tool. It needs the `python` stack. A daily
  cron in `bump.yml` sets `__version__` in `opt.mirror.version-file` to the latest upstream version, then tags and
  pushes. base also generates `testing/try_repo.py`, which runs `pre-commit try-repo` on the repo's hook for an
  end-to-end test.

```yaml
stack: [mirror, python]
opt:
  mirror:
    engine: lockstep
    package: pyright
    registry: npm
    version-file: pyright_pre_commit/__init__.py
  python:
    min-version: '3.11'
```

### Files the repo keeps

base merges into some files instead of owning them:

- `pyproject.toml`: base replaces only the tables and `[project]` keys marked `# generated by mxr/base`.
- `.pre-commit-config.yaml`: hooks that are already pinned keep their `rev`.
- Workflows: actions that are already pinned keep their ref.

## Preview a sync

To see what a local change does to a downstream repo, build a tarball and do a dry run:

```bash
npm ci
REPO=mxr/dotfiles VERSION="$(pwd)/$(npm pack --silent)" LOCAL_TARBALL=1 GITHUB_TOKEN="$(gh auth token)" \
	.github/scripts/propagate-repo.sh
```

The script prints the diff and exits. To try a config before you commit it downstream, set `BASE` to the contents of a
`base.yml`. To sync every repo without a new tag, run the `propagate update` workflow manually.

## Develop

This repo uses itself: its own `.github/base.yml` sets the `shell` and `typescript` stacks.

```bash
npm ci
npm run build
npm test
pre-commit run --all-files
```
