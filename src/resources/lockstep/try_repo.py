
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).parent.parent


def try_repo(
    hook_id: str, files: dict[str, str], tmp_path: Path
) -> subprocess.CompletedProcess[str]:
    """Runs `pre-commit try-repo` on this repo's `hook_id` in a new git repo that holds `files`. stdout has stderr merged in."""
    # pre-commit relpaths the repo against cwd, which fails across Windows drives
    with tempfile.TemporaryDirectory(dir=REPO_ROOT) as d:
        target = Path(d)
        for name, content in files.items():
            (target / name).write_text(content)
        subprocess.check_call(("git", "init", "-q", str(target)))
        subprocess.check_call(("git", "-C", str(target), "add", *files))
        return subprocess.run(
            (
                sys.executable,
                "-m",
                "pre_commit",
                "try-repo",
                str(REPO_ROOT),
                hook_id,
                "--all-files",
            ),
            check=False,
            cwd=target,
            env={**os.environ, "PRE_COMMIT_HOME": str(tmp_path / "pre-commit-home")},
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
