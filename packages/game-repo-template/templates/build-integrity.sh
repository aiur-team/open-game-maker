source_clean() {
  local runtime_dir ignored status
  local -a generated=() ignored_generated=()
  # gm shared link: what is installed here is not what the game pins, whatever the commit says.
  if [ -e "$(git -C "$workspace_root" rev-parse --absolute-git-dir)/ogm-shared-links" ] ||
    compgen -G "$root/node_modules/@*gm/*/.gm-shared-link" >/dev/null; then
    echo "a shared package is a local build here; run gm shared unlink" >&2
    return 1
  fi
  if [ "$root" = "$workspace_root" ]; then
    if [ "${1:-}" = built ]; then
      ignored_generated=(':(exclude)public/a/**' ':(exclude)public/assets/**')
    fi
    for runtime_dir in context preview tmp live cache inbox outbox asset-history; do
      generated+=(":(exclude).gm/$runtime_dir/**")
    done
    generated+=(':(exclude).gm/publish-assets.*/**' ':(exclude).gm/publish-cache.*/**' \
      ':(exclude).gm/publish-npm-cache.*/**' ':(exclude).gm/publish-previous.*/**' \
      ':(exclude).gm/fork-build.lock' ':(exclude)node_modules/**' ':(exclude)dist/**' \
      ':(exclude)logs/**' ':(exclude).aiur-runtime/**' ':(exclude).claude/settings.local.json')
    ignored="$(git -C "$workspace_root" ls-files --others --ignored --exclude-standard -- . \
      ':(exclude).gm/**' ':(exclude)node_modules/**' ':(exclude)dist/**' \
      ':(exclude)logs/**' ':(exclude).aiur-runtime/**' ':(exclude).claude/settings.local.json' \
      ':(exclude).claude/skills/gm-*' ':(exclude).codex/skills/gm-*' ':(exclude).agents/skills/gm-*' "${ignored_generated[@]}")" || return 1
    [ -z "$ignored" ] || return 1
  fi
  [ "$(git -C "$workspace_root" rev-parse HEAD)" = "$sha" ] || return 1
  git -C "$workspace_root" diff --quiet HEAD -- || return 1
  status="$(git -C "$workspace_root" status --porcelain --untracked-files=all -- . \
    ':(exclude).claude/skills/gm-*' ':(exclude).codex/skills/gm-*' ':(exclude).agents/skills/gm-*' "${generated[@]}")" || return 1
  [ -z "$status" ]
}
skill_fingerprint() {
  node -e '
    const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
    const hash = crypto.createHash("sha256");
    function visit(file) {
      const stat = fs.lstatSync(file);
      hash.update(JSON.stringify([file, stat.mode, stat.size]));
      if (stat.isSymbolicLink()) hash.update(fs.readlinkSync(file));
      else if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) visit(path.join(file, name));
      else if (stat.isFile()) hash.update(fs.readFileSync(file));
      else throw new Error("unsupported skill file");
    }
    for (const dir of [".claude/skills", ".codex/skills", ".agents/skills"]) {
      if (!fs.existsSync(dir)) continue;
      if (!fs.lstatSync(dir).isDirectory() || fs.lstatSync(path.dirname(dir)).isSymbolicLink()) throw new Error("unsafe skill directory");
      for (const name of fs.readdirSync(dir).filter((n) => n.startsWith("gm-")).sort()) visit(path.join(dir, name));
    }
    process.stdout.write(hash.digest("hex"));
  '
}
