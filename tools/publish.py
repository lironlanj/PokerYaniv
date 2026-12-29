"""Publish the committed code to the live site:  python tools/publish.py

The site is built by .github/workflows/deploy.yml, which names the exact commit to
publish. A manager's GitHub key may write files but not workflows, so nothing a manager
saves to the repo can reach the live site. Only this script (the owner's git login) can.
"""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FLOW = ROOT / ".github" / "workflows" / "deploy.yml"

TEMPLATE = """# Written by tools/publish.py - do not edit by hand.
# Publishes one approved commit, whatever else is on the branch.
name: deploy
on:
  push:
    branches: [main]
    paths: [.github/workflows/deploy.yml]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency: pages
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.pages.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4
        with:
          ref: %s
      - run: mkdir _site && cp -r index.html manifest.webmanifest LICENSE css js icons _site/
      - uses: actions/upload-pages-artifact@v3
      - id: pages
        uses: actions/deploy-pages@v4
"""


def git(*args, check=True):
    r = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    if check and r.returncode:
        sys.exit(f"git {args[0]} failed:\n{r.stderr or r.stdout}")
    return r


def push():
    """Data is saved to the same branch all the time, so take it in and retry."""
    for _ in range(5):
        git("fetch", "origin", "main")
        git("rebase", "origin/main")
        if git("push", "origin", "HEAD:main", check=False).returncode == 0:
            return
    sys.exit("push failed")


if git("status", "--porcelain", "--untracked-files=no").stdout.strip():
    sys.exit("There are uncommitted changes. Commit them first.")
push()
approved = git("rev-parse", "HEAD").stdout.strip()
FLOW.parent.mkdir(parents=True, exist_ok=True)
FLOW.write_text(TEMPLATE % approved, encoding="utf-8", newline="\n")
git("add", str(FLOW))
git("commit", "-m", f"publish {approved[:7]}")
push()
print("published", approved[:7])
