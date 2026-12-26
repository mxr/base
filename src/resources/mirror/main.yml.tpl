name: main

on:
  pull_request:
  push:
    branches: [main]
  schedule:
  - cron: 15 8 * * *
  workflow_dispatch: {}

permissions: {}

concurrency:
  group: main-${{ github.ref }}
  cancel-in-progress: false

jobs:
  build:
    name: main
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-26.04
    timeout-minutes: 10
    permissions:
      contents: write
    env:
      # renovate: datasource=pypi depName=pre-commit-mirror-maker
      MIRROR_MAKER_VERSION: 0.0.0
    steps:
    - uses: actions/checkout@v0.0.0
      with:
        persist-credentials: false
    - uses: actions/setup-python@v0.0.0
      with:
        python-version: '{{PYTHON}}'
    - run: pip install "pre-commit-mirror-maker==$MIRROR_MAKER_VERSION"
    - run: git config --global user.name 'Github Actions'
    - run: git config --global user.email '41898282+github-actions[bot]@users.noreply.github.com'
    - run: |
        {{COMMAND}}
    - run: |
        git remote set-url origin "https://x-access-token:$GH_TOKEN@github.com/$GITHUB_REPOSITORY"
        git push origin HEAD:refs/heads/main --tags
      env:
        GH_TOKEN: ${{ secrets.MIRROR_PUSH_TOKEN }}
