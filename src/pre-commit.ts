import { Document, isMap, isScalar, isSeq, parseDocument, Scalar, visit } from "yaml";
import { MirrorEngine, Stack } from "./stack";
import { ARBITRE_VERSION, SHELLCHECK_PY_VERSION, STABLE_PYTHON } from "./versions";
import type { OpenapiOptions } from "./base-project";

const INLINE_LIST_MAX_WIDTH = 60;

const ARBITRE_PIN_RE = /\b(arbitre|shellcheck-py)==([^\s,\]]+)/g;

/**
 * Field names are camelCase here and render as snake_case keys in
 * `.pre-commit-config.yaml`, which is pre-commit's convention. For example,
 * `additionalDependencies` becomes `additional_dependencies`. See {@link toSnakeCaseKeys}.
 */
export interface PreCommitHook {
  readonly id: string;
  readonly args?: string[];
  readonly exclude?: string;
  readonly types?: string[];
  readonly excludeTypes?: string[];
  readonly additionalDependencies?: string[];
  readonly name?: string;
  readonly entry?: string;
  readonly language?: string;
  readonly languageVersion?: string;
  readonly files?: string;
  readonly passFilenames?: boolean;
  readonly alwaysRun?: boolean;
}

export interface PreCommitRepo {
  readonly repo: string;
  readonly hooks: PreCommitHook[];
}

const DEFAULT: PreCommitRepo[] = [
  {
    repo: "https://github.com/pre-commit/pre-commit-hooks",
    hooks: [{ id: "check-merge-conflict", args: ["--assume-in-merge"] }, { id: "end-of-file-fixer" }, { id: "trailing-whitespace" }],
  },
  {
    repo: "https://github.com/macisamuele/language-formatters-pre-commit-hooks",
    hooks: [{ id: "pretty-format-yaml", args: ["--autofix"] }],
  },
  {
    repo: "https://github.com/biomejs/pre-commit",
    hooks: [{ id: "biome-check" }],
  },
  {
    repo: "local",
    hooks: [
      {
        id: "biome-schema-version",
        name: "biome schema version",
        entry:
          'python3 -c \'import re, pathlib, subprocess; cfg = pathlib.Path(".pre-commit-config.yaml").read_text(); ver = re.search(r"biomejs/pre-commit.*?frozen: v([0-9.]+)", cfg, re.S)[1]; paths = subprocess.check_output(["git", "ls-files", ":(glob)**/.biome.jsonc"], text=True).splitlines(); [p.write_text(re.sub(r"schemas/[^/]+/schema\\.json", f"schemas/{ver}/schema.json", p.read_text())) for p in map(pathlib.Path, paths)]\'',
        language: "python",
        files: "(^|/)\\.biome\\.jsonc$|^\\.pre-commit-config\\.yaml$",
        passFilenames: false,
      },
    ],
  },
];

const GITIGNORE_TIDY_REPO: PreCommitRepo = {
  repo: "https://github.com/lorenzwalthert/gitignore-tidy",
  hooks: [{ id: "tidy-gitignore" }],
};

const STACK_REPOS: Partial<Record<Stack, PreCommitRepo[]>> = {
  [Stack.FRONTEND]: [],
  [Stack.GITIGNORE]: [GITIGNORE_TIDY_REPO],
  [Stack.JAVASCRIPT]: [],
  [Stack.MIRROR]: [],
  // rendered from opt.openapi, see openapiRepo
  [Stack.OPENAPI]: [],
  [Stack.TYPESCRIPT]: [],
  [Stack.PYTHON]: [
    {
      repo: "https://github.com/astral-sh/ruff-pre-commit",
      hooks: [{ id: "ruff-check", args: ["--fix"] }, { id: "ruff-format" }],
    },
    {
      repo: "https://github.com/pre-commit/mirrors-mypy",
      hooks: [{ id: "mypy" }],
    },
    {
      repo: "https://github.com/mxr/pyright-pre-commit",
      hooks: [{ id: "pyright" }],
    },
    {
      repo: "https://github.com/mxr/mirrors-ty",
      hooks: [{ id: "ty" }],
    },
    {
      repo: "https://github.com/mxr/sync-typing-deps",
      hooks: [{ id: "sync-typing-deps" }],
    },
    {
      repo: "https://github.com/pre-commit/pre-commit-hooks",
      hooks: [{ id: "check-docstring-first" }, { id: "debug-statements" }],
    },
    {
      repo: "https://github.com/pyrefly-org/pyrefly-pre-commit",
      hooks: [{ id: "pyrefly-check" }],
    },
    {
      repo: "https://github.com/zubanls/zuban-pre-commit",
      hooks: [{ id: "zuban" }],
    },
  ],
  [Stack.TOML]: [
    {
      repo: "https://github.com/tombi-toml/tombi-pre-commit",
      hooks: [{ id: "tombi-format", args: ["--offline", "--quiet"] }],
    },
  ],
  [Stack.SQL]: [
    {
      repo: "https://github.com/sqlfluff/sqlfluff",
      hooks: [{ id: "sqlfluff-fix", args: ["--dialect", "sqlite"] }],
    },
    {
      repo: "https://github.com/adamtheturtle/doccmd-pre-commit",
      hooks: [
        {
          id: "doccmd",
          name: "doccmd-sqlfluff",
          languageVersion: `python${STABLE_PYTHON}`,
          args: ["--no-pad-file", "--language", "sql", "--command", "sqlfluff fix --dialect sqlite"],
          additionalDependencies: ["sqlfluff"],
        },
      ],
    },
  ],
  [Stack.RUST]: [
    {
      repo: "https://github.com/AndrejOrsula/pre-commit-cargo",
      hooks: [{ id: "cargo-fmt" }],
    },
    {
      repo: "https://github.com/doublify/pre-commit-rust",
      hooks: [
        { id: "fmt" },
        {
          id: "clippy",
          args: [
            "--all-targets",
            "--locked",
            "--",
            "-D",
            "warnings",
            "-D",
            "clippy::pedantic",
            "-D",
            "clippy::nursery",
            "-D",
            "clippy::cargo",
          ],
        },
      ],
    },
  ],
  [Stack.SHELL]: [
    {
      repo: "https://github.com/mxr/mirrors-shfmt",
      hooks: [{ id: "shfmt" }],
    },
    {
      repo: "https://github.com/shellcheck-py/shellcheck-py",
      hooks: [{ id: "shellcheck" }],
    },
  ],
  [Stack.GITHUB_ACTIONS]: [
    {
      repo: "https://github.com/zizmorcore/zizmor-pre-commit",
      hooks: [{ id: "zizmor", args: ["--no-progress", "--fix"] }],
    },
    {
      // arbitre publishes no pre-commit hooks: https://arbitre.jdx.dev/hooks#pre-commit
      repo: "local",
      hooks: [
        {
          id: "arbitre",
          name: "arbitre",
          entry: "arbitre",
          language: "python",
          types: ["yaml"],
          files: "^(\\.github/workflows/|\\.github/dependabot\\.ya?ml$|(.*/)?action\\.ya?ml$)",
          // the other profiles add security and policy rules. zizmor covers security
          args: ["--profile=correctness"],
          additionalDependencies: [`arbitre==${ARBITRE_VERSION}`, `shellcheck-py==${SHELLCHECK_PY_VERSION}`],
        },
      ],
    },
  ],
};

/**
 * The openapi-generator hooks for `Stack.OPENAPI`: one that validates the spec
 * and, with `generateArgs`, one that regenerates code from it. They always run
 * because a top-level `exclude` often hides the spec and generated code.
 */
function openapiRepo({ spec, generateArgs }: OpenapiOptions): PreCommitRepo {
  return {
    repo: "https://github.com/mxr/openapi-generator-pre-commit",
    hooks: [
      { id: "openapi-generator", name: "openapi-generator validate", args: ["validate", "-i", spec], alwaysRun: true },
      ...(generateArgs
        ? [
            {
              id: "openapi-generator",
              name: "openapi-generator generate",
              args: ["generate", "-i", spec, ...generateArgs],
              alwaysRun: true,
            },
          ]
        : []),
    ],
  };
}

/**
 * Stacks that add other stacks' hooks to their own. For example, every rust
 * repo also gets toml formatting and GitHub Actions linting.
 */
const IMPLIED_STACKS: Partial<Record<Stack, Stack[]>> = {
  [Stack.FRONTEND]: [Stack.GITHUB_ACTIONS, Stack.GITIGNORE],
  [Stack.MIRROR]: [Stack.GITHUB_ACTIONS],
  [Stack.PYTHON]: [Stack.TOML, Stack.GITHUB_ACTIONS, Stack.GITIGNORE],
  [Stack.RUST]: [Stack.TOML, Stack.GITHUB_ACTIONS, Stack.GITIGNORE],
  [Stack.SHELL]: [Stack.GITHUB_ACTIONS],
  [Stack.SQL]: [Stack.TOML],
  [Stack.TYPESCRIPT]: [Stack.GITHUB_ACTIONS, Stack.GITIGNORE],
};

export function expandStacks(stack: Stack[]): Stack[] {
  return [...new Set(stack.flatMap((name) => [name, ...(IMPLIED_STACKS[name] ?? [])]))];
}

/**
 * Generated files that a formatter hook skips to avoid diff noise, keyed by
 * hook id and then stack. For example, tombi-format skips toml lockfiles.
 * pretty-format-yaml skips the `.pre-commit-hooks.yaml` that
 * pre-commit-mirror-maker renders, since it would otherwise flip that file's
 * style on every mirror release. A `MirrorEngine.LOCKSTEP` repo writes that
 * file by hand, so it doesn't skip it.
 */
const GENERATED_FILES: Record<string, Partial<Record<Stack, string[]>>> = {
  "tombi-format": {
    [Stack.PYTHON]: ["uv.lock"],
    [Stack.RUST]: ["Cargo.lock"],
  },
  "pretty-format-yaml": {
    [Stack.MIRROR]: [".pre-commit-hooks.yaml"],
  },
};

/**
 * A hook's pinned `rev` from an existing `.pre-commit-config.yaml`, plus its
 * inline comment, such as `frozen: v2.5.14` from `pre-commit autoupdate
 * --freeze`, so a re-synth doesn't drop the comment.
 */
export interface ExistingRev {
  readonly rev: string;
  readonly comment?: string;
}

/**
 * Parses a downstream repo's current `.pre-commit-config.yaml` into a map
 * from `repo` URL to `rev`. A re-synth uses the map to keep already-pinned
 * hooks at their rev (see {@link mergeRepos}).
 */
export function readExistingRevs(configYaml: string): Map<string, ExistingRev> {
  const revs = new Map<string, ExistingRev>();
  const repos = parseDocument(configYaml).get("repos");
  if (!isSeq(repos)) {
    return revs;
  }
  for (const item of repos.items) {
    if (!isMap(item)) {
      continue;
    }
    const repo = item.get("repo");
    const rev = item.get("rev", true);
    if (typeof repo === "string" && isScalar(rev) && rev.value) {
      const comment = rev.comment?.trim();
      revs.set(repo, { rev: String(rev.value), ...(comment ? { comment } : {}) });
    }
  }
  return revs;
}

/**
 * The arbitre hook's pins, from package name to version, in a downstream
 * repo's current `.pre-commit-config.yaml`. The repo's renovate bumps them, so
 * a re-synth keeps them.
 */
export function readExistingArbitrePins(configYaml: string): Record<string, string> {
  return Object.fromEntries([...configYaml.matchAll(ARBITRE_PIN_RE)].map(([, name, version]) => [name, version]));
}

/**
 * Merges hooks that share a `repo` URL into one entry with hooks sorted by
 * id. Sorts repos by URL, with `local` last.
 *
 * Each non-local repo keeps its rev from `existingRevs`, so a re-synth doesn't
 * touch a hook that's already pinned. A newly added repo gets the `v0.0.0`
 * placeholder. `pre-commit autoupdate --freeze` matches repos by URL, so the
 * placeholder text doesn't matter, only that autoupdate resolves it.
 */
export function mergeRepos(entries: PreCommitRepo[], existingRevs?: ReadonlyMap<string, ExistingRev>): PreCommitRepo[] {
  const hooksByRepo = new Map<string, PreCommitHook[]>();
  for (const entry of entries) {
    const hooks = hooksByRepo.get(entry.repo) ?? [];
    hooks.push(...entry.hooks);
    hooksByRepo.set(entry.repo, hooks);
  }

  const repos: (PreCommitRepo & { rev?: string })[] = [];
  for (const [repo, hooks] of hooksByRepo) {
    repos.push({
      repo,
      ...(repo === "local" ? {} : { rev: existingRevs?.get(repo)?.rev ?? "v0.0.0" }),
      hooks: [...hooks].sort((a, b) => a.id.localeCompare(b.id)),
    });
  }

  return repos.sort((a, b) => {
    if ((a.repo === "local") !== (b.repo === "local")) {
      return a.repo === "local" ? 1 : -1;
    }
    return a.repo.localeCompare(b.repo);
  });
}

/**
 * Builds the merged, sorted `.pre-commit-config.yaml` `repos` list for the
 * given stacks.
 */
export function buildPreCommitRepos(
  stack: Stack[],
  existingRevs?: ReadonlyMap<string, ExistingRev>,
  openapi?: OpenapiOptions,
  mirrorEngine?: MirrorEngine,
): PreCommitRepo[] {
  const generatedFileStacks = mirrorEngine === MirrorEngine.LOCKSTEP ? stack.filter((name) => name !== Stack.MIRROR) : stack;
  // every Stack has a STACK_REPOS entry today. The fallback guards against a
  // new Stack added without one
  const entries = [
    ...DEFAULT,
    ...expandStacks(stack).flatMap((name) => STACK_REPOS[name] ?? /* v8 ignore next */ []),
    ...(stack.includes(Stack.OPENAPI) && openapi ? [openapiRepo(openapi)] : []),
  ];
  const repos = mergeRepos(entries, existingRevs);
  return repos.map((repo) => ({
    ...repo,
    hooks: repo.hooks.map((hook) => {
      const files = generatedFileStacks.flatMap((name) => GENERATED_FILES[hook.id]?.[name] ?? []);
      if (files.length === 0) {
        return hook;
      }
      return { ...hook, exclude: `^(${files.map((file) => file.replaceAll(".", "\\.")).join("|")})$` };
    }),
  }));
}

/**
 * Non-local repo URLs on the `v0.0.0` placeholder rev, which are the repos the
 * downstream `.pre-commit-config.yaml` doesn't have yet. postSynthesize passes
 * them to `pre-commit autoupdate --freeze --repo`, which leaves already-pinned
 * hooks alone.
 */
export function newRepoUrls(stack: Stack[], existingRevs?: ReadonlyMap<string, ExistingRev>, openapi?: OpenapiOptions): string[] {
  return buildPreCommitRepos(stack, existingRevs, openapi)
    .filter((repo) => repo.repo !== "local" && (repo as { rev?: string }).rev === "v0.0.0")
    .map((repo) => repo.repo);
}

function toSnakeCaseKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(toSnakeCaseKeys);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), toSnakeCaseKeys(v)]),
    );
  }
  return value;
}

/**
 * Renders the `.pre-commit-config.yaml` contents for the given stacks,
 * inlining short scalar lists, such as `args: [--fix]`, and leaving longer or
 * non-scalar lists as block lists.
 *
 * `pythonMinVersion`, such as `"3.11"`, sets the file's top-level
 * `default_language_version.python`, so Python hooks such as mypy and ty don't
 * need a per-hook `language_version`.
 *
 * `exclude` regexes are combined into the file's top-level `exclude`, one
 * alternative per line in a verbose regex.
 */
export function renderPreCommitConfig(
  stack: Stack[],
  pythonMinVersion?: string,
  existingRevs?: ReadonlyMap<string, ExistingRev>,
  exclude?: readonly string[],
  arbitrePins?: Readonly<Record<string, string>>,
  openapi?: OpenapiOptions,
  mirrorEngine?: MirrorEngine,
): string {
  const repos = toSnakeCaseKeys(buildPreCommitRepos(stack, existingRevs, openapi, mirrorEngine));
  const doc = new Document({
    ...(pythonMinVersion ? { default_language_version: { python: `python${pythonMinVersion}` } } : {}),
    ...(exclude?.length ? { exclude: `(?x)^(\n${exclude.map((pattern) => `    ${pattern}`).join("|\n")}\n)$\n` } : {}),
    repos,
  });
  const excludeNode = doc.get("exclude", true);
  if (isScalar(excludeNode)) {
    excludeNode.type = Scalar.BLOCK_LITERAL;
  }

  visit(doc, {
    Map(_, node) {
      const repo = node.get("repo");
      const rev = node.get("rev", true);
      const comment = typeof repo === "string" ? existingRevs?.get(repo)?.comment : undefined;
      if (comment && isScalar(rev)) {
        rev.comment = ` ${comment}`;
      }
    },
    Seq(_, node) {
      const values = node.items.map((item) => (isScalar(item) ? item.value : item));
      const isScalarList = values.every((value) => ["string", "number", "boolean"].includes(typeof value));
      if (isScalarList && values.map(String).join(", ").length <= INLINE_LIST_MAX_WIDTH) {
        node.flow = true;
      }
    },
    Pair(_, pair) {
      // a bare command, such as `arbitre`, stays inline
      if (
        isScalar(pair.key) &&
        pair.key.value === "entry" &&
        isScalar(pair.value) &&
        typeof pair.value.value === "string" &&
        pair.value.value.includes(" ")
      ) {
        pair.value.type = Scalar.BLOCK_LITERAL;
      }
    },
  });

  // yaml emits one space before an inline comment, but `pre-commit autoupdate
  // --freeze` writes two (`rev: <sha>  # frozen: <ref>`). No formatter hook
  // normalizes the spacing, so match freeze
  return doc
    .toString({ indentSeq: false, lineWidth: 0, flowCollectionPadding: false })
    .replace(/^(\s*rev: \S+) # /gm, "$1  # ")
    .replace(ARBITRE_PIN_RE, (pin, name: string) => (arbitrePins?.[name] ? `${name}==${arbitrePins[name]}` : pin));
}
