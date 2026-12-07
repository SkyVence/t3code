"""Resolve merge conflicts in generated translation catalogs during a fork sync.

Both sides append new keys at the end of each catalog, so most upstream merges conflict there.
Keep the incoming catalog's entries and order, then add the keys only this fork has. Exits 1 when
any conflicted file is not a translation catalog, leaving it for a person to resolve.
"""

import json
import re
import subprocess
import sys

CATALOG = re.compile(r"^apps/[^/]+/src/i18n/translations/[^/]+\.json$")


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def main() -> int:
    conflicted = [path for path in git("diff", "--name-only", "--diff-filter=U").splitlines() if path]
    others = [path for path in conflicted if not CATALOG.match(path)]
    if others:
        print("Conflicts that need a person:", *others, sep="\n  ")
        return 1
    for path in conflicted:
        ours = json.loads(git("show", f":2:{path}"))
        theirs = json.loads(git("show", f":3:{path}"))
        merged = {**theirs, **{key: value for key, value in ours.items() if key not in theirs}}
        with open(path, "w", encoding="utf-8") as file:
            json.dump(merged, file, ensure_ascii=False, indent=2)
            file.write("\n")
        git("add", path)
        print(f"Resolved {path}: kept {len(merged) - len(theirs)} fork-only keys")
    return 0


if __name__ == "__main__":
    sys.exit(main())
