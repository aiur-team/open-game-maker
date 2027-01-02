# Once everyone can read a repository that was private when this workspace began, nothing here may be pushed (#4963).
push_guard="$(cat <<'PUSH_GUARD'
#!/bin/sh
# The studio writes this before each turn. Every hook name leads here; the repository's own hook runs after it.
here="${0%/*}" name="${0##*/}"
repository_of() {
  printf '%s\n' "$1" | sed -E 's#/?$##; s#\.git$##' |
    sed -nE 's#^(https://([^/@]*@)?github\.com/|ssh://git@github\.com/|git@github\.com:)([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)$#\3#p'
}
visibility_of() {
  [ -n "$1" ] && timeout 30 gh api "repos/$1" --jq .visibility </dev/null 2>/dev/null || echo unknown
}
refuse() {
  echo "Push refused: $1 Your commits stay in this workspace. Do not push them another way: say so on the ticket and stop." >&2
  exit 1
}
if [ "$name" = ask ]; then visibility_of "$(repository_of "$1")"; exit; fi
if [ "$name" = pre-push ] && [ "$(git config ogm.visibilityAtStart)" != public ]; then
  repository="$(repository_of "$2")"
  case "$(visibility_of "$repository")" in
    private | internal) ;;
    public) refuse "everyone can read $repository on GitHub now, so unreleased work must not go there." ;;
    *) refuse "GitHub did not say that ${repository:-this repository} is private, so everyone may be able to read it." ;;
  esac
fi
own="$(git config --file "${here%/*}/config" --type=path core.hooksPath ||
  git config --global --type=path core.hooksPath || echo "${here%/*}/hooks")"
if [ "$own" != "$here" ] && [ -f "$own/$name" ] && [ -x "$own/$name" ]; then exec "$own/$name" "$@"; fi
exit 0
PUSH_GUARD
)"
guard_pushes() {
  local hooks path new hook at_start
  hooks="$(pwd -P)/.git/ogm-hooks"
  for path in .git .git/config "$hooks"; do
    [ ! -L "$path" ] || { echo "unsafe git directory" >&2; return 1; }
  done
  mkdir -p "$hooks" && new="$(mktemp "$hooks/.new-XXXXXX")" || return 1
  printf '%s\n' "$push_guard" > "$new" && chmod 755 "$new" && mv -f "$new" "$hooks/pre-push" || return 1
  for hook in applypatch-msg pre-applypatch post-applypatch pre-commit pre-merge-commit prepare-commit-msg commit-msg \
    post-commit pre-rebase post-checkout post-merge post-rewrite; do
    ln -sfn pre-push "$hooks/$hook" || return 1
  done
  # Included last, so that a tool which sets its own core.hooksPath during the turn does not take the guard out.
  new="$(mktemp "$hooks/.new-XXXXXX")" && git config --file "$new" core.hooksPath "$hooks" &&
    mv -f "$new" "$hooks/config" || return 1
  git config --local --get-all include.path | grep -qxF ogm-hooks/config ||
    git config --local --add include.path ogm-hooks/config || return 1
  [ -z "$(git config --local ogm.visibilityAtStart)" ] || return 0
  at_start="$(sh -c "$push_guard" ./ask "${THIS_REPOSITORY_URL:-$(git remote get-url origin)}")"
  # Without a clear answer there is no note: every push asks for a private repository, and the next turn asks again.
  case "$at_start" in public | private | internal) git config --local ogm.visibilityAtStart "$at_start" ;; esac
}
[ ! -e .git ] || guard_pushes || { echo "the push guard is unavailable" >&2; exit 1; }
