/**
 * Tool versions, grouped by Renovate datasource. Renovate bumps each annotated
 * one through its `// renovate:` annotation.
 */

// deb

// renovate: datasource=deb depName=zsh
export const ZSH_VERSION = "5.9-8ubuntu3";

// github-releases

// renovate: datasource=github-releases depName=bats-core/bats-core extractVersion=^v(?<version>.+)$
export const BATS_VERSION = "1.14.0";

// github-tags

/**
 * Newest CPython a wheel is tested against. uv runs a prerelease of that
 * version until it's released. Renovate bumps it at the version's first beta,
 * its feature freeze.
 */
// renovate: datasource=github-tags depName=python/cpython extractVersion=^v(?<version>\d+\.\d+)\.0b1$
export const LATEST_PYTHON = "3.15";

// npm

// Vercel is pinned here instead of as a downstream devDependency, which Vercel ignores and warns about during builds.
// renovate: datasource=npm depName=vercel
export const VERCEL_VERSION = "69.1.0";

// pypi

// Only new repos get the arbitre and shellcheck-py versions: each repo's renovate bumps the arbitre hook's pins in its `.pre-commit-config.yaml`, and synth keeps them.
// renovate: datasource=pypi depName=arbitre
export const ARBITRE_VERSION = "3.1.0";
// renovate: datasource=pypi depName=shellcheck-py
export const SHELLCHECK_PY_VERSION = "0.12.0.1";
// renovate: datasource=pypi depName=build
export const BUILD_VERSION = "1.6.1";
// renovate: datasource=pypi depName=pre-commit-mirror-maker
export const MIRROR_MAKER_VERSION = "1.14.0";
// renovate: datasource=pypi depName=pre-commit
export const PRE_COMMIT_VERSION = "4.7.0";
// renovate: datasource=pypi depName=pre-commit-uv
export const PRE_COMMIT_UV_VERSION = "4.4.6";
// renovate: datasource=pypi depName=tox
export const TOX_VERSION = "4.69.0";
// renovate: datasource=pypi depName=tox-uv
export const TOX_UV_VERSION = "1.39.2";
// renovate: datasource=pypi depName=uv
export const UV_VERSION = "0.13.15";

// python-version

/**
 * Newest GA CPython, for workflows that need one Python to run tooling.
 */
// renovate: datasource=python-version depName=python
export const STABLE_PYTHON = "3.15";

// rust-version

// renovate: datasource=rust-version depName=rust
export const RUST_TOOLCHAIN = "1.100.1";
