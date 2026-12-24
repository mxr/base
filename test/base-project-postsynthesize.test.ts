import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const realChildProcess = jest.requireActual<typeof import("child_process")>("child_process");
const execFileSyncMock = jest.fn<ReturnType<typeof realChildProcess.execFileSync>, Parameters<typeof realChildProcess.execFileSync>>();

jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execFileSync: (...args: Parameters<typeof realChildProcess.execFileSync>) => execFileSyncMock(...args),
}));

import { BANNER } from "../src/banner";
import { BaseProject } from "../src/base-project";
import { buildPreCommitRepos } from "../src/pre-commit";
import { MANAGED_MARKER } from "../src/pyproject";
import { PythonPackaging, Stack } from "../src/stack";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function outdir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "base-projen-postsynth-"));
}

// pinact and pre-commit run in one `sh -c` script (see
// runTasksInParallelIgnoringFailure in base-project.ts), not as separate
// execFileSync calls, so assert on that script's contents
function shCallScript(mock: jest.Mock): string {
  const call = mock.mock.calls.find(([cmd]) => cmd === "sh");
  return (call?.[1] as string[] | undefined)?.[1] ?? "";
}

describe("BaseProject.postSynthesize with a mocked git/pre-commit binary", () => {
  afterEach(() => {
    execFileSyncMock.mockReset();
  });

  it("cleans up projen scaffolding and runs pre-commit inside a git repo", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      if (Array.isArray(args) && args.includes("autoupdate")) {
        throw new Error("simulated autoupdate failure");
      }
      return "";
    });

    project.synth();

    expect(fs.existsSync(path.join(dir, ".gitignore"))).toBe(false);
    expect(fs.existsSync(path.join(dir, ".gitattributes"))).toBe(false);
    expect(fs.existsSync(path.join(dir, ".projen"))).toBe(false);
    expect(execFileSyncMock).toHaveBeenCalledWith("chmod", ["-R", "u+w", dir]);
    expect(execFileSyncMock).toHaveBeenCalledWith("pre-commit", ["run", "--all-files"], { cwd: dir, stdio: "inherit" });
    // with no existing .pre-commit-config.yaml, every default repo is new, so
    // the `sh -c` script passes all of them to autoupdate --freeze
    const defaultRepoUrls = buildPreCommitRepos([])
      .map((r) => r.repo)
      .filter((repo) => repo !== "local");
    const shScript = shCallScript(execFileSyncMock);
    expect(shScript).toContain("autoupdate");
    for (const repo of defaultRepoUrls) {
      expect(shScript).toContain(repo);
    }
  });

  it.each([
    { name: "replaces biome.json with .biome.jsonc", stack: [], managed: true },
    { name: "keeps an unmanaged biome.json for a javascript stack", stack: [Stack.JAVASCRIPT], managed: false },
  ])("$name", ({ stack, managed }) => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "biome.json"), "{}\n");
    realChildProcess.execFileSync("git", ["add", "biome.json"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack, outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(fs.existsSync(path.join(dir, "biome.json"))).toBe(!managed);
    expect(fs.existsSync(path.join(dir, ".biome.jsonc"))).toBe(managed);
    if (managed) {
      expect(fs.readFileSync(path.join(dir, ".biome.jsonc"), "utf-8").split("\n")[0]).toBe(`// ${BANNER}`);
    }
  });

  it("reruns pre-commit when the first run fails, e.g. from formatter fixes", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [], outdir: dir });

    let preCommitRuns = 0;
    execFileSyncMock.mockImplementation((cmd, args, opts) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir, stdio: opts?.stdio });
      }
      if (cmd === "pre-commit" && ++preCommitRuns === 1) {
        throw new Error("simulated formatter fix");
      }
      return "";
    });

    project.synth();

    const calls = execFileSyncMock.mock.calls.filter(([cmd]) => cmd === "pre-commit");
    expect(calls).toEqual([
      ["pre-commit", ["run", "--all-files"], { cwd: dir, stdio: "inherit" }],
      ["pre-commit", ["run", "--all-files"], { cwd: dir, stdio: "inherit" }],
    ]);
  });

  it.each([
    { name: "throws when the second run fails without changing files", changesFiles: false, throws: true },
    { name: "does not throw when the second run fails but still changes files", changesFiles: true, throws: false },
  ])("$name", ({ changesFiles, throws }) => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "README.md"), "# test\n");
    realChildProcess.execFileSync("git", ["add", "README.md"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [], outdir: dir });

    let preCommitRuns = 0;
    execFileSyncMock.mockImplementation((cmd, args, opts) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir, stdio: opts?.stdio });
      }
      if (cmd === "pre-commit" && args?.[1] === "--all-files") {
        preCommitRuns++;
        if (preCommitRuns === 2 && changesFiles) {
          fs.appendFileSync(path.join(dir, "README.md"), "fixed\n");
        }
        throw new Error("simulated pre-commit failure");
      }
      return "";
    });

    const synth = () => project.synth();
    if (throws) {
      expect(synth).toThrow("pre-commit failed without changing any files");
    } else {
      expect(synth).not.toThrow();
    }
    expect(preCommitRuns).toBe(2);
  });

  it("skips autoupdate when every hook already has a pinned rev", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });

    const existingRepoUrls = buildPreCommitRepos([])
      .map((r) => r.repo)
      .filter((repo) => repo !== "local");
    fs.writeFileSync(
      path.join(dir, ".pre-commit-config.yaml"),
      ["repos:", ...existingRepoUrls.flatMap((repo) => [`- repo: ${repo}`, "  rev: v9.9.9", "  hooks: []"])].join("\n"),
    );

    const project = new BaseProject({ name: "test", stack: [], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(shCallScript(execFileSyncMock)).not.toContain("autoupdate");
    expect(fs.readFileSync(path.join(dir, ".pre-commit-config.yaml"), "utf-8")).toContain("rev: v9.9.9");
  });

  it.each([
    { name: "rust", options: { stack: [Stack.RUST] }, expected: "/target/\n" },
    {
      name: "python",
      options: { stack: [Stack.PYTHON], opt: { python: { minVersion: "3.12" } } },
      expected: "*.egg-info/\n*.pyc\n.coverage\n.mypy_cache/\n.pytest_cache/\n.ruff_cache/\n.tox/\n.venv/\n/build/\n/dist/\n__pycache__/\n",
    },
  ])("writes a standard gitignore for a $name stack, and runs pinact", ({ options, expected }) => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", ...options, outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf-8")).toBe(`# ${BANNER}\n${expected}`);
    expect(shCallScript(execFileSyncMock)).toContain("'pinact' 'run' '-u' '-i' '^actions/checkout$'");
  });

  it("runs pinact for a frontend stack, and excludes Next.js build/env artifacts from .gitignore", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [Stack.FRONTEND], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(shCallScript(execFileSyncMock)).toContain("'pinact' 'run' '-u' '-i' '^actions/checkout$'");
    const gitignore = fs.readFileSync(path.join(dir, ".gitignore"), "utf-8");
    expect(gitignore).toContain("/.next/");
    expect(gitignore).toContain(".env*");
    expect(gitignore).toContain("next-env.d.ts");
  });

  it("runs pinact for a mirror stack", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({
      name: "test",
      stack: [Stack.MIRROR],
      outdir: dir,
      opt: {
        mirror: {
          command: "pre-commit-mirror . --language python --package-name ty --id ty --entry 'ty check' --types python",
        },
      },
    });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(shCallScript(execFileSyncMock)).toContain("'pinact' 'run' '-u' '-i' '^actions/checkout$'");
  });

  it("keeps existing action refs and only pins newly added actions with pinact", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    const sha = "a".repeat(40);
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "main.yml"),
      [
        `- uses: actions/checkout@${sha} # v1.2.3`,
        `- uses: dorny/paths-filter@${sha} # v4.5.6`,
        `- uses: actions-rust-lang/setup-rust-toolchain@${sha} # v2.0.0`,
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "release.yml"),
      [
        `- uses: actions/checkout@${sha} # v1.2.3`,
        `- uses: actions-rust-lang/setup-rust-toolchain@${sha} # v2.0.0`,
        `- uses: rust-lang/crates-io-auth-action@${sha} # v1.0.5`,
      ].join("\n"),
    );
    const project = new BaseProject({ name: "test", stack: [Stack.RUST], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    const main = fs.readFileSync(path.join(dir, ".github", "workflows", "main.yml"), "utf-8");
    expect(main).toContain(`uses: actions/checkout@${sha} # v1.2.3`);
    expect(main).toContain(`uses: dorny/paths-filter@${sha} # v4.5.6`);
    expect(main).toContain("taiki-e/install-action@v0.0.0");
    const script = shCallScript(execFileSyncMock);
    expect(script).toContain("'pinact' 'run' '-u' '-i' '^taiki-e/install-action$' '.github/workflows/main.yml'");
    expect(script).not.toContain("actions/checkout$");
    expect(script).not.toContain("paths-filter");
  });

  it("runs pinact separately per file so an action new to one file is not re-resolved in another", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    const sha = "a".repeat(40);
    fs.writeFileSync(path.join(dir, ".github", "workflows", "main.yml"), `- uses: actions/checkout@${sha} # v1`);
    const project = new BaseProject({ name: "test", stack: [Stack.RUST], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    const script = shCallScript(execFileSyncMock);
    expect(script).toMatch(/'-i' '\^actions\/checkout\$'[^;]*'\.github\/workflows\/release\.yml'/);
    expect(script).not.toContain("'^actions/checkout$' '.github/workflows/main.yml'");
    expect(script).not.toContain("'.github/workflows/main.yml' '.github/workflows/release.yml'");
  });

  it("skips pinact when every action already has an existing ref", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    const sha = "a".repeat(40);
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "main.yml"),
      ["actions/checkout", "dorny/paths-filter", "actions-rust-lang/setup-rust-toolchain", "taiki-e/install-action"]
        .map((a) => `- uses: ${a}@${sha} # v1`)
        .join("\n"),
    );
    fs.writeFileSync(
      path.join(dir, ".github", "workflows", "release.yml"),
      ["actions/checkout", "actions-rust-lang/setup-rust-toolchain", "rust-lang/crates-io-auth-action"]
        .map((a) => `- uses: ${a}@${sha} # v1`)
        .join("\n"),
    );
    const project = new BaseProject({ name: "test", stack: [Stack.RUST], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(shCallScript(execFileSyncMock)).not.toContain("pinact");
  });

  it("skips pinact for a non-rust, non-frontend stack", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(shCallScript(execFileSyncMock)).not.toContain("pinact");
  });

  it("skips pinact for a javascript stack", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [Stack.JAVASCRIPT], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(shCallScript(execFileSyncMock)).not.toContain("pinact");
  });

  it("writes a node .gitignore and a .gitattributes for a typescript stack", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [Stack.TYPESCRIPT], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    const gitignore = fs.readFileSync(path.join(dir, ".gitignore"), "utf-8");
    expect(gitignore).toContain("/lib/\n");
    expect(gitignore).toContain("node_modules/\n");
    expect(fs.readFileSync(path.join(dir, ".gitattributes"), "utf-8")).toBe(`# ${BANNER}\n* text=auto eol=lf\n`);
    expect(shCallScript(execFileSyncMock)).toContain(".github/workflows/main.yml");
  });

  it("does not manage a .gitignore for a javascript stack", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [Stack.JAVASCRIPT], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(fs.existsSync(path.join(dir, ".gitignore"))).toBe(false);
  });

  it("does not manage a .gitignore for a stack with nothing to ignore (e.g. shell-only)", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(fs.existsSync(path.join(dir, ".gitignore"))).toBe(false);
  });

  it("merges sqlfluff config into an existing pyproject.toml for a sql stack", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.writeFileSync(
      path.join(dir, "pyproject.toml"),
      '[project]\nname = "x"\n\n[tool.sqlfluff.layout.type.comma]\nline_position = "trailing"\n',
    );
    const project = new BaseProject({ name: "test", stack: [Stack.SQL], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    const pyproject = fs.readFileSync(path.join(dir, "pyproject.toml"), "utf-8");
    expect(pyproject).toMatch(
      new RegExp(
        `^\\[project\\]\\nname = "x"\\n\\n\\[tool\\.sqlfluff\\.layout\\.type\\.comma\\]  ${MANAGED_MARKER}\\nline_position = "leading"\\n`,
      ),
    );
    expect(pyproject).not.toContain("trailing");
    expect(pyproject).toContain("require_final_semicolon = true");
    const staged = realChildProcess.execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: dir, encoding: "utf-8" });
    expect(staged.split("\n")).toContain("pyproject.toml");
  });

  it("merges python and sqlfluff config into an existing pyproject.toml for a wheel", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.writeFileSync(
      path.join(dir, "pyproject.toml"),
      `[project]\nlicense = "GPL"\nname = "x"\n\n[tool.ruff]  ${MANAGED_MARKER}\ntarget-version = "py39"\n`,
    );
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON, Stack.SQL],
      opt: { python: { minVersion: "3.12", packaging: PythonPackaging.WHEEL } },
      outdir: dir,
    });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    const pyproject = fs.readFileSync(path.join(dir, "pyproject.toml"), "utf-8");
    expect(pyproject).toMatch(
      new RegExp(
        `^\\[project\\]\\nrequires-python = ">=3\\.12"  ${MANAGED_MARKER}\\nlicense-files = .*\\nauthors = .*\\nlicense = "MIT"  ${MANAGED_MARKER}\\nname = "x"\\n\\n\\[project\\.urls\\]`,
      ),
    );
    expect(pyproject).toContain('name = "x"\n');
    expect(pyproject).not.toContain("GPL");
    expect(pyproject).not.toContain("py39");
    expect(pyproject).not.toContain("[tool.ruff]");
    expect(pyproject).toContain(`[tool.sqlfluff.layout.type.comma]  ${MANAGED_MARKER}\n`);
  });

  it.each([
    { name: "locks and stages uv.lock for a console script", consoleScript: true, locked: true },
    { name: "does not lock without a console script", consoleScript: false, locked: false },
  ])("$name", ({ consoleScript, locked }) => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "pyproject.toml"), '[project]\nname = "x"\n');
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: { python: { minVersion: "3.12", consoleScript } },
      outdir: dir,
    });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      if (cmd === "uv") {
        fs.writeFileSync(path.join(dir, "uv.lock"), "version = 1\n");
      }
      return "";
    });

    project.synth();

    const uvLockCalls = execFileSyncMock.mock.calls.filter(([cmd, args]) => cmd === "uv" && (args as string[])[0] === "lock");
    expect(uvLockCalls).toEqual(locked ? [["uv", ["lock"], { cwd: dir, stdio: "inherit" }]] : []);
    const staged = realChildProcess.execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: dir, encoding: "utf-8" });
    expect(staged.split("\n").includes("uv.lock")).toBe(locked);
  });

  it("merges python config into opt.python.pyprojectPath instead of pyproject.toml", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.mkdirSync(path.join(dir, "templates"));
    const template = '[project]\ndependencies = [\n{{#httpx}}\n  "httpx",\n{{/httpx}}\n]\nversion = "{{{packageVersion}}}"\n';
    fs.writeFileSync(path.join(dir, "templates/pyproject.mustache"), template);
    fs.writeFileSync(path.join(dir, "pyproject.toml"), '[project]\nversion = "1.0.0"\n');
    const project = new BaseProject({
      name: "test",
      stack: [Stack.PYTHON],
      opt: {
        python: { minVersion: "3.12", pyprojectPath: "templates/pyproject.mustache", testsDir: "test", extras: { generated: ["gen"] } },
      },
      outdir: dir,
    });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    const merged = fs.readFileSync(path.join(dir, "templates/pyproject.mustache"), "utf-8");
    expect(merged).toMatch(new RegExp(`^${escapeRegExp(template)}\\n\\[tool\\.coverage\\.run\\]  ${MANAGED_MARKER}\\n`));
    expect(merged).toContain(`[tool.ruff]  ${MANAGED_MARKER}\ntarget-version = "py312"\n`);
    expect(merged).toContain(`[[tool.mypy.overrides]]  ${MANAGED_MARKER}\nignore_errors = true\nmodule = ["gen.*"]\n`);
    expect(merged).toContain('module = "test.*"');
    expect(fs.readFileSync(path.join(dir, "pyproject.toml"), "utf-8")).toBe('[project]\nversion = "1.0.0"\n');
    const staged = realChildProcess.execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: dir, encoding: "utf-8" });
    expect(staged.split("\n")).toContain("templates/pyproject.mustache");
  });

  it("writes a pyproject.toml for a sql stack without one", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [Stack.SQL], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(fs.readFileSync(path.join(dir, "pyproject.toml"), "utf-8")).toMatch(
      new RegExp(`^\\[tool\\.sqlfluff\\.layout\\.type\\.comma\\]  ${MANAGED_MARKER}\\n`),
    );
  });

  it("does not write a pyproject.toml for a non-sql stack", () => {
    const dir = outdir();
    realChildProcess.execFileSync("git", ["init", "-q"], { cwd: dir });
    const project = new BaseProject({ name: "test", stack: [Stack.SHELL], outdir: dir });

    execFileSyncMock.mockImplementation((cmd, args) => {
      if (cmd === "git") {
        return realChildProcess.execFileSync(cmd, args as string[], { cwd: dir });
      }
      return "";
    });

    project.synth();

    expect(fs.existsSync(path.join(dir, "pyproject.toml"))).toBe(false);
  });
});
