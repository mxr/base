import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Testing } from "projen";
import { parse } from "yaml";
import { BANNER } from "../src/banner";
import { BaseProject } from "../src/base-project";
import { MirrorEngine, MirrorRegistry, PythonPackaging, RenovateCustomManager, Stack } from "../src/stack";
import {
  LATEST_PYTHON,
  PRE_COMMIT_UV_VERSION,
  PRE_COMMIT_VERSION,
  SHELLCHECK_VERSION,
  STABLE_PYTHON,
  TOX_UV_VERSION,
  TOX_VERSION,
  UV_VERSION,
} from "../src/versions";

// the tox env list a 3.12 wheel runs: every CPython through LATEST_PYTHON, plus pypy312
const PY312_ENVS = JSON.stringify([
  ...Array.from({ length: Number(LATEST_PYTHON.split(".")[1]) - 11 }, (_, i) => `py3${12 + i}`),
  "pypy312",
]).replaceAll(",", ", ");

describe("BaseProject", () => {
  it("uses MIT for a non-frontend stack, and still adds biome.json", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.PYTHON], opt: { python: { minVersion: "3.11" } } });
    const snapshot = Testing.synth(project);
    expect(snapshot["LICENSE"]).toContain("Permission is hereby granted, free of charge");
    expect(snapshot["biome.json"].$schema).toMatch(/^https:\/\/biomejs\.dev\/schemas\/\d+\.\d+\.\d+\/schema\.json$/);
  });

  it("throws without opt.python.minVersion for a python stack", () => {
    expect(() => new BaseProject({ name: "test", stack: [Stack.PYTHON] })).toThrow("Stack.PYTHON requires opt.python.minVersion to be set");
  });

  it("renders default_language_version.python from opt.python.minVersion", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.PYTHON], opt: { python: { minVersion: "3.11" } } });
    const snapshot = Testing.synth(project);
    expect(snapshot[".pre-commit-config.yaml"]).toContain("default_language_version:\n  python: python3.11\n");
  });

  it("uses AGPL-3.0-or-later and adds a frontend-specific biome.json for a frontend stack", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.FRONTEND] });
    const snapshot = Testing.synth(project);
    expect(snapshot["LICENSE"]).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    expect(snapshot["biome.json"].$schema).toMatch(/^https:\/\/biomejs\.dev\/schemas\/\d+\.\d+\.\d+\/schema\.json$/);
    expect(snapshot["biome.json"].css.parser.tailwindDirectives).toBe(true);
    expect(snapshot["biome.json"].linter.rules.style.useImportType.options.style).toBe("separatedType");
  });

  it("uses AGPL-3.0-or-later for a javascript stack, but does not manage biome.json", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.JAVASCRIPT] });
    const snapshot = Testing.synth(project);
    expect(snapshot["LICENSE"]).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    expect(snapshot["biome.json"]).toBeUndefined();
  });

  it("uses MIT and adds a typescript-specific biome.json and renovate rules for a typescript stack", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.TYPESCRIPT] });
    const snapshot = Testing.synth(project);
    expect(snapshot["LICENSE"]).toContain("Permission is hereby granted, free of charge");
    expect(snapshot["biome.json"].files.includes).toContain("!**/src/resources");
    expect(snapshot[".github/renovate.jsonc"].packageRules).toContainEqual({
      enabled: false,
      matchPackageNames: ["typescript"],
      matchUpdateTypes: ["major"],
    });
    expect(snapshot[".github/renovate.jsonc"].packageRules).toContainEqual({ matchDepTypes: ["peerDependencies"], rangeStrategy: "bump" });
  });

  it("writes the mergify and renovate config", () => {
    const project = new BaseProject({ name: "test", stack: [] });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/mergify.yml"]).toContain("renovate[bot]");
    expect(snapshot[".github/mergify.yml"]).toContain("author=mxr-base-sync[bot]");
    expect(snapshot[".github/renovate.jsonc"]).toMatchObject({
      commitMessagePrefix: "[renovate]",
      lockFileMaintenance: { commitMessageAction: "lockfile maintenance", enabled: true, schedule: ["* 22-23 * * 1"] },
      osvVulnerabilityAlerts: true,
      vulnerabilityAlerts: { groupName: "security" },
    });
    expect(snapshot[".github/renovate.jsonc"].packageRules).toContainEqual({
      matchDatasources: ["github-runners"],
      minimumReleaseAgeBehaviour: "timestamp-optional",
    });
  });

  it("appends opt.mergify.extras.rules after base's own", () => {
    const project = new BaseProject({
      name: "test",
      stack: [],
      opt: {
        mergify: {
          extras: { rules: [{ name: "automatic merge for spec updates", conditions: ["author=github-actions[bot]", "title~=^Update"] }] },
        },
      },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/mergify.yml"]).toMatch(
      /author=mxr-base-sync\[bot\]\n {2}actions:\n {4}merge:\n {6}method: squash\n- name: automatic merge for spec updates\n {2}conditions:\n {2}- author=github-actions\[bot\]\n {2}- title~=\^Update\n {2}actions:\n {4}merge:\n {6}method: squash$/,
    );
  });

  it("renders opt.preCommit.exclude as the top-level exclude", () => {
    const project = new BaseProject({ name: "test", stack: [], opt: { preCommit: { exclude: ["gen/.+", "spec\\.yaml"] } } });
    const snapshot = Testing.synth(project);
    expect(snapshot[".pre-commit-config.yaml"]).toContain("exclude: |\n  (?x)^(\n      gen/.+|\n      spec\\.yaml\n  )$\nrepos:\n");
  });

  it("writes rust workflow files only for a rust stack", () => {
    const rust = Testing.synth(new BaseProject({ name: "test", stack: [Stack.RUST] }));
    expect(rust[".github/workflows/main.yml"]).toContain("cargo clippy");
    expect(rust[".github/workflows/release.yml"]).toContain("cargo publish");

    const nonRust = Testing.synth(new BaseProject({ name: "test", stack: [] }));
    expect(nonRust[".github/workflows/main.yml"]).toBeUndefined();
    expect(nonRust[".github/workflows/release.yml"]).toBeUndefined();
  });

  it("writes shared frontend config files for a frontend stack", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.FRONTEND] });
    const snapshot = Testing.synth(project);
    expect(snapshot["tsconfig.json"].compilerOptions.jsx).toBe("react-jsx");
    expect(snapshot["tsconfig.json"].extends).toBe("@tsconfig/strictest/tsconfig.json");
    expect(snapshot["vitest.config.mts"]).toContain("defineConfig");
    expect(snapshot["postcss.config.mjs"]).toContain("@tailwindcss/postcss");
    expect(snapshot["next.config.ts"]).toContain("useTypeScriptCli");
    expect(snapshot["next.config.ts"]).toContain("agentRules: false");
    expect(snapshot["next.config.ts"]).toContain("agentUpgrade: false");
    expect(snapshot["vercel.ts"]).toContain("deploymentEnabled");
    expect(snapshot["vercel.ts"]).toContain('mitigate: {\n        action: "deny",');
    expect(snapshot["vercel.json"]).toBeUndefined();

    const nonFrontend = Testing.synth(new BaseProject({ name: "test", stack: [] }));
    expect(nonFrontend["tsconfig.json"]).toBeUndefined();
    expect(nonFrontend["vercel.ts"]).toBeUndefined();
  });

  it("skips shared frontend config files for a javascript stack", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.JAVASCRIPT] });
    const snapshot = Testing.synth(project);
    expect(snapshot["tsconfig.json"]).toBeUndefined();
    expect(snapshot["vitest.config.mts"]).toBeUndefined();
    expect(snapshot["postcss.config.mjs"]).toBeUndefined();
    expect(snapshot["next.config.ts"]).toBeUndefined();
    expect(snapshot["vercel.ts"]).toBeUndefined();
    expect(snapshot[".github/workflows/main.yml"]).toBeUndefined();
    expect(snapshot[".github/workflows/release.yml"]).toBeUndefined();
  });

  it.each([
    { name: "the default Vercel CLI version for a new repo", existing: undefined, expected: /\n {6}VERCEL_VERSION: \d+\.\d+\.\d+\n/ },
    {
      name: "the existing Vercel CLI version",
      existing: "    env:\n      # renovate: datasource=npm depName=vercel\n      VERCEL_VERSION: 99.1.2\n",
      expected: /\n {6}VERCEL_VERSION: 99\.1\.2\n/,
    },
  ])("writes frontend workflow files with a Vercel deploy pinned to $name", ({ existing, expected }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "base-projen-vercel-"));
    if (existing) {
      fs.mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".github/workflows/release.yml"), existing);
    }
    const snapshot = Testing.synth(new BaseProject({ name: "test", stack: [Stack.FRONTEND], outdir: dir }));
    expect(snapshot[".github/workflows/main.yml"]).toContain("npm run test:coverage");
    const release = snapshot[".github/workflows/release.yml"];
    expect(release).toMatch(expected);
    expect(release.match(/VERCEL_VERSION: /g)).toHaveLength(1);
    expect(release).toContain('npx --yes "vercel@$VERCEL_VERSION" deploy --prebuilt --prod');
    expect(snapshot[".github/renovate.jsonc"].extends).toContain("customManagers:githubActionsVersions");
  });

  it("includes actionlint and zizmor pre-commit hooks for a frontend stack", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.FRONTEND] });
    const snapshot = Testing.synth(project);
    expect(snapshot[".pre-commit-config.yaml"]).toContain("actionlint");
    expect(snapshot[".pre-commit-config.yaml"]).toContain("zizmor");
  });

  it.each([
    { name: "github-actions", stack: [Stack.GITHUB_ACTIONS], expected: true },
    { name: "rust (implies github-actions)", stack: [Stack.RUST], expected: true },
    { name: "shell (implies github-actions)", stack: [Stack.SHELL], expected: true },
    { name: "toml", stack: [Stack.TOML], expected: false },
  ])("writes .github/actionlint.yml only when github actions is in the stack: $name", ({ stack, expected }) => {
    const snapshot = Testing.synth(new BaseProject({ name: "test", stack }));
    if (expected) {
      expect(snapshot[".github/actionlint.yml"]).toContain("self-hosted-runner:\n  labels:\n  - ubuntu-26.04");
      expect(snapshot[".github/actionlint.yml"]).toContain('- reusable workflow call "\\$/.+" at "uses" is not following the format');
      expect(snapshot[".github/actionlint.yml"]).toContain('- specifying action "\\$/.+" in invalid format because ref is missing');
    } else {
      expect(snapshot[".github/actionlint.yml"]).toBeUndefined();
    }
  });

  it("writes a pre-commit config", () => {
    const project = new BaseProject({ name: "test", stack: [] });
    const snapshot = Testing.synth(project);
    expect(snapshot[".pre-commit-config.yaml"]).toContain("repos:");
  });

  it.each([
    { name: "the default rust toolchain for a new repo", existing: undefined, expected: /^ {8}toolchain: \d+\.\d+\.\d+$/gm },
    { name: "the existing rust toolchain", existing: "      with:\n        toolchain: 9.8.7\n", expected: /^ {8}toolchain: 9\.8\.7$/gm },
  ])("writes rust workflow files with $name", ({ existing, expected }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "base-projen-rust-"));
    if (existing) {
      fs.mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".github/workflows/main.yml"), existing);
      fs.writeFileSync(path.join(dir, ".github/workflows/release.yml"), existing);
    }
    const snapshot = Testing.synth(new BaseProject({ name: "test", stack: [Stack.RUST], outdir: dir }));
    expect(snapshot[".github/workflows/main.yml"].match(expected)).toHaveLength(2);
    expect(snapshot[".github/workflows/release.yml"].match(expected)).toHaveLength(1);
  });

  it.each([
    { name: "the default bats version for a new repo", existing: undefined, expected: /^ {6}BATS_VERSION: \d+\.\d+\.\d+$/gm },
    { name: "the existing bats version", existing: "    env:\n      BATS_VERSION: 9.8.7\n", expected: /^ {6}BATS_VERSION: 9\.8\.7$/gm },
  ])("writes the bats job with $name", ({ existing, expected }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "base-projen-bats-"));
    if (existing) {
      fs.mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".github/workflows/main.yml"), existing);
    }
    const snapshot = Testing.synth(new BaseProject({ name: "test", stack: [Stack.SHELL], outdir: dir }));
    expect(snapshot[".github/workflows/main.yml"].match(expected)).toHaveLength(1);
    expect(snapshot[".github/renovate.jsonc"].extends).toContain("customManagers:githubActionsVersions");
  });

  it("writes a ci.skip block for a rust stack, and skips it otherwise", () => {
    const rust = Testing.synth(new BaseProject({ name: "test", stack: [Stack.RUST] }));
    expect(rust[".pre-commit-config.yaml"]).toContain("ci:\n  skip: [clippy] # runs via GHA to avoid keeping deps in-sync here\n");

    const nonRust = Testing.synth(new BaseProject({ name: "test", stack: [] }));
    expect(nonRust[".pre-commit-config.yaml"]).not.toContain("ci:");
  });

  it("adds a renovate custom manager for the windows runner for a python stack only", () => {
    const python = Testing.synth(
      new BaseProject({ name: "test", stack: [Stack.PYTHON], opt: { python: { minVersion: "3.14", packaging: PythonPackaging.WHEEL } } }),
    );
    const [manager] = python[".github/renovate.jsonc"].customManagers;
    expect(manager).toMatchObject({ datasourceTemplate: "github-runners", versioningTemplate: "docker" });
    const match = new RegExp(manager.matchStrings[0]).exec(python[".github/workflows/main.yml"]);
    expect(match?.groups).toEqual({ depName: "windows", currentValue: "2025" });

    const nonPython = Testing.synth(new BaseProject({ name: "test", stack: [] }));
    expect(nonPython[".github/renovate.jsonc"].customManagers).toBeUndefined();
  });

  it("adds a renovate custom manager for annotated constants with opt.python.customManagers", () => {
    const opt = { python: { minVersion: "3.14", customManagers: true } };
    const python = Testing.synth(new BaseProject({ name: "test", stack: [Stack.PYTHON], opt }));
    const manager = python[".github/renovate.jsonc"].customManagers.find(
      (m: { managerFilePatterns: string[] }) => m.managerFilePatterns[0] === "/\\.py$/",
    );
    expect(manager).toBeDefined();
    const source = '# Pin an LTS release.\n# renovate: datasource=node-version depName=node\nNODE_VERSION = "24.20.0"\n';
    const match = new RegExp(manager.matchStrings[0]).exec(source);
    expect(match?.groups).toEqual({
      datasource: "node-version",
      depName: "node",
      versioning: undefined,
      extractVersion: undefined,
      currentValue: "24.20.0",
    });

    const off = Testing.synth(new BaseProject({ name: "test", stack: [Stack.PYTHON], opt: { python: { minVersion: "3.14" } } }));
    expect(off[".github/renovate.jsonc"].customManagers).toHaveLength(3);
  });

  it.each([
    { name: "the default tool versions for a new repo", existing: undefined, uv: UV_VERSION, tox: TOX_VERSION },
    { name: "the existing tool versions", existing: "      uv-version: 9.8.7\n      tox-version: 6.5.4\n", uv: "9.8.7", tox: "6.5.4" },
  ])("passes mxr/workflows $name that renovate bumps", ({ existing, uv, tox }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "base-projen-tool-versions-"));
    if (existing) {
      fs.mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".github/workflows/main.yml"), existing);
      fs.writeFileSync(path.join(dir, ".github/workflows/typing.yml"), existing);
    }
    const opt = { python: { minVersion: "3.14", packaging: PythonPackaging.WHEEL, runTypeChecksInGithubActions: true } };
    const snapshot = Testing.synth(new BaseProject({ name: "test", stack: [Stack.PYTHON], opt, outdir: dir }));
    const manager = snapshot[".github/renovate.jsonc"].customManagers.find((m: { managerFilePatterns: string[] }) =>
      m.managerFilePatterns[0]?.includes("typing"),
    );
    const bumps = (file: string) =>
      [...snapshot[file].matchAll(new RegExp(manager.matchStrings[0], "g"))].map((match) => [
        match.groups?.depName,
        match.groups?.currentValue,
      ]);
    const toxJob = [
      ["uv", uv],
      ["tox", tox],
      ["tox-uv", TOX_UV_VERSION],
    ];
    // the linux and windows jobs
    expect(bumps(".github/workflows/main.yml")).toEqual([...toxJob, ...toxJob]);
    expect(bumps(".github/workflows/typing.yml")).toEqual([
      ["uv", uv],
      ["pre-commit", PRE_COMMIT_VERSION],
      ["pre-commit-uv", PRE_COMMIT_UV_VERSION],
    ]);
  });

  it.each([
    { name: "the default shellcheck version for a new repo", existing: undefined, expected: SHELLCHECK_VERSION },
    {
      name: "the existing shellcheck version",
      existing:
        "repos:\n- repo: https://github.com/rhysd/actionlint\n  rev: v1.0.0\n  hooks:\n  - id: actionlint\n    additional_dependencies: [github.com/wasilibs/go-shellcheck/cmd/shellcheck@v9.8.7]\n",
      expected: "v9.8.7",
    },
    {
      name: "the default shellcheck version over an unpinned @latest",
      existing:
        "repos:\n- repo: https://github.com/rhysd/actionlint\n  rev: v1.0.0\n  hooks:\n  - id: actionlint\n    additional_dependencies: [github.com/wasilibs/go-shellcheck/cmd/shellcheck@latest]\n",
      expected: SHELLCHECK_VERSION,
    },
  ])("pins the actionlint hook's shellcheck to $name, which renovate bumps", ({ existing, expected }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "base-projen-shellcheck-"));
    if (existing) {
      fs.writeFileSync(path.join(dir, ".pre-commit-config.yaml"), existing);
    }
    const snapshot = Testing.synth(new BaseProject({ name: "test", stack: [Stack.GITHUB_ACTIONS], outdir: dir }));
    const manager = snapshot[".github/renovate.jsonc"].customManagers.find(
      (m: { datasourceTemplate?: string }) => m.datasourceTemplate === "go",
    );
    expect(manager).toMatchObject({
      managerFilePatterns: ["/^\\.pre-commit-config\\.yaml$/"],
      depNameTemplate: "github.com/wasilibs/go-shellcheck",
    });
    const matches = [...snapshot[".pre-commit-config.yaml"].matchAll(new RegExp(manager.matchStrings[0], "g"))];
    expect(matches.map((match) => match.groups?.currentValue)).toEqual([expected]);

    const nonGithubActions = Testing.synth(new BaseProject({ name: "test", stack: [Stack.TOML] }));
    expect(nonGithubActions[".github/renovate.jsonc"].customManagers).toBeUndefined();
  });

  // customManagers:githubActionsVersions from renovate's presets
  const GITHUB_ACTIONS_VERSIONS_RE =
    /# renovate: datasource=(?<datasource>[a-zA-Z0-9-._]+?) depName=(?<depName>[^\s]+?)(?: (?:packageName)=(?<packageName>[^\s]+?))?(?: versioning=(?<versioning>[^\s]+?))?(?: extractVersion=(?<extractVersion>[^\s]+?))?\s+[A-Za-z0-9_]+?_VERSION\s*:\s*["']?(?<currentValue>.+?)["']?\s/g;

  it.each([
    {
      name: "a wheel's build",
      project: () =>
        new BaseProject({ name: "test", stack: [Stack.PYTHON], opt: { python: { minVersion: "3.14", packaging: PythonPackaging.WHEEL } } }),
      file: ".github/workflows/release.yml",
      depName: "build",
    },
    {
      name: "a mirror's pre-commit-mirror-maker",
      project: () => new BaseProject({ name: "test", stack: [Stack.MIRROR], opt: { mirror: { command: "pre-commit-mirror ." } } }),
      file: ".github/workflows/main.yml",
      depName: "pre-commit-mirror-maker",
    },
  ])("renovate bumps $name pin", ({ project, file, depName }) => {
    const snapshot = Testing.synth(project());
    expect(snapshot[".github/renovate.jsonc"].extends).toContain("customManagers:githubActionsVersions");
    const matches = [...snapshot[file].matchAll(GITHUB_ACTIONS_VERSIONS_RE)].map((match) => match.groups);
    expect(matches).toEqual([
      expect.objectContaining({ datasource: "pypi", depName, currentValue: expect.stringMatching(/^\d+\.\d+\.\d+$/) }),
    ]);
  });

  it("renovate bumps base's own pinact pin", () => {
    const workflow = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "propagate-update.yml"), "utf-8");
    const depNames = [...workflow.matchAll(GITHUB_ACTIONS_VERSIONS_RE)].map((match) => match.groups?.depName);
    expect(depNames).toContain("suzuki-shunsuke/pinact");
  });

  it("adds a renovate custom manager for annotated constants for a typescript stack only", () => {
    const typescript = Testing.synth(new BaseProject({ name: "test", stack: [Stack.TYPESCRIPT] }));
    const manager = typescript[".github/renovate.jsonc"].customManagers.find(
      (m: { managerFilePatterns: string[] }) => m.managerFilePatterns[0] === "/^src/.+\\.ts$/",
    );
    expect(manager).toBeDefined();
    const versions = fs.readFileSync(path.join(__dirname, "..", "src", "versions.ts"), "utf-8");
    const matches = [...versions.matchAll(new RegExp(manager.matchStrings[0], "g"))].map((match) => match.groups);
    expect(matches).toHaveLength(versions.match(/^\/\/ renovate: /gm)?.length ?? 0);
    expect(matches).toEqual(
      expect.arrayContaining([
        {
          datasource: "github-tags",
          depName: "python/cpython",
          versioning: undefined,
          extractVersion: "^v(?<version>\\d+\\.\\d+)\\.0b1$",
          currentValue: expect.stringMatching(/^3\.\d+$/),
        },
        { datasource: "python-version", depName: "python", versioning: undefined, extractVersion: undefined, currentValue: STABLE_PYTHON },
      ]),
    );

    const nonTypescript = Testing.synth(new BaseProject({ name: "test", stack: [] }));
    expect(nonTypescript[".github/renovate.jsonc"].customManagers).toBeUndefined();
  });

  it.each([
    { stack: [Stack.FRONTEND], npmrc: "allow-remote=all" },
    { stack: [Stack.TYPESCRIPT], npmrc: "allow-remote=all" },
    { stack: [Stack.JAVASCRIPT], npmrc: undefined },
    { stack: [], npmrc: undefined },
  ])("renders renovate npmrc $npmrc for stack $stack", ({ stack, npmrc }) => {
    const snapshot = Testing.synth(new BaseProject({ name: "test", stack }));
    expect(snapshot[".github/renovate.jsonc"].npmrc).toEqual(npmrc);
  });
});

describe("BaseProject github-actions stack", () => {
  it.each([
    {
      name: "without opt",
      stack: [Stack.GITHUB_ACTIONS],
      customManagers: undefined,
      extends: ["config:recommended", ":disableDependencyDashboard"],
    },
    {
      name: "with github-actions-versions",
      stack: [Stack.GITHUB_ACTIONS],
      customManagers: [RenovateCustomManager.GITHUB_ACTIONS_VERSIONS],
      extends: ["config:recommended", ":disableDependencyDashboard", "customManagers:githubActionsVersions"],
    },
    {
      name: "with github-actions-versions and a frontend stack, once",
      stack: [Stack.GITHUB_ACTIONS, Stack.FRONTEND],
      customManagers: [RenovateCustomManager.GITHUB_ACTIONS_VERSIONS],
      extends: ["config:recommended", ":disableDependencyDashboard", "customManagers:githubActionsVersions"],
    },
  ])("renders renovate extends $name", ({ stack, customManagers, extends: expected }) => {
    const project = new BaseProject({ name: "test", stack, opt: { githubActions: { customManagers } } });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/renovate.jsonc"].extends).toEqual(expected);
  });

  it("throws with opt.githubActions.customManagers without a github-actions stack", () => {
    expect(
      () =>
        new BaseProject({
          name: "test",
          stack: [],
          opt: { githubActions: { customManagers: [RenovateCustomManager.GITHUB_ACTIONS_VERSIONS] } },
        }),
    ).toThrow("opt.githubActions requires Stack.GITHUB_ACTIONS");
  });

  it.each([
    { name: "shell only", stack: [Stack.SHELL], otherJob: undefined },
    { name: "shell and typescript", stack: [Stack.SHELL, Stack.TYPESCRIPT], otherJob: "    - name: Package\n" },
    { name: "shell and rust", stack: [Stack.SHELL, Stack.RUST], otherJob: "  test-real:\n" },
  ])("adds a bats job to main.yml: $name", ({ stack, otherJob }) => {
    const main = Testing.synth(new BaseProject({ name: "test", stack }))[".github/workflows/main.yml"];
    expect(main).toContain("\n  bats:\n    runs-on: ubuntu-26.04\n");
    expect(main).toContain("    - run: git ls-files -z '*.bats' | xargs -0 bats");
    expect(main).toContain(
      "        bats-version: ${{ env.BATS_VERSION }}\n        support-install: false\n        assert-install: false\n        detik-install: false\n        file-install: false\n",
    );
    if (otherJob) {
      expect(main).toContain(otherJob);
    }
    expect(parse(main).jobs.bats.steps).toHaveLength(4);
  });

  it.each([
    { stack: [Stack.GITHUB_ACTIONS], expected: undefined },
    { stack: [Stack.TYPESCRIPT], expected: "run: npm run package" },
  ])("renders main.yml without bats for $stack", ({ stack, expected }) => {
    const main = Testing.synth(new BaseProject({ name: "test", stack }))[".github/workflows/main.yml"];
    if (expected) {
      expect(main).toContain(expected);
      expect(main).not.toContain("bats");
    } else {
      expect(main).toBeUndefined();
    }
  });
});

describe("BaseProject openapi stack", () => {
  it("throws without opt.openapi", () => {
    expect(() => new BaseProject({ name: "test", stack: [Stack.OPENAPI] })).toThrow("Stack.OPENAPI requires opt.openapi to be set");
  });

  it("renders always-run validate and generate hooks", () => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.OPENAPI],
      opt: { openapi: { spec: "config/spec.yaml", generateArgs: ["-g", "python", "-o", "."] } },
    });
    expect(Testing.synth(project)[".pre-commit-config.yaml"]).toContain(
      [
        "- repo: https://github.com/mxr/openapi-generator-pre-commit",
        "  rev: v0.0.0",
        "  hooks:",
        "  - id: openapi-generator",
        "    name: openapi-generator validate",
        "    args: [validate, -i, config/spec.yaml]",
        "    always_run: true",
        "  - id: openapi-generator",
        "    name: openapi-generator generate",
        "    args: [generate, -i, config/spec.yaml, -g, python, -o, .]",
        "    always_run: true",
      ].join("\n"),
    );
  });
});

describe("BaseProject mirror stack", () => {
  const mirror = {
    command: "pre-commit-mirror . --language python --package-name ty --id ty --entry 'ty check' --types python",
  };

  it("throws without opt.mirror", () => {
    expect(() => new BaseProject({ name: "test", stack: [Stack.MIRROR] })).toThrow("Stack.MIRROR requires opt.mirror to be set");
  });

  it("renders the workflow with a pinned install", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.MIRROR], opt: { mirror } });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/main.yml"]).toMatch(/^ {6}MIRROR_MAKER_VERSION: \d+\.\d+\.\d+$/m);
    expect(snapshot[".github/workflows/main.yml"]).toContain('run: pip install "pre-commit-mirror-maker==$MIRROR_MAKER_VERSION"');
    expect(snapshot[".github/renovate.jsonc"].extends).toContain("customManagers:githubActionsVersions");
    expect(snapshot[".github/workflows/main.yml"]).toContain("pre-commit-mirror . --language python");
    expect(snapshot[".github/workflows/main.yml"]).toContain("workflow_dispatch: {}");
    expect(snapshot[".github/workflows/main.yml"]).toContain(`python-version: '${STABLE_PYTHON}'`);
  });

  it("indents continuation lines of a multi-line command", () => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.MIRROR],
      opt: {
        mirror: {
          command: "pre-commit-mirror . \\\n--language python \\\n--id ty",
        },
      },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/main.yml"]).toContain(
      "        pre-commit-mirror . \\\n          --language python \\\n          --id ty",
    );
  });

  it("does not treat $-patterns in the command as replacement specials", () => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.MIRROR],
      opt: {
        mirror: {
          command: "pre-commit-mirror . --files-regex '(^|/)(openapi|.*[.](json|ya?ml))$'",
        },
      },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/main.yml"]).toContain("pre-commit-mirror . --files-regex '(^|/)(openapi|.*[.](json|ya?ml))$'");
  });

  it("includes actionlint and zizmor pre-commit hooks for a mirror stack", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.MIRROR], opt: { mirror } });
    const snapshot = Testing.synth(project);
    expect(snapshot[".pre-commit-config.yaml"]).toContain("actionlint");
    expect(snapshot[".pre-commit-config.yaml"]).toContain("zizmor");
  });

  it("throws without opt.mirror.command for pre-commit-mirror-maker", () => {
    expect(() => new BaseProject({ name: "test", stack: [Stack.MIRROR], opt: { mirror: {} } })).toThrow(
      "MirrorEngine.PRE_COMMIT_MIRROR_MAKER requires opt.mirror.command to be set",
    );
  });
});

describe("BaseProject mirror stack with the lockstep engine", () => {
  const python = { minVersion: "3.11" };
  const lockstep = {
    engine: MirrorEngine.LOCKSTEP,
    package: "pyright",
    registry: MirrorRegistry.NPM,
    versionFile: "pyright_pre_commit/__init__.py",
  };

  it.each([
    {
      name: "package",
      mirror: { ...lockstep, package: undefined },
      stack: [Stack.MIRROR, Stack.PYTHON],
      error: "MirrorEngine.LOCKSTEP requires opt.mirror.package",
    },
    { name: "Stack.PYTHON", mirror: lockstep, stack: [Stack.MIRROR], error: "MirrorEngine.LOCKSTEP requires Stack.PYTHON" },
  ])("throws without $name", ({ mirror, stack, error }) => {
    expect(() => new BaseProject({ name: "test", stack, opt: { mirror, python } })).toThrow(error);
  });

  it.each([
    { registry: MirrorRegistry.NPM, latest: 'latest="$(curl -sSf https://registry.npmjs.org/pyright/latest | jq -r .version)"' },
    { registry: MirrorRegistry.PYPI, latest: 'latest="$(curl -sSf https://pypi.org/pypi/pyright/json | jq -r .info.version)"' },
  ])("renders bump.yml for $registry", ({ registry, latest }) => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.MIRROR, Stack.PYTHON],
      opt: { mirror: { ...lockstep, registry }, python },
    });
    const bump = Testing.synth(project)[".github/workflows/bump.yml"];
    expect(bump).toContain(latest);
    expect(bump).toContain(`current="$(grep -oP '^__version__ = "\\K[^"]+' pyright_pre_commit/__init__.py)"`);
    expect(bump).toContain('git commit pyright_pre_commit/__init__.py -m "pyright $LATEST"');
    expect(bump).toContain("GH_TOKEN: ${{ secrets.MIRROR_PUSH_TOKEN }}");
  });

  it("keeps the tox main.yml, adds the try-repo helper, and skips mirror-maker config", () => {
    const project = new BaseProject({ name: "test", stack: [Stack.MIRROR, Stack.PYTHON], opt: { mirror: lockstep, python } });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/main.yml"]).toContain("tox-uv.yml");
    expect(snapshot[".github/workflows/main.yml"]).not.toContain("pre-commit-mirror-maker");
    expect(snapshot[".github/renovate.jsonc"].extends).not.toContain("customManagers:githubActionsVersions");
    expect(snapshot[".pre-commit-config.yaml"]).not.toContain(".pre-commit-hooks");
    expect(snapshot["testing/__init__.py"]).toBe(`# ${BANNER}`);
    expect(snapshot["testing/try_repo.py"]).toContain(
      "def try_repo(\n    hook_id: str, files: dict[str, str], tmp_path: Path\n) -> subprocess.CompletedProcess[str]:",
    );
  });
});

describe("BaseProject.postSynthesize", () => {
  it("skips pre-commit and cleanup entirely outside a git repo", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "base-projen-postsynth-"));
    const project = new BaseProject({ name: "test", stack: [], outdir: dir });
    project.synth();
    expect(fs.existsSync(path.join(dir, ".gitignore"))).toBe(true);
  });
});

describe("BaseProject python packaging", () => {
  it("tests but doesn't release without opt.python.packaging", () => {
    const snapshot = Testing.synth(new BaseProject({ name: "test", stack: [Stack.PYTHON], opt: { python: { minVersion: "3.12" } } }));
    expect(snapshot[".github/workflows/main.yml"]).toContain(`env: '${PY312_ENVS}'`);
    expect(snapshot[".github/workflows/main.yml"]).toContain("main-win-real:");
    expect(snapshot[".github/workflows/release.yml"]).toBeUndefined();
    expect(snapshot[".github/workflows/validate-home-assistant.yml"]).toBeUndefined();
  });

  it("skips main.yml with opt.python.ci off", () => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: { python: { minVersion: "3.12", packaging: PythonPackaging.WHEEL, ci: false } },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/main.yml"]).toBeUndefined();
    expect(snapshot[".github/workflows/release.yml"]).toContain("uses: pypa/gh-action-pypi-publish@v0.0.0");
  });

  it("leaves release.yml to the repo with opt.python.customRelease on", () => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: { python: { minVersion: "3.12", packaging: PythonPackaging.WHEEL, customRelease: true } },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/main.yml"]).toContain("main-win-real:");
    expect(snapshot[".github/workflows/release.yml"]).toBeUndefined();
  });

  it("tests and publishes a wheel to PyPI", () => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: { python: { minVersion: "3.12", packaging: PythonPackaging.WHEEL } },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/main.yml"]).toContain(`env: '${PY312_ENVS}'`);
    expect(snapshot[".github/workflows/release.yml"]).toContain(`python-version: '${STABLE_PYTHON}'`);
    expect(snapshot[".github/workflows/release.yml"]).toMatch(/^ {8}BUILD_VERSION: \d+\.\d+\.\d+$/m);
    expect(snapshot[".github/workflows/release.yml"]).toContain('run: python -m pip install "build==$BUILD_VERSION"');
    expect(snapshot[".github/renovate.jsonc"].extends).toContain("customManagers:githubActionsVersions");
    expect(snapshot[".github/workflows/release.yml"]).toContain("uses: pypa/gh-action-pypi-publish@v0.0.0");
    expect(snapshot[".github/workflows/release.yml"]).toContain(
      'gh release create "$GITHUB_REF_NAME" dist/* --verify-tag --generate-notes --prerelease="$prerelease"',
    );
    expect(snapshot[".github/workflows/validate-home-assistant.yml"]).toBeUndefined();
  });

  it("releases a home assistant integration through GitHub", () => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: { python: { packaging: PythonPackaging.HOME_ASSISTANT } },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/main.yml"]).toContain(`env: '["py314"]'`);
    expect(snapshot[".pre-commit-config.yaml"]).toContain("default_language_version:\n  python: python3.14\n");
    expect(snapshot[".github/workflows/release.yml"]).toContain(
      'gh release create "$GITHUB_REF_NAME" --verify-tag --generate-notes --prerelease="$prerelease"',
    );
    expect(snapshot[".github/workflows/validate-home-assistant.yml"]).toContain("hassfest-real:");
    expect(snapshot[".github/renovate.jsonc"].packageRules).toContainEqual({
      matchDepNames: ["ghcr.io/home-assistant/hassfest"],
      minimumReleaseAgeBehaviour: "timestamp-optional",
    });
  });

  it.each([
    { tag: "v2.0.0", prerelease: "false" },
    { tag: "v2.0.0rc1", prerelease: "true" },
    { tag: "v2.0.0-rc.1", prerelease: "true" },
  ])("releases $tag with --prerelease=$prerelease", ({ tag, prerelease }) => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: { python: { packaging: PythonPackaging.HOME_ASSISTANT } },
    });
    const release = parse(Testing.synth(project)[".github/workflows/release.yml"]);
    const step = release.jobs.release.steps.find((s: { name?: string }) => s.name === "Create GitHub release");
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "gh-stub-"));
    fs.writeFileSync(path.join(bin, "gh"), '#!/bin/sh\necho "$@"\n', { mode: 0o755 });
    const out = execFileSync("bash", ["-c", step.run], {
      env: { ...process.env, GITHUB_REF_NAME: tag, PATH: `${bin}:${process.env.PATH}` },
    }).toString();
    expect(out.trim()).toBe(`release create ${tag} --verify-tag --generate-notes --prerelease=${prerelease}`);
  });

  it.each([
    {
      name: "keeps an existing hassfest pin",
      existing: "    - uses: docker://ghcr.io/home-assistant/hassfest:2027.1.0@sha256:abc\n",
      expected: "ghcr.io/home-assistant/hassfest:2027.1.0@sha256:abc",
    },
    {
      name: "pins hassfest without an existing workflow",
      existing: undefined,
      expected: "ghcr.io/home-assistant/hassfest:2026.10.1@sha256:4b1adfb1e0a37710af0390708eb8000230b80b2193ccffbeed0a901fa9765181",
    },
  ])("$name", ({ existing, expected }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "base-projen-hassfest-"));
    if (existing) {
      fs.mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".github/workflows/validate-home-assistant.yml"), existing);
    }
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      outdir: dir,
      opt: { python: { packaging: PythonPackaging.HOME_ASSISTANT } },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/validate-home-assistant.yml"]).toContain(`    - uses: docker://${expected}\n`);
  });

  it.each([
    { name: "a wheel", packaging: PythonPackaging.WHEEL },
    { name: "no packaging", packaging: undefined },
  ])("runs type checks in GHA instead of pre-commit.ci for $name", ({ packaging }) => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: { python: { minVersion: "3.14", runTypeChecksInGithubActions: true, ...(packaging ? { packaging } : {}) } },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".pre-commit-config.yaml"]).toContain(
      "ci:\n  skip: [mypy, pyrefly-check, pyright, ty, zuban] # venv is too big; runs with github action instead\n",
    );
    expect(snapshot[".github/workflows/typing.yml"]).toContain("typing-real:");
  });

  it("keeps type checks on pre-commit.ci by default", () => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: { python: { minVersion: "3.14", packaging: PythonPackaging.WHEEL } },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".pre-commit-config.yaml"]).not.toContain("ci:");
    expect(snapshot[".github/workflows/typing.yml"]).toBeUndefined();
  });

  it("pins generated python workflows to the ubuntu-26.04 runner", () => {
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: { python: { minVersion: "3.14", packaging: PythonPackaging.WHEEL } },
    });
    const snapshot = Testing.synth(project);
    expect(snapshot[".github/workflows/main.yml"]).toContain("runs-on: ubuntu-26.04");
    expect(snapshot[".github/workflows/main.yml"]).not.toContain("ubuntu-latest");
    expect(snapshot[".github/workflows/release.yml"]).toContain("runs-on: ubuntu-26.04");
  });

  it("throws when home assistant packaging sets opt.python.minVersion", () => {
    expect(
      () =>
        new BaseProject({
          name: "test",
          stack: [Stack.PYTHON],
          opt: { python: { minVersion: "3.14", packaging: PythonPackaging.HOME_ASSISTANT } },
        }),
    ).toThrow("PythonPackaging.HOME_ASSISTANT always uses python 3.14; omit opt.python.minVersion");
  });
});
