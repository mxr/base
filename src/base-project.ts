import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { License, TextFile } from "projen";
import { GitHubProject } from "projen/lib/github";
import { BANNER } from "./banner";
import { firstCommitYear } from "./git";
import { mainWorkflow, readResource } from "./main-workflow";
import { lockstepBumpWorkflow } from "./mirror";
import { expandStacks, readExistingRevs, readExistingShellcheckVersion } from "./pre-commit";
import { PreCommitConfigFile } from "./pre-commit-config-file";
import { mergePyproject, sqlfluffTables } from "./pyproject";
import { HOME_ASSISTANT_PYTHON, homeAssistantValidateWorkflow, managedPyproject, pythonToxEnvs, toxEnv, typingWorkflow } from "./python";
import { cargoReleaseWorkflow, homeAssistantReleaseWorkflow, wheelReleaseWorkflow } from "./release";
import { MirrorEngine, PythonPackaging, RenovateCustomManager, Stack } from "./stack";
import {
  BATS_VERSION,
  BUILD_VERSION,
  MIRROR_MAKER_VERSION,
  PRE_COMMIT_UV_VERSION,
  PRE_COMMIT_VERSION,
  RUST_TOOLCHAIN,
  TOX_UV_VERSION,
  TOX_VERSION,
  UV_VERSION,
  VERCEL_VERSION,
  ZSH_VERSION,
} from "./versions";
import { applyExistingActionRefs, RUNNER, readExistingActionRefs } from "./workflow-actions";
import type { GitHubProjectOptions } from "projen/lib/github";
import type { ManagedTable } from "./pyproject";
import type { MirrorRegistry } from "./stack";

// Only new repos get these versions: renovate bumps the annotated `KEY: x` workflow line downstream, and synth keeps it.
// workflow `KEY: 0.0.0` placeholder -> version for new repos
const PINNED_VERSIONS: Record<string, string> = {
  VERCEL_VERSION,
  toolchain: RUST_TOOLCHAIN,
  BATS_VERSION,
  ZSH_VERSION,
  BUILD_VERSION,
  MIRROR_MAKER_VERSION,
  "uv-version": UV_VERSION,
  "tox-version": TOX_VERSION,
  "tox-uv-version": TOX_UV_VERSION,
  "pre-commit-version": PRE_COMMIT_VERSION,
  "pre-commit-uv-version": PRE_COMMIT_UV_VERSION,
};
const PINNED_VERSION_PLACEHOLDER_RE = new RegExp(`^( +)(${Object.keys(PINNED_VERSIONS).join("|")}): 0\\.0\\.0$`, "gm");

const RENOVATE_CUSTOM_MANAGER_PRESETS: Record<RenovateCustomManager, string> = {
  [RenovateCustomManager.GITHUB_ACTIONS_VERSIONS]: "customManagers:githubActionsVersions",
};

export interface MirrorOptions {
  /**
   * How the repo follows upstream releases.
   *
   * @default MirrorEngine.PRE_COMMIT_MIRROR_MAKER
   */
  readonly engine?: MirrorEngine;

  /**
   * The `pre-commit-mirror` command, such as
   * `pre-commit-mirror . --language python --package-name ty --id ty --entry 'ty check' --types python`.
   * Rendered verbatim into the `run: |` block of `.github/workflows/main.yml`,
   * which comes from the pre-commit-mirror-maker template. Required for
   * `MirrorEngine.PRE_COMMIT_MIRROR_MAKER`.
   */
  readonly command?: string;

  /**
   * Upstream package to follow, such as `"pyright"`. Required for
   * `MirrorEngine.LOCKSTEP`.
   */
  readonly package?: string;

  /**
   * Registry that `package` is published to. Required for
   * `MirrorEngine.LOCKSTEP`.
   */
  readonly registry?: MirrorRegistry;

  /**
   * File whose `__version__ = "x"` line the bump workflow rewrites, such as
   * `"pyright_pre_commit/__init__.py"`. Required for `MirrorEngine.LOCKSTEP`.
   */
  readonly versionFile?: string;
}

export interface OpenapiOptions {
  /**
   * Path to the OpenAPI spec, such as `"config/spec.yaml"`. The validate hook
   * checks it, and the generate hook reads it.
   */
  readonly spec: string;

  /**
   * `openapi-generator-cli generate` args after `-i <spec>`, such as
   * `["-g", "python", "-o", ".", "--minimal-update"]`. When set, a second hook
   * regenerates code from the spec. Omit to only validate.
   */
  readonly generateArgs?: string[];
}

export interface PythonOptions {
  /**
   * Minimum Python version this repo supports, such as `"3.11"`. Rendered as
   * `.pre-commit-config.yaml`'s top-level `default_language_version.python`.
   * Required unless `packaging` is `PythonPackaging.HOME_ASSISTANT`. A Home
   * Assistant integration always uses the one Python that Home Assistant runs
   * on, so it must omit this.
   */
  readonly minVersion?: string;

  /**
   * How the repo is packaged and released. When set, BaseProject renders
   * `.github/workflows/release.yml` and the packaging-specific parts of
   * `pyproject.toml`. Lint and tox config is managed either way. Omit for a
   * repo that isn't packaged.
   */
  readonly packaging?: PythonPackaging;

  /**
   * Leave `.github/workflows/release.yml` to a repo that has its own release
   * workflow. Base still manages the packaging-specific parts of
   * `pyproject.toml`.
   *
   * @default false
   */
  readonly customRelease?: boolean;

  /**
   * Render `.github/workflows/main.yml`, which runs tox in CI, and the tox
   * config in `pyproject.toml`. Turn off for a repo without tests to run.
   *
   * @default true
   */
  readonly ci?: boolean;

  /**
   * The repo ships a console script named after the repo, at
   * `<module>._main:main`, rendered as `[project.scripts]`. For example,
   * `foo-bar = "foo_bar._main:main"`. The repo also commits a `uv.lock` that
   * tox installs from with tox-uv's `uv-venv-lock-runner`. BaseProject runs
   * `uv lock` to create or update the lockfile.
   *
   * @default false
   */
  readonly consoleScript?: boolean;

  /**
   * Run the type checkers (mypy, pyrefly, pyright, ty, zuban) in a GitHub Actions job with
   * mxr/workflows' pre-commit-typing workflow instead of on pre-commit.ci,
   * whose environment is too small for a big project venv. Writes
   * `.github/workflows/typing.yml` and adds the hooks to `ci.skip`.
   *
   * @default false
   */
  readonly runTypeChecksInGithubActions?: boolean;

  /**
   * Add a Renovate regex custom manager that bumps string constants in `.py`
   * files annotated with a `# renovate: datasource=... depName=...` comment,
   * such as `NODE_VERSION = "24.0.0"`.
   *
   * @default false
   */
  readonly customManagers?: boolean;

  /**
   * Directory tox runs pytest on and mypy relaxes `disallow_untyped_defs` for.
   *
   * @default "tests"
   */
  readonly testsDir?: string;

  /**
   * Directories beyond the usual layout.
   */
  readonly extras?: PythonExtrasOptions;

  /**
   * File that base merges its managed `pyproject.toml` tables into. Set it when
   * `pyproject.toml` is itself rendered from a template, such as an
   * openapi-generator `pyproject.mustache`.
   *
   * @default "pyproject.toml"
   */
  readonly pyprojectPath?: string;
}

export interface PythonExtrasOptions {
  /**
   * Directories of generated code, such as `"pkg/generated"`, that the type
   * checkers skip. Rendered as an `ignore_errors` mypy override, which zuban
   * also reads, and as pyrefly, pyright, and ty excludes.
   */
  readonly generated?: string[];

  /**
   * More test directories, run by tox after `testsDir` and relaxed in mypy
   * like it.
   */
  readonly tests?: string[];
}

export interface GithubActionsOptions {
  /**
   * Renovate built-in custom manager presets added to `.github/renovate.jsonc`'s
   * `extends`.
   */
  readonly customManagers?: RenovateCustomManager[];
}

export interface PreCommitOptions {
  /**
   * Regexes for `.pre-commit-config.yaml`'s top-level `exclude`, such as
   * generated code that no hook should touch.
   */
  readonly exclude?: string[];
}

export interface MergifyRule {
  /**
   * The rule's `name`.
   */
  readonly name: string;

  /**
   * The rule's `conditions`, such as `author=github-actions[bot]`.
   */
  readonly conditions: string[];
}

export interface MergifyOptions {
  /**
   * Config beyond base's own.
   */
  readonly extras?: MergifyExtrasOptions;
}

export interface MergifyExtrasOptions {
  /**
   * Squash-merge rules added after base's own rules for pre-commit.ci,
   * renovate, and base updates. Use them for PRs that the repo's own workflows
   * open.
   */
  readonly rules?: MergifyRule[];
}

export interface BaseProjectOpt {
  /**
   * Options for `Stack.MIRROR`. Required when that stack is present.
   */
  readonly mirror?: MirrorOptions;

  /**
   * Options for `Stack.OPENAPI`. Required when that stack is present.
   */
  readonly openapi?: OpenapiOptions;

  /**
   * Options for `Stack.PYTHON`. Required when that stack is present.
   */
  readonly python?: PythonOptions;

  /**
   * Options for `Stack.GITHUB_ACTIONS`.
   */
  readonly githubActions?: GithubActionsOptions;

  /**
   * Options for `.pre-commit-config.yaml`, for any stack.
   */
  readonly preCommit?: PreCommitOptions;

  /**
   * Options for `.github/mergify.yml`, for any stack.
   */
  readonly mergify?: MergifyOptions;
}

export interface BaseProjectOptions extends GitHubProjectOptions {
  /**
   * Stacks this repo uses. They decide which files base generates and the
   * LICENSE: `frontend` and `javascript` get AGPL-3.0-or-later, and every
   * other stack gets MIT.
   */
  readonly stack: Stack[];

  /**
   * Per-stack options keyed by stack name, plus options for individual
   * generated files that apply to any stack. Only stacks that need extra
   * configuration have an entry.
   */
  readonly opt?: BaseProjectOpt;
}

/**
 * Projen external project type for mxr's personal repos. Generates
 * pre-commit hooks, workflows, and tool config for each stack, a LICENSE
 * picked by stack, and shared mergify and renovate config.
 *
 * See https://projen.io/docs/custom/custom-projects.
 */
export class BaseProject extends GitHubProject {
  public readonly stack: Stack[];
  private readonly pythonMinVersion: string | undefined;
  private readonly pythonPackaging: PythonPackaging | undefined;
  private readonly license: string;
  private readonly pyprojectPath: string;
  private readonly testsDir: string | undefined;
  private readonly extras: PythonExtrasOptions | undefined;
  private readonly ci: boolean;
  private readonly consoleScript: boolean;
  private readonly customRelease: boolean;
  private readonly newPreCommitRepoUrls: string[];
  private readonly newWorkflowActions = new Map<string, string[]>();

  constructor(options: BaseProjectOptions) {
    super({ ...options, githubOptions: { pullRequestLint: false, ...options.githubOptions } });

    this.stack = options.stack;
    const isFrontend = this.stack.includes(Stack.FRONTEND);
    const isJavascript = this.stack.includes(Stack.JAVASCRIPT);

    // projen's default marker points at a .projenrc.js that downstream repos don't have
    // (see banner.ts). .gitignore has no option to override the marker, so shadow the getter.
    Object.defineProperty(this.gitignore, "marker", { configurable: true, get: () => BANNER });

    this.license = isFrontend || isJavascript ? "AGPL-3.0-or-later" : "MIT";
    new License(this, {
      spdx: this.license,
      copyrightOwner: "Max R",
      copyrightPeriod: String(firstCommitYear(this.outdir)),
    });

    this.pythonPackaging = options.opt?.python?.packaging;
    const isHomeAssistant = this.pythonPackaging === PythonPackaging.HOME_ASSISTANT;
    if (isHomeAssistant && options.opt?.python?.minVersion) {
      throw new Error(`PythonPackaging.HOME_ASSISTANT always uses python ${HOME_ASSISTANT_PYTHON}; omit opt.python.minVersion`);
    }
    this.pythonMinVersion = isHomeAssistant ? HOME_ASSISTANT_PYTHON : options.opt?.python?.minVersion;
    this.pyprojectPath = options.opt?.python?.pyprojectPath ?? "pyproject.toml";
    this.testsDir = options.opt?.python?.testsDir;
    this.extras = options.opt?.python?.extras;
    this.ci = options.opt?.python?.ci ?? true;
    this.consoleScript = options.opt?.python?.consoleScript ?? false;
    this.customRelease = options.opt?.python?.customRelease ?? false;
    const hasWheelReleaseWorkflow = Boolean(this.pythonMinVersion) && this.pythonPackaging === PythonPackaging.WHEEL && !this.customRelease;
    if (this.stack.includes(Stack.PYTHON) && !this.pythonMinVersion) {
      throw new Error("Stack.PYTHON requires opt.python.minVersion to be set");
    }
    const runTypeChecksInGithubActions = this.stack.includes(Stack.PYTHON) && (options.opt?.python?.runTypeChecksInGithubActions ?? false);

    // read the current config before PreCommitConfigFile overwrites it, so already-pinned hooks keep their rev
    const existingPreCommitConfigPath = path.join(this.outdir, ".pre-commit-config.yaml");
    const existingPreCommitConfig = fs.existsSync(existingPreCommitConfigPath) ? fs.readFileSync(existingPreCommitConfigPath, "utf-8") : "";
    const existingRevs = readExistingRevs(existingPreCommitConfig);
    const shellcheckVersion = readExistingShellcheckVersion(existingPreCommitConfig);

    const openapi = options.opt?.openapi;
    if (this.stack.includes(Stack.OPENAPI) && !openapi) {
      throw new Error("Stack.OPENAPI requires opt.openapi to be set");
    }

    const preCommitConfigFile = new PreCommitConfigFile(this, {
      stack: this.stack,
      ...(this.pythonMinVersion ? { pythonMinVersion: this.pythonMinVersion } : {}),
      existingRevs: Object.fromEntries(existingRevs),
      typeChecksInGithubActions: runTypeChecksInGithubActions,
      ...(options.opt?.preCommit?.exclude ? { exclude: options.opt.preCommit.exclude } : {}),
      ...(shellcheckVersion ? { shellcheckVersion } : {}),
      ...(openapi ? { openapi } : {}),
      ...(options.opt?.mirror?.engine ? { mirrorEngine: options.opt.mirror.engine } : {}),
    });
    this.newPreCommitRepoUrls = preCommitConfigFile.newRepoUrls;

    if (!isJavascript) {
      const biomeResource = isFrontend
        ? "frontend/biome.json"
        : this.stack.includes(Stack.TYPESCRIPT)
          ? "typescript/biome.json"
          : "default/biome.json";
      new TextFile(this, "biome.json", { lines: readResource(biomeResource).split("\n") });
    }

    const mirror = this.stack.includes(Stack.MIRROR) ? options.opt?.mirror : undefined;
    if (this.stack.includes(Stack.MIRROR) && !mirror) {
      throw new Error("Stack.MIRROR requires opt.mirror to be set");
    }
    const mirrorEngine = mirror?.engine ?? MirrorEngine.PRE_COMMIT_MIRROR_MAKER;
    const mirrorMakerCommand = mirror && mirrorEngine === MirrorEngine.PRE_COMMIT_MIRROR_MAKER ? mirror.command : undefined;
    if (mirror && mirrorEngine === MirrorEngine.PRE_COMMIT_MIRROR_MAKER && !mirrorMakerCommand) {
      throw new Error("MirrorEngine.PRE_COMMIT_MIRROR_MAKER requires opt.mirror.command to be set");
    }
    if (mirror && mirrorEngine === MirrorEngine.LOCKSTEP) {
      const { package: pkg, registry, versionFile } = mirror;
      if (!pkg || !registry || !versionFile) {
        throw new Error("MirrorEngine.LOCKSTEP requires opt.mirror.package, opt.mirror.registry, and opt.mirror.versionFile to be set");
      }
      if (!this.stack.includes(Stack.PYTHON)) {
        throw new Error("MirrorEngine.LOCKSTEP requires Stack.PYTHON");
      }
      this.addWorkflow("bump.yml", lockstepBumpWorkflow({ pkg, registry, versionFile }));
      new TextFile(this, "testing/__init__.py", { marker: false, lines: [`# ${BANNER}`] });
      new TextFile(this, "testing/try_repo.py", {
        marker: false,
        lines: [`# ${BANNER}`, "", ...readResource("lockstep/try_repo.py").trimEnd().split("\n")],
      });
    }
    const main = mainWorkflow({
      stack: this.stack,
      ...(this.pythonMinVersion && this.ci
        ? {
            python: {
              ...(this.pythonPackaging ? { packaging: this.pythonPackaging } : {}),
              envs: isHomeAssistant ? [toxEnv(HOME_ASSISTANT_PYTHON)] : pythonToxEnvs(this.pythonMinVersion),
            },
          }
        : {}),
      ...(mirrorMakerCommand ? { mirror: { command: mirrorMakerCommand } } : {}),
    });
    if (main) {
      this.addWorkflow("main.yml", main);
    }

    if (this.stack.includes(Stack.RUST)) {
      this.addWorkflow("release.yml", cargoReleaseWorkflow());
    }

    if (this.pythonMinVersion && this.pythonPackaging && !this.customRelease) {
      this.addWorkflow("release.yml", hasWheelReleaseWorkflow ? wheelReleaseWorkflow() : homeAssistantReleaseWorkflow());
    }

    if (runTypeChecksInGithubActions) {
      this.addWorkflow("typing.yml", typingWorkflow());
    }

    if (isHomeAssistant) {
      this.addWorkflow("validate-home-assistant.yml", homeAssistantValidateWorkflow());
    }

    if (isFrontend) {
      this.addWorkflow("release.yml", readResource("frontend/release.yml").trimEnd().split("\n"));
      new TextFile(this, "tsconfig.json", { lines: readResource("frontend/tsconfig.json").trimEnd().split("\n") });
      new TextFile(this, "vitest.config.mts", {
        marker: false,
        lines: [`// ${BANNER}`, "", ...readResource("frontend/vitest.config.mts").trimEnd().split("\n")],
      });
      new TextFile(this, "postcss.config.mjs", {
        marker: false,
        lines: [`// ${BANNER}`, "", ...readResource("frontend/postcss.config.mjs").trimEnd().split("\n")],
      });
      new TextFile(this, "next.config.ts", {
        marker: false,
        lines: [`// ${BANNER}`, "", ...readResource("frontend/next.config.ts").trimEnd().split("\n")],
      });
      new TextFile(this, "vercel.ts", {
        marker: false,
        lines: [`// ${BANNER}`, "", ...readResource("frontend/vercel.ts").trimEnd().split("\n")],
      });
    }

    if (expandStacks(this.stack).includes(Stack.GITHUB_ACTIONS)) {
      new TextFile(this, ".github/actionlint.yml", {
        marker: false,
        committed: true,
        lines: [
          `# ${BANNER}`,
          "",
          "# https://github.com/rhysd/actionlint/issues/682",
          "self-hosted-runner:",
          "  labels:",
          `  - ${RUNNER}`,
          "",
          "# https://github.com/rhysd/actionlint/issues/711",
          "paths:",
          "  .github/workflows/**/*.{yaml,yml}:",
          "    ignore:",
          '    - reusable workflow call "\\$/.+" at "uses" is not following the format',
          '    - specifying action "\\$/.+" in invalid format because ref is missing',
        ],
      });
    }

    if (this.github) {
      // projen's Mergify component only writes root `.mergify.yml`, so write `.github/mergify.yml` directly.
      // pre-commit ci won't automerge on its own: https://github.com/pre-commit-ci/issues/issues/48
      const mergifyRules: MergifyRule[] = [
        {
          name: "automatic merge for pre-commit ci updates",
          conditions: ["author=pre-commit-ci[bot]", "title=[pre-commit.ci] pre-commit autoupdate"],
        },
        { name: "automatic merge for renovate updates", conditions: ["author=renovate[bot]"] },
        { name: "automatic merge for base updates", conditions: ["author=mxr-base-sync[bot]"] },
        ...(options.opt?.mergify?.extras?.rules ?? []),
      ];
      new TextFile(this, ".github/mergify.yml", {
        marker: false,
        committed: true,
        lines: [
          `# ${BANNER}`,
          "",
          "pull_request_rules:",
          ...mergifyRules.flatMap(({ name, conditions }) => [
            `- name: ${name}`,
            "  conditions:",
            ...conditions.map((condition) => `  - ${condition}`),
            "  actions:",
            "    merge:",
            "      method: squash",
          ]),
        ],
      });
    }

    const customManagers = options.opt?.githubActions?.customManagers ?? [];
    if (customManagers.length > 0 && !expandStacks(this.stack).includes(Stack.GITHUB_ACTIONS)) {
      throw new Error("opt.githubActions requires Stack.GITHUB_ACTIONS");
    }
    const renovateRegexManagers = [
      // the windows runner is tox-uv.yml's `os` input, not `runs-on`, so the github-actions manager misses it
      ...(this.stack.includes(Stack.PYTHON)
        ? [
            {
              customType: "regex",
              managerFilePatterns: ["/^\\.github/workflows/main\\.yml$/"],
              matchStrings: ["\\sos: (?<depName>windows)-(?<currentValue>\\S+)"],
              datasourceTemplate: "github-runners",
              versioningTemplate: "docker",
            },
          ]
        : []),
      // mxr/workflows' tool version inputs, which the githubActionsVersions preset misses because they aren't `*_VERSION` env vars
      ...(this.stack.includes(Stack.PYTHON)
        ? [
            {
              customType: "regex",
              managerFilePatterns: ["/^\\.github/workflows/(?:main|typing)\\.yml$/"],
              matchStrings: [
                "# renovate: datasource=(?<datasource>[a-zA-Z0-9-._]+?) depName=(?<depName>[^\\s]+?)\\s+[a-z0-9-]+-version: (?<currentValue>\\S+)",
              ],
            },
          ]
        : []),
      ...(this.stack.includes(Stack.PYTHON) && options.opt?.python?.customManagers
        ? [
            {
              customType: "regex",
              managerFilePatterns: ["/\\.py$/"],
              matchStrings: [
                '# renovate: datasource=(?<datasource>[a-zA-Z0-9-._]+?) depName=(?<depName>[^\\s]+?)(?: versioning=(?<versioning>[^\\s]+?))?(?: extractVersion=(?<extractVersion>[^\\s]+?))?\\s+[A-Za-z0-9_]+ = "(?<currentValue>[^"]+)"',
              ],
            },
          ]
        : []),
      // the actionlint hook's go-shellcheck pin, which renovate's pre-commit manager doesn't bump
      ...(expandStacks(this.stack).includes(Stack.GITHUB_ACTIONS)
        ? [
            {
              customType: "regex",
              managerFilePatterns: ["/^\\.pre-commit-config\\.yaml$/"],
              matchStrings: ["github\\.com/wasilibs/go-shellcheck/cmd/shellcheck@(?<currentValue>v[^\\s,\\]]+)"],
              depNameTemplate: "github.com/wasilibs/go-shellcheck",
              datasourceTemplate: "go",
            },
          ]
        : []),
      // string constants annotated with a `// renovate: datasource=... depName=...` comment, like the githubActionsVersions preset
      ...(this.stack.includes(Stack.TYPESCRIPT)
        ? [
            {
              customType: "regex",
              managerFilePatterns: ["/^src/.+\\.ts$/"],
              matchStrings: [
                '// renovate: datasource=(?<datasource>[a-zA-Z0-9-._]+?) depName=(?<depName>[^\\s]+?)(?: versioning=(?<versioning>[^\\s]+?))?(?: extractVersion=(?<extractVersion>[^\\s]+?))?\\s+(?:export )?const [A-Za-z0-9_]+ = "(?<currentValue>[^"]+)"',
              ],
            },
          ]
        : []),
    ];
    const renovateSchedule = ["* 21-22 * * 1"];
    const renovateConfig = {
      $schema: "https://docs.renovatebot.com/renovate-schema.json",
      commitMessageAction: "weekly",
      commitMessagePrefix: "[renovate]",
      ...(renovateRegexManagers.length > 0 ? { customManagers: renovateRegexManagers } : {}),
      extends: [
        "config:recommended",
        ":disableDependencyDashboard",
        // workflows pin tools as annotated `*_VERSION` env vars: frontend release.yml's `VERCEL_VERSION`, the shell bats job's
        // `BATS_VERSION` and `ZSH_VERSION`, the wheel release.yml's `BUILD_VERSION`, and the mirror main.yml's `MIRROR_MAKER_VERSION`
        ...new Set(
          [
            ...customManagers,
            ...(isFrontend || this.stack.includes(Stack.SHELL) || mirrorMakerCommand || hasWheelReleaseWorkflow
              ? [RenovateCustomManager.GITHUB_ACTIONS_VERSIONS]
              : []),
          ].map((manager) => RENOVATE_CUSTOM_MANAGER_PRESETS[manager]),
        ),
      ],
      groupSingleUpdates: true,
      // vulnerabilityAlerts only fixes direct deps, so periodically re-resolve the whole lockfile to pick up transitive fixes
      lockFileMaintenance: { commitMessageAction: "lockfile maintenance", enabled: true, schedule: ["* 22-23 * * 1"] },
      minimumReleaseAge: "7 days",
      // GitHub's Dependabot alerts feed Renovate via vulnerabilityAlerts (on by default); OSV covers advisories GitHub lacks
      osvVulnerabilityAlerts: true,
      // vulnerabilityAlerts defaults groupName to null, which would open one PR per advisory
      vulnerabilityAlerts: { groupName: "security" },
      // npm 12 refuses registry tarballs of packages with bundleDependencies, such as projen and tailwind oxide, unless remote fetches are allowed
      ...([Stack.FRONTEND, Stack.TYPESCRIPT].some((s) => this.stack.includes(s)) ? { npmrc: "allow-remote=all" } : {}),
      packageRules: [
        { commitMessageExtra: " ", groupName: "update", matchPackageNames: ["*"] },
        // github-runners has no release timestamps, so minimumReleaseAge would otherwise block every runner update
        { matchDatasources: ["github-runners"], minimumReleaseAgeBehaviour: "timestamp-optional" },
        // the bats job's `ZSH_VERSION` comes from the runner's Ubuntu release, whose packages have no release timestamps
        ...(this.stack.includes(Stack.SHELL)
          ? [
              {
                matchDatasources: ["deb"],
                minimumReleaseAgeBehaviour: "timestamp-optional",
                registryUrls: ["https://archive.ubuntu.com/ubuntu?suite=resolute&components=main&binaryArch=amd64"],
              },
            ]
          : []),
        // ghcr has no release timestamps either, for validate-home-assistant.yml's hassfest image
        ...(this.pythonPackaging === PythonPackaging.HOME_ASSISTANT
          ? [{ matchDepNames: ["ghcr.io/home-assistant/hassfest"], minimumReleaseAgeBehaviour: "timestamp-optional" }]
          : []),
        // jsii pins the typescript major it supports
        ...(this.stack.includes(Stack.TYPESCRIPT)
          ? [
              { enabled: false, matchPackageNames: ["typescript"], matchUpdateTypes: ["major"] },
              // the default widen strategy leaves peer ranges behind the devDependency pins, and chains `||` ranges on 0.x
              { matchDepTypes: ["peerDependencies"], rangeStrategy: "bump" },
            ]
          : []),
      ],
      prBodyTemplate: "{{{table}}}",
      schedule: renovateSchedule,
      separateMajorMinor: false,
      separateMultipleMajor: false,
    };
    new TextFile(this, ".github/renovate.jsonc", {
      marker: false,
      committed: true,
      lines: [`// ${BANNER}`, ...JSON.stringify(renovateConfig, null, 2).split("\n")],
    });
  }

  /**
   * Adds `.github/workflows/<file>`. Each action ref is a `v0.0.0` placeholder unless the existing
   * workflow already pins that action. pinact resolves only the placeholders.
   */
  private addWorkflow(file: string, body: string[]) {
    const workflowPath = `.github/workflows/${file}`;
    const existingPath = path.join(this.outdir, workflowPath);
    const existingContent = fs.existsSync(existingPath) ? fs.readFileSync(existingPath, "utf-8") : "";
    const { lines, newActions } = applyExistingActionRefs(
      body.map((line) =>
        line.replace(
          PINNED_VERSION_PLACEHOLDER_RE,
          (_, indent: string, key: string) =>
            `${indent}${key}: ${new RegExp(`^ +${key}: (\\S+)$`, "m").exec(existingContent)?.[1] ?? PINNED_VERSIONS[key]}`,
        ),
      ),
      readExistingActionRefs(existingContent),
    );
    if (newActions.length > 0) {
      this.newWorkflowActions.set(workflowPath, newActions);
    }
    new TextFile(this, workflowPath, { marker: false, committed: true, lines: [`# ${BANNER}`, "", ...lines] });
  }

  public override postSynthesize() {
    super.postSynthesize();

    if (!isGitRepo(this.outdir)) {
      return;
    }

    // some hooks (e.g. end-of-file-fixer) open every file for writing and fail on projen's readonly ones
    execFileSync("chmod", ["-R", "u+w", this.outdir]);

    // drop projen files these repos don't use. typescript repos get base's own .gitattributes
    const gitattributesPath = path.join(this.outdir, ".gitattributes");
    fs.rmSync(gitattributesPath, { force: true });
    fs.rmSync(path.join(this.outdir, ".projen"), { recursive: true, force: true });
    if (this.stack.includes(Stack.TYPESCRIPT)) {
      fs.writeFileSync(gitattributesPath, `# ${BANNER}\n* text=auto eol=lf\n`);
    }

    const gitignorePath = path.join(this.outdir, ".gitignore");
    const ignores = [
      ...(this.stack.includes(Stack.RUST) ? ["/target/"] : []),
      ...(this.stack.includes(Stack.PYTHON)
        ? [
            "*.egg-info/",
            "*.pyc",
            ".coverage",
            ".mypy_cache/",
            ".pytest_cache/",
            ".ruff_cache/",
            ".tox/",
            ".venv/",
            "/build/",
            "/dist/",
            "__pycache__/",
          ]
        : []),
    ].sort();
    if (ignores.length > 0) {
      fs.rmSync(gitignorePath, { force: true });
      fs.writeFileSync(gitignorePath, [`# ${BANNER}`, ...ignores, ""].join("\n"));
    } else if (this.stack.includes(Stack.FRONTEND)) {
      fs.chmodSync(gitignorePath, 0o644);
      fs.appendFileSync(
        gitignorePath,
        [
          "/.next/",
          "/out/",
          "/coverage",
          ".DS_Store",
          "*.pem",
          "npm-debug.log*",
          ".env*",
          ".vercel",
          "*.tsbuildinfo",
          "next-env.d.ts",
          "",
        ].join("\n"),
      );
    } else if (this.stack.includes(Stack.TYPESCRIPT)) {
      fs.rmSync(gitignorePath, { force: true });
      fs.writeFileSync(
        gitignorePath,
        [
          `# ${BANNER}`,
          "*.log",
          "*.tgz",
          "*.tsbuildinfo",
          ".DS_Store",
          ".jsii",
          "/coverage/",
          "/dist/",
          "/lib/",
          "/test-reports/",
          "node_modules/",
          "",
        ].join("\n"),
      );
    } else {
      // other stacks don't get a managed .gitignore
      fs.rmSync(gitignorePath, { force: true });
    }

    // pyproject.toml (or its template) is otherwise owned by the downstream repo, so only base's tables and keys are managed
    const partiallyManagedFiles: string[] = [];
    const python = this.pythonMinVersion
      ? managedPyproject({
          ...(this.pythonPackaging ? { packaging: this.pythonPackaging } : {}),
          minVersion: this.pythonMinVersion,
          name: this.name,
          license: this.license,
          ...(this.testsDir ? { testsDir: this.testsDir } : {}),
          extraTestsDirs: this.extras?.tests ?? [],
          generatedDirs: this.extras?.generated ?? [],
          ci: this.ci,
          consoleScript: this.consoleScript,
        })
      : undefined;
    const isSql = this.stack.includes(Stack.SQL);
    if (python || isSql) {
      const pyprojectPath = path.join(this.outdir, this.pyprojectPath);
      const existing = fs.existsSync(pyprojectPath) ? fs.readFileSync(pyprojectPath, "utf-8") : "";
      const tables: ManagedTable[] = [...(python?.tables ?? []), ...(isSql ? sqlfluffTables() : [])];
      fs.writeFileSync(
        pyprojectPath,
        mergePyproject(existing, {
          tables,
          ...(python?.tableKeys ? { tableKeys: python.tableKeys } : {}),
          ...(python?.prependedKeys ? { prependedKeys: python.prependedKeys } : {}),
          ...(isSql ? { ownedPrefixes: ["tool.sqlfluff"] } : {}),
        }),
      );
      partiallyManagedFiles.push(this.pyprojectPath);
    }
    if (python && this.consoleScript) {
      execFileSync("uv", ["lock"], { cwd: this.outdir, stdio: "inherit" });
      partiallyManagedFiles.push("uv.lock");
    }

    // `pre-commit run --all-files` skips untracked files, so stage new and renamed managed files.
    // Not `-A`, since propagate-repo.sh's scaffolding, such as package.json and node_modules, is still in outdir.
    const managedFiles = [...this.files.map((file) => file.path), ...partiallyManagedFiles].filter((file) =>
      fs.existsSync(path.join(this.outdir, file)),
    );
    if (managedFiles.length > 0) {
      execFileSync("git", ["add", "--", ...managedFiles], { cwd: this.outdir });
    }

    // pin only actions that this synth added (see addWorkflow). Renovate owns bumps.
    // One task per file, since an action can be new to one workflow and already pinned in another.
    const pinactTasks: (readonly (readonly string[])[])[] = [...this.newWorkflowActions].map(([file, actions]) => [
      ["pinact", "run", "-u", ...actions.flatMap((action) => ["-i", `^${escapeRegExp(action)}$`]), file],
    ]);
    // resolve the `v0.0.0` placeholder revs (see mergeRepos in pre-commit.ts) on new repos only.
    // Then run the hooks on .pre-commit-config.yaml to finish it. For example, sync-typing-deps seeds additional_dependencies.
    const configTask = [
      ...(this.newPreCommitRepoUrls.length > 0
        ? [["pre-commit", "autoupdate", "--freeze", ...this.newPreCommitRepoUrls.flatMap((repo) => ["--repo", repo])]]
        : []),
      ["pre-commit", "run", "--files", ".pre-commit-config.yaml"],
    ];
    runTasksInParallelIgnoringFailure([...pinactTasks, configTask], this.outdir);

    // the first pass can fail because formatters fixed files, so rerun. Stage those fixes first:
    // if the second pass fails and leaves the worktree clean, the failure is real, not formatter churn
    if (!runIgnoringFailure("pre-commit", ["run", "--all-files"], this.outdir)) {
      execFileSync("git", ["add", "-u"], { cwd: this.outdir });
      if (
        !runIgnoringFailure("pre-commit", ["run", "--all-files"], this.outdir) &&
        runIgnoringFailure("git", ["diff", "--quiet"], this.outdir)
      ) {
        throw new Error("pre-commit failed without changing any files");
      }
    }
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isGitRepo(outdir: string): boolean {
  try {
    execFileSync("git", ["-C", outdir, "rev-parse", "--is-inside-work-tree"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function runIgnoringFailure(file: string, args: readonly string[], cwd: string): boolean {
  try {
    execFileSync(file, args, { cwd, stdio: "inherit" });
    return true;
  } catch {
    // formatters exit non-zero on the run that fixes files
    return false;
  }
}

function shQuote(arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

// runs each task as a background job in one `sh -c`. Steps within a task run in order.
// Blocks until every task finishes, since postSynthesize() can't await. Ignores failures.
function runTasksInParallelIgnoringFailure(tasks: readonly (readonly (readonly string[])[])[], cwd: string): void {
  const quote = (command: readonly string[]): string => command.map(shQuote).join(" ");
  const pids = tasks.map((_, i) => `pid${i}`);
  const script = [
    ...tasks.map((task, i) => `{ ${task.map((step) => `${quote(step)} ;`).join(" ")} } & ${pids[i]}=$!`),
    `wait ${pids.map((pid) => `$${pid}`).join(" ")}`,
  ].join("\n");
  runIgnoringFailure("sh", ["-c", script], cwd);
}
