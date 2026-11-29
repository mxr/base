import { readResource } from "./main-workflow";
import { MirrorRegistry } from "./stack";

const LATEST_VERSION_COMMANDS: Record<MirrorRegistry, (pkg: string) => string> = {
  [MirrorRegistry.NPM]: (pkg) => `curl -sSf https://registry.npmjs.org/${pkg}/latest | jq -r .version`,
  [MirrorRegistry.PYPI]: (pkg) => `curl -sSf https://pypi.org/pypi/${pkg}/json | jq -r .info.version`,
};

/**
 * `.github/workflows/bump.yml` for `MirrorEngine.LOCKSTEP`: a daily cron that
 * bumps `__version__` in `versionFile` to `pkg`'s latest version on
 * `registry`, then tags and pushes.
 */
export function lockstepBumpWorkflow({
  pkg,
  registry,
  versionFile,
}: {
  pkg: string;
  registry: MirrorRegistry;
  versionFile: string;
}): string[] {
  return readResource("lockstep/bump.yml.tpl")
    .replaceAll("{{PACKAGE}}", () => pkg)
    .replaceAll("{{VERSION_FILE}}", () => versionFile)
    .replace("{{LATEST}}", () => LATEST_VERSION_COMMANDS[registry](pkg))
    .trimEnd()
    .split("\n");
}
