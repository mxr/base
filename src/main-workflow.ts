import * as fs from "node:fs";
import * as path from "node:path";
import { pythonMainWorkflow } from "./python";
import { Stack } from "./stack";
import { STABLE_PYTHON } from "./versions";
import { RUNNER } from "./workflow-actions";
import type { PythonPackaging } from "./stack";

export function readResource(name: string): string {
  return fs.readFileSync(path.join(__dirname, "resources", name), "utf-8");
}

export interface MainWorkflowOptions {
  readonly stack: Stack[];
  /**
   * Set when the repo runs tox in CI.
   */
  readonly python?: { readonly envs: string[]; readonly packaging?: PythonPackaging };
  readonly mirror?: { readonly command: string };
}

const HEADER = `name: main

on:
  pull_request:
  push:
    branches: [main]

permissions: {}

concurrency:
  group: main-\${{ github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}

jobs:`;

const BATS_JOB = `  bats:
    runs-on: ${RUNNER}
    timeout-minutes: 10
    env:
      # renovate: datasource=github-releases depName=bats-core/bats-core extractVersion=^v(?<version>.+)$
      BATS_VERSION: 0.0.0
      # renovate: datasource=deb depName=zsh
      ZSH_VERSION: 0.0.0
    steps:
    - uses: actions/checkout@v0.0.0
      with:
        persist-credentials: false
    - uses: bats-core/bats-action@v0.0.0
      with:
        bats-version: \${{ env.BATS_VERSION }}
        support-install: false
        assert-install: false
        detik-install: false
        file-install: false
    - run: sudo apt-get update && sudo apt-get install -y "zsh=$ZSH_VERSION"
    - run: git ls-files -z '*.bats' | xargs -0 bats
      shell: bash`;

function mirrorMainWorkflow({ command }: { readonly command: string }): string {
  const commandLines = command
    .trim()
    .split("\n")
    .map((line, i) => (i === 0 ? line.trim() : `          ${line.trim()}`))
    .join("\n");
  return readResource("mirror/main.yml.tpl")
    .replace("{{PYTHON}}", STABLE_PYTHON)
    .replace("{{COMMAND}}", () => commandLines);
}

function stackMainWorkflow(options: MainWorkflowOptions): string | undefined {
  const { stack } = options;
  if (stack.includes(Stack.RUST)) {
    return readResource("rust/main.yml");
  }
  if (options.python) {
    return pythonMainWorkflow({ ...options.python, stack }).join("\n");
  }
  if (options.mirror) {
    return mirrorMainWorkflow(options.mirror);
  }
  if (stack.includes(Stack.FRONTEND)) {
    return readResource("frontend/main.yml");
  }
  if (stack.includes(Stack.TYPESCRIPT)) {
    return readResource("typescript/main.yml");
  }
  return undefined;
}

/**
 * `.github/workflows/main.yml` for the repo's stacks, or `undefined` when none
 * of them runs CI. Each workflow ends with its `jobs:` block, so a shell stack
 * appends a job that runs every tracked bats file.
 */
export function mainWorkflow(options: MainWorkflowOptions): string[] | undefined {
  const body = stackMainWorkflow(options)?.trimEnd();
  if (!options.stack.includes(Stack.SHELL)) {
    return body?.split("\n");
  }
  return `${body ? `${body}\n` : HEADER}\n${BATS_JOB}`.split("\n");
}
