name: bump

on:
  schedule:
  - cron: 15 8 * * *
  workflow_dispatch: {}

permissions: {}

jobs:
  bump:
    runs-on: ubuntu-26.04
    timeout-minutes: 10
    permissions:
      contents: write
    steps:
    - uses: actions/checkout@v0.0.0
      with:
        persist-credentials: false
    - name: Check for new {{PACKAGE}} version
      id: check
      shell: bash
      run: |
        current="$(grep -oP '^__version__ = "\K[^"]+' {{VERSION_FILE}})"
        latest="$({{LATEST}})"
        echo "current=$current" >> "$GITHUB_OUTPUT"
        echo "latest=$latest" >> "$GITHUB_OUTPUT"
        if [ "$current" != "$latest" ]; then
          echo "new=true" >> "$GITHUB_OUTPUT"
        fi
    - name: Bump version, tag, and push
      if: steps.check.outputs.new == 'true'
      env:
        CURRENT: ${{ steps.check.outputs.current }}
        LATEST: ${{ steps.check.outputs.latest }}
        GH_TOKEN: ${{ secrets.MIRROR_PUSH_TOKEN }}
      run: |
        sed -i "s/^__version__ = \"$CURRENT\"/__version__ = \"$LATEST\"/" {{VERSION_FILE}}
        git config user.name 'Github Actions'
        git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
        git commit {{VERSION_FILE}} -m "{{PACKAGE}} $LATEST"
        git tag "v$LATEST"
        git remote set-url origin "https://x-access-token:$GH_TOKEN@github.com/$GITHUB_REPOSITORY"
        git push origin HEAD:refs/heads/main --tags
