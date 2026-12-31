// The folder an artifact is downloaded into, made safe first, on the repository's machine.
//
// A repository can commit a symbolic link where the panel writes: `.ci-dash`, `.ci-dash/artifacts`,
// a run's folder, an artifact's folder or a file in it, pointing anywhere. `gh run download` would
// follow it and write outside the checkout. So before a download, SCRIPT walks from the root down
// (each part a single name: no separator, no `.` or `..`), refuses a link or a file on the way,
// makes the folders that are missing, refuses a folder that holds a link, and checks that the folder
// it ends in, resolved, is inside `<resolved root>/.ci-dash/artifacts`. It also writes
// `.ci-dash/.gitignore` (`*`) once, so the downloads stay out of `git status`.
//
// `sh` is sh.js' (Git's `sh.exe` on Windows), handed in. A refusal rejects with what was wrong.

export const SCRIPT = `
root=$1; shift
cd -- "$root" 2>/dev/null || { echo "Couldn't open the repository folder." >&2; exit 3; }
real=$(pwd -P)
p=$root
for c do
  case $c in ""|.|..|*/*|*\\\\*) echo "The artifact's name can't be a folder name." >&2; exit 4;; esac
  p=$p/$c
  if [ -L "$p" ]; then echo "$c is a symbolic link in the repository: nothing was downloaded." >&2; exit 5; fi
  if [ -e "$p" ]; then
    [ -d "$p" ] || { echo "$c is a file in the repository: nothing was downloaded." >&2; exit 6; }
  else
    mkdir -- "$p" || { echo "Couldn't make the folder $c." >&2; exit 7; }
  fi
done
if [ -n "$(find "$p" -type l 2>/dev/null | head -n 1)" ]; then
  echo "The folder holds a symbolic link: nothing was downloaded." >&2; exit 8
fi
got=$(cd -- "$p" && pwd -P) || exit 9
case $got/ in
  "$real/.ci-dash/artifacts/"*) ;;
  *) echo "The folder is outside the repository: nothing was downloaded." >&2; exit 10;;
esac
g=$root/.ci-dash/.gitignore
[ -e "$g" ] || [ -L "$g" ] || printf '*\\n' > "$g" 2>/dev/null
exit 0
`;

/** Makes `<root>/<parts…>` safe to download into, or rejects with the reason. */
export async function prepareDir(sh, root, parts, on) {
  for (const part of parts) {
    if (!part || part === "." || part === ".." || /[\\/]/.test(part) || /^[A-Za-z]:/.test(part)) {
      throw new Error("The artifact's name can't be a folder name.");
    }
  }
  const r = await sh(["-c", SCRIPT, "sh", root, ...parts], { on, timeout: 30000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "Couldn't make the download folder.");
}
