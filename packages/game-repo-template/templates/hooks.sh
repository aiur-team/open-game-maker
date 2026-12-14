after_create: |
  set -eu
  %%CLONE%%
  ticket="${AIUR_HOOK_TICKET_IDENTIFIER:?}"
  git checkout -b "${AIUR_TICKET_BRANCH:-aiur/${ticket}}" "origin/$THIS_BASE_BRANCH"
  mkdir -p .gm/context
  case "$ticket" in ''|*[!0-9]*) rm -f .gm/context/ticket ;; *) printf '%s\n' "$ticket" > .gm/context/ticket ;; esac
  rm -f .gm/context/bundle.json .gm/context/bundle.missing .gm/context/design.json .gm/context/design.missing
  secret="$(cat "${OGM_HOOK_SECRET_FILE:?}" 2>/dev/null || true)"
  if [ -n "$secret" ] && curl -fsS --max-time 20 -H "Authorization: Bearer ${secret}" \
      "${OGM_INTERNAL_URL:-http://127.0.0.1:0}/internal/jobs/by-ticket/${ticket}/bundle" \
      -o .gm/context/bundle.json; then
    planner_branch="$(node -p "require('./.gm/context/bundle.json').plannerBase?.branch || ''")"
    planner_sha="$(node -p "require('./.gm/context/bundle.json').plannerBase?.sha || ''")"
    if [ -n "$planner_branch" ] || [ -n "$planner_sha" ]; then
      node -e 'const b=require("./.gm/context/bundle.json").plannerBase; if (!b || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(b.branch) || b.branch.includes("..") || b.branch.includes("//") || !/^[a-f0-9]{40}$/.test(b.sha)) process.exit(1)' || exit 1
      git fetch --no-tags origin "refs/heads/$planner_branch"
      git merge-base --is-ancestor "$planner_sha" FETCH_HEAD
      git checkout -B "${AIUR_TICKET_BRANCH:-aiur/${ticket}}" "$planner_sha"
      printf '%s\n' "$planner_sha" > .gm/context/planner-base.applied
    fi
    if ! curl -fs --max-time 20 -H "Authorization: Bearer ${secret}" \
      "${OGM_INTERNAL_URL:-http://127.0.0.1:0}/internal/jobs/by-ticket/${ticket}/design" \
      -o .gm/context/design.json || ! node -e '
        try {
          const s = JSON.parse(require("node:fs").readFileSync(".gm/context/design.json", "utf8"));
          const record = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
          if (!Number.isInteger(s.rev) || s.rev < 0 || !(s.buildId === null || typeof s.buildId === "string") ||
              !record(s.doc) || !Number.isInteger(s.doc.schemaVersion) || !record(s.doc.globals) || !record(s.doc.entities)) process.exit(1);
        } catch { process.exit(1); }
      '; then
      rm -f .gm/context/design.json
      echo "design snapshot unavailable" > .gm/context/design.missing
    fi
    want="$(node -p "require('./.gm/context/bundle.json').skillPackVersion")"
    have="$(node -p "JSON.parse(require('node:fs').readFileSync('./skills.lock', 'utf8')).pack" 2>/dev/null || echo none)"
    kind="$(node -p "require('./.gm/context/bundle.json').kind || ''")"
    if [ "$kind" = feature ] || [ "$kind" = new_game ]; then
      echo "bundle inputs incomplete" > .gm/context/bundle.missing
    fi
    if [ "$want" != "$have" ] || [ "$kind" = feature ] || [ "$kind" = new_game ]; then
      url="$(node -e 'const v=require("./.gm/context/bundle.json").skillPackVersion; const b=new URL(process.env.OGM_INTERNAL_URL); if(typeof v!=="string" || !/^[A-Za-z0-9._+-]{1,120}$/.test(v) || b.protocol!=="http:" || b.hostname!=="127.0.0.1" || b.username || b.password) process.exit(1); process.stdout.write(new URL("/internal/skills/"+encodeURIComponent(v)+".tgz",b).href)')" || exit 1
      if curl -fsS --max-time 60 --retry 3 --retry-connrefused --retry-delay 1 -H "Authorization: Bearer ${secret}" "$url" -o .gm/context/skills.tgz; then
        for dir in .claude .claude/skills .codex .codex/skills .agents .agents/skills; do
          [ ! -L "$dir" ] || { echo "unsafe skill directory" >&2; exit 1; }
        done
        mkdir -p .claude/skills .codex/skills .agents/skills
        rm -rf .claude/skills/gm-*
        tar -xzf .gm/context/skills.tgz -C .claude/skills
        for skill in .claude/skills/gm-*; do
          [ -f "$skill/SKILL.md" ] || continue
          name="${skill##*/}"
          for target in .codex/skills .agents/skills; do
            if [ -L "$target/$name" ]; then
              [ "$(readlink "$target/$name")" = "../../.claude/skills/$name" ] || { echo "unsafe skill discovery link" >&2; exit 1; }
            elif [ -e "$target/$name" ]; then
              echo "unsafe skill discovery entry" >&2; exit 1
            else
              ln -s "../../.claude/skills/$name" "$target/$name"
            fi
          done
        done
      fi
    fi
    if [ "$kind" = feature ] && [ ! -f .claude/skills/gm-design-loop/SKILL.md ]; then
      echo "bundle inputs incomplete" > .gm/context/bundle.missing
      echo "required gm-design-loop skill is unavailable" >&2
      exit 1
    fi
    if [ "$kind" = new_game ] && { [ ! -f .claude/skills/gm-new-game/scripts/context.mjs ] || [ ! -f .claude/skills/gm-new-game/scripts/relay.mjs ] || [ ! -f .claude/skills/gm-new-game/scripts/child.mjs ]; }; then
      echo "bundle inputs incomplete" > .gm/context/bundle.missing
      echo "required gm-new-game skill is unavailable" >&2
      exit 1
    fi
    node -e '
      const ok = (a) => /^a_[0-9a-f-]{36}$/.test(a.blob) && /^\.gm\/inbox\/attachments\/[A-Za-z0-9][A-Za-z0-9._-]{0,239}$/.test(a.path);
      for (const a of require("./.gm/context/bundle.json").attachments || []) if (ok(a)) console.log(a.blob + " " + a.path);
    ' | while read -r blob path; do
      mkdir -p .gm/inbox/attachments
      curl -fsS --max-time 60 -H "Authorization: Bearer ${secret}" \
        "${OGM_INTERNAL_URL:-http://127.0.0.1:0}/internal/jobs/by-ticket/${ticket}/attachments/${blob}" \
        -o "$path" || rm -f "$path"
    done
  else
    rm -f .gm/context/bundle.json
    echo "bundle unavailable" > .gm/context/bundle.missing
    echo "design snapshot unavailable" > .gm/context/design.missing
  fi
before_run: |
  ticket="${AIUR_HOOK_TICKET_IDENTIFIER:-}"
  recovered_bundle=no
  secret="$(cat "${OGM_HOOK_SECRET_FILE:-/nonexistent}" 2>/dev/null || true)"
  for dir in .gm .gm/context; do
    [ ! -L "$dir" ] || { echo "unsafe workspace context" >&2; exit 1; }
  done
  mkdir -p .gm/context
  exec {context_fd}<.gm/context || exit 1
  context_path="/proc/$$/fd/${context_fd}"
  [ "$(readlink "$context_path")" = "$(pwd -P)/.gm/context" ] || { echo "unsafe workspace context" >&2; exit 1; }
  export OGM_CONTEXT_PATH="$context_path"
  rm -f $context_path/preview.json
  if [ -n "$secret" ]; then
    umask 077
    printf %s "$secret" | OGM_PREVIEW_GAME="$(basename "$(dirname "$OGM_HOOK_SECRET_FILE")")" OGM_PREVIEW_TICKET="$ticket" OGM_PREVIEW_GRANTS="$(dirname "$OGM_HOOK_SECRET_FILE")/preview-grants" node -e '
      const fs = require("node:fs"), crypto = require("node:crypto");
      const ticket = process.env.OGM_PREVIEW_TICKET;
      if (!/^[1-9]\d{0,15}$/.test(ticket)) process.exit(1);
      const game = process.env.OGM_PREVIEW_GAME;
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(game)) process.exit(1);
      const grant = crypto.randomUUID();
      const expires = Date.now() + 2 * 60 * 60 * 1000;
      const workspace = crypto.createHash("sha256").update(process.cwd()).digest("hex");
      fs.mkdirSync(process.env.OGM_PREVIEW_GRANTS, { recursive: true, mode: 0o700 });
      fs.writeFileSync(process.env.OGM_PREVIEW_GRANTS + "/" + workspace + ".json", JSON.stringify({ ticket, grant, game, expires }), { mode: 0o600 });
      const payload = Buffer.from(JSON.stringify({ ticket, grant, game, expires })).toString("base64url");
      const signature = crypto.createHmac("sha256", fs.readFileSync(0, "utf8")).update("preview:" + payload).digest("base64url");
      fs.writeFileSync(process.env.OGM_CONTEXT_PATH + "/preview.json", JSON.stringify({ token: payload + "." + signature }), { mode: 0o600, flag: "wx" });
    ' || rm -f $context_path/preview.json
  fi
  preview_token="$(node -p "require('$context_path/preview.json').token || ''" 2>/dev/null || true)"
  workspace_hash="$(node -p "require('node:crypto').createHash('sha256').update(process.cwd()).digest('hex')")"
  safe_curl() {
    OGM_SAFE_NAME="$1" node -e '
      const fs = require("node:fs"), crypto = require("node:crypto"), cp = require("node:child_process");
      const base = process.env.OGM_CONTEXT_PATH, name = process.env.OGM_SAFE_NAME;
      if (!/^[a-z][a-z0-9.-]*$/.test(name)) process.exit(1);
      const tmp = base + "/.curl-" + crypto.randomUUID();
      let fd;
      try {
        fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
        const args = process.argv.slice(1).concat(["-o", "/proc/" + process.pid + "/fd/" + fd]);
        const run = cp.spawnSync("curl", args, { encoding: "utf8", maxBuffer: 1024 * 1024 });
        if (run.stdout) process.stdout.write(run.stdout);
        if (run.stderr) process.stderr.write(run.stderr);
        if (run.status !== 0) process.exitCode = 1;
        else fs.renameSync(tmp, base + "/" + name);
      } catch { process.exitCode = 1; }
      finally { if (fd !== undefined) fs.closeSync(fd); fs.rmSync(tmp, { force: true }); }
    ' -- "${@:2}"
  }
  safe_marker() {
    OGM_SAFE_NAME="$1" OGM_SAFE_CONTENT="$2" node -e '
      const fs=require("node:fs"), c=require("node:crypto"), d=process.env.OGM_CONTEXT_PATH, n=process.env.OGM_SAFE_NAME;
      if (!/^[a-z][a-z0-9.-]*$/.test(n)) process.exit(1);
      const t=d+"/.write-"+c.randomUUID();
      try { fs.writeFileSync(t,process.env.OGM_SAFE_CONTENT,{mode:0o600,flag:"wx"}); fs.renameSync(t,d+"/"+n); }
      finally { fs.rmSync(t,{force:true}); }
    '
  }
  safe_attachment() {
    OGM_ATTACHMENT_BLOB="$1" OGM_ATTACHMENT_PATH="$2" OGM_ATTACHMENT_SECRET="$secret" OGM_ATTACHMENT_TOKEN="$preview_token" OGM_ATTACHMENT_WORKSPACE="$workspace_hash" OGM_ATTACHMENT_TICKET="$ticket" node -e '
      const fs=require("node:fs"), c=require("node:crypto"), cp=require("node:child_process");
      const blob=process.env.OGM_ATTACHMENT_BLOB, path=process.env.OGM_ATTACHMENT_PATH;
      if (!/^a_[0-9a-f-]{36}$/.test(blob) || !/^\.gm\/inbox\/attachments\/[A-Za-z0-9][A-Za-z0-9._-]{0,239}$/.test(path)) process.exit(1);
      const flags=fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW;
      const gm=fs.openSync(process.env.OGM_CONTEXT_PATH + "/..", flags), gd="/proc/self/fd/"+gm;
      let inbox, dest, tmp, output;
      try {
        if (fs.readlinkSync(gd)!==process.cwd()+"/.gm") throw Error("unsafe gm directory");
        try { fs.mkdirSync(gd+"/inbox",{mode:0o700}); } catch(e) { if(e.code!=="EEXIST") throw e; }
        inbox=fs.openSync(gd+"/inbox",flags); const id="/proc/self/fd/"+inbox;
        if (fs.readlinkSync(id)!==process.cwd()+"/.gm/inbox") throw Error("unsafe inbox");
        try { fs.mkdirSync(id+"/attachments",{mode:0o700}); } catch(e) { if(e.code!=="EEXIST") throw e; }
        dest=fs.openSync(id+"/attachments",flags); const dd="/proc/self/fd/"+dest;
        if (fs.readlinkSync(dd)!==process.cwd()+"/.gm/inbox/attachments") throw Error("unsafe attachments");
        tmp=dd+"/.download-"+c.randomUUID();
        output=fs.openSync(tmp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
        const url=process.env.OGM_INTERNAL_URL+"/internal/jobs/by-ticket/"+process.env.OGM_ATTACHMENT_TICKET+"/attachments/"+blob;
        const run=cp.spawnSync("curl",["-fsS","--max-time","60","--retry","3","--retry-connrefused","--retry-delay","1","-H","Authorization: Bearer "+process.env.OGM_ATTACHMENT_SECRET,"-H","X-OGM-Preview-Token: "+process.env.OGM_ATTACHMENT_TOKEN,"-H","X-OGM-Workspace: "+process.env.OGM_ATTACHMENT_WORKSPACE,url,"-o","/proc/"+process.pid+"/fd/"+output],{encoding:"utf8"});
        if (run.status!==0) throw Error("attachment unavailable");
        fs.renameSync(tmp,dd+"/"+path.slice(path.lastIndexOf("/")+1));
      } catch { process.exitCode=1; }
      finally { if (output!==undefined) fs.closeSync(output); if (tmp) fs.rmSync(tmp,{force:true}); if (dest!==undefined) fs.closeSync(dest); if (inbox!==undefined) fs.closeSync(inbox); fs.closeSync(gm); }
    '
  }
  if [ ! -f $context_path/bundle.json ] && [ -n "$ticket" ] && [ -n "$secret" ] && [ -n "${OGM_INTERNAL_URL:-}" ]; then
    status="$(safe_curl bundle.retry -sS --max-time 20 --retry 3 --retry-connrefused --retry-delay 1 -H "Authorization: Bearer ${secret}" -H "X-OGM-Preview-Token: ${preview_token}" -H "X-OGM-Workspace: ${workspace_hash}" \
      "${OGM_INTERNAL_URL:-http://127.0.0.1:0}/internal/jobs/by-ticket/${ticket}/bundle" -w '%{http_code}')" || status=000
    if [ "$status" = 200 ]; then
      mv $context_path/bundle.retry $context_path/bundle.json || exit 1
    else
      rm -f $context_path/bundle.retry
      if [ "$status" != 404 ]; then
        echo "required skill bundle is unavailable" >&2
        exit 1
      fi
      if [ -f $context_path/planner-base.applied ]; then
        echo "planner bundle unavailable" >&2
        exit 1
      fi
      guard_status="$(safe_curl planner-guard.json -sS --max-time 20 --retry 3 --retry-connrefused --retry-delay 1 -H "Authorization: Bearer ${secret}" \
        "${OGM_INTERNAL_URL}/internal/jobs/by-ticket/${ticket}/planner-guard" -w '%{http_code}' || true)"
      if [ "$guard_status" = 200 ]; then
        node -e 'const a=require(process.env.OGM_CONTEXT_PATH + "/planner-guard.json"); if (!a || typeof a.plannerChild !== "boolean" || a.plannerChild) process.exit(1)' || { echo "planner bundle unavailable" >&2; exit 1; }
      elif [ "$guard_status" != 404 ]; then
        echo "planner bundle status unavailable" >&2
        exit 1
      fi
      rm -f $context_path/planner-guard.json
    fi
  fi
  if [ -f $context_path/bundle.json ]; then
    planner_branch="$(node -p "require('$context_path/bundle.json').plannerBase?.branch || ''")"
    planner_sha="$(node -p "require('$context_path/bundle.json').plannerBase?.sha || ''")"
    if [ -n "$planner_branch" ] || [ -n "$planner_sha" ]; then
      node -e 'const b=require(process.env.OGM_CONTEXT_PATH + "/bundle.json").plannerBase; if (!b || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(b.branch) || b.branch.includes("..") || b.branch.includes("//") || !/^[a-f0-9]{40}$/.test(b.sha)) process.exit(1)' || exit 1
      applied="$(cat $context_path/planner-base.applied 2>/dev/null || true)"
      if [ "$applied" != "$planner_sha" ]; then
        if ! git merge-base --is-ancestor "$planner_sha" HEAD 2>/dev/null; then
          [ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$THIS_BASE_BRANCH")" ] || { echo "planner base requires a fresh workspace" >&2; exit 1; }
          git diff --quiet && git diff --cached --quiet || { echo "planner base requires a clean workspace" >&2; exit 1; }
          git fetch --no-tags origin "refs/heads/$planner_branch" || exit 1
          git merge-base --is-ancestor "$planner_sha" FETCH_HEAD || exit 1
          git checkout -B "${AIUR_TICKET_BRANCH:-aiur/${ticket}}" "$planner_sha" || exit 1
        fi
        OGM_PLANNER_SHA="$planner_sha" node -e 'const fs=require("node:fs"), c=require("node:crypto"), d=process.env.OGM_CONTEXT_PATH, t=d+"/.base-"+c.randomUUID(); try { fs.writeFileSync(t,process.env.OGM_PLANNER_SHA+"\n",{mode:0o600,flag:"wx"}); fs.renameSync(t,d+"/planner-base.applied"); } finally { fs.rmSync(t,{force:true}); }' || exit 1
      fi
      rm -f $context_path/planner-answers.json
      if [ -z "$secret" ] || [ -z "${OGM_INTERNAL_URL:-}" ] || ! safe_curl planner-answers.json -fsS --max-time 20 --retry 3 --retry-connrefused --retry-delay 1 -H "Authorization: Bearer ${secret}" -H "X-OGM-Preview-Token: ${preview_token}" -H "X-OGM-Workspace: ${workspace_hash}" \
        "${OGM_INTERNAL_URL}/internal/jobs/by-ticket/${ticket}/planner-answers"; then
        rm -f $context_path/planner-answers.json
        echo "planner answers unavailable" >&2
        exit 1
      fi
      node -e 'const a=require(process.env.OGM_CONTEXT_PATH + "/planner-answers.json"); if (!a || !Array.isArray(a.answers)) process.exit(1)' || exit 1
    fi
  fi
  if [ -f $context_path/bundle.missing ] && [ -f $context_path/bundle.json ]; then
    recovered_bundle=yes
    design_status="$(safe_curl design.json -sS --max-time 20 --retry 3 --retry-connrefused --retry-delay 1 -H "Authorization: Bearer ${secret}" \
      "${OGM_INTERNAL_URL:-http://127.0.0.1:0}/internal/jobs/by-ticket/${ticket}/design" -w '%{http_code}' || true)"
    if [ "$design_status" != 200 ] && [ "$design_status" != 404 ]; then
      rm -f $context_path/design.json
      safe_marker design.missing $'design snapshot unavailable\n' || exit 1
      exit 1
    fi
    if [ "$design_status" = 404 ] || ! node -e '
        try {
          const s = JSON.parse(require("node:fs").readFileSync(process.env.OGM_CONTEXT_PATH + "/design.json", "utf8"));
          const record = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
          if (!Number.isInteger(s.rev) || s.rev < 0 || !(s.buildId === null || typeof s.buildId === "string") ||
              !record(s.doc) || !Number.isInteger(s.doc.schemaVersion) || !record(s.doc.globals) || !record(s.doc.entities)) process.exit(1);
        } catch { process.exit(1); }
      '; then
      rm -f $context_path/design.json
      safe_marker design.missing $'design snapshot unavailable\n' || exit 1
    else
      rm -f $context_path/design.missing
    fi
    node -e '
      const fs=require("node:fs"), c=require("node:crypto"), d=process.env.OGM_CONTEXT_PATH;
      const ok = (a) => /^a_[0-9a-f-]{36}$/.test(a.blob) && /^\.gm\/inbox\/attachments\/[A-Za-z0-9][A-Za-z0-9._-]{0,239}$/.test(a.path);
      const rows=[]; for (const a of require(d + "/bundle.json").attachments || []) { if (!ok(a)) process.exit(1); rows.push(a.blob + " " + a.path); }
      const t=d+"/.attachments-"+c.randomUUID();
      try { fs.writeFileSync(t,rows.join("\n")+"\n",{mode:0o600,flag:"wx"}); fs.renameSync(t,d+"/attachments.retry"); }
      finally { fs.rmSync(t,{force:true}); }
    ' || exit 1
    while read -r blob path; do
      [ -n "$blob" ] || continue
      safe_attachment "$blob" "$path" || exit 1
    done < $context_path/attachments.retry
    rm -f $context_path/attachments.retry
  fi
  kind="$(node -p "require('$context_path/bundle.json').kind || ''" 2>/dev/null || true)"
  if { [ "$kind" = feature ] && [ ! -f .claude/skills/gm-design-loop/SKILL.md ]; } || { [ "$kind" = new_game ] && { [ ! -f .claude/skills/gm-new-game/scripts/context.mjs ] || [ ! -f .claude/skills/gm-new-game/scripts/relay.mjs ] || [ ! -f .claude/skills/gm-new-game/scripts/child.mjs ]; }; } || { [ "$recovered_bundle" = yes ] && { [ "$kind" = feature ] || [ "$kind" = new_game ]; }; }; then
    url="$(node -e 'const v=require(process.env.OGM_CONTEXT_PATH+"/bundle.json").skillPackVersion; const b=new URL(process.env.OGM_INTERNAL_URL); if(typeof v!=="string" || !/^[A-Za-z0-9._+-]{1,120}$/.test(v) || b.protocol!=="http:" || b.hostname!=="127.0.0.1" || b.username || b.password) process.exit(1); process.stdout.write(new URL("/internal/skills/"+encodeURIComponent(v)+".tgz",b).href)')" || exit 1
    if [ -z "$secret" ] || ! safe_curl skills.tgz -fsS --max-time 60 --retry 3 --retry-connrefused --retry-delay 1 -H "Authorization: Bearer ${secret}" "$url"; then
      if [ "$kind" = new_game ]; then echo "required gm-new-game skill is unavailable" >&2
      else echo "required gm-design-loop skill is unavailable" >&2; fi
      exit 1
    fi
    for dir in .claude .claude/skills .codex .codex/skills .agents .agents/skills; do
      [ ! -L "$dir" ] || { echo "unsafe skill directory" >&2; exit 1; }
    done
    mkdir -p .claude/skills .codex/skills .agents/skills
    rm -rf .claude/skills/gm-*
    tar -xzf $context_path/skills.tgz -C .claude/skills || exit 1
    for skill in .claude/skills/gm-*; do
      [ -f "$skill/SKILL.md" ] || continue
      name="${skill##*/}"
      for target in .codex/skills .agents/skills; do
        if [ -L "$target/$name" ]; then
          [ "$(readlink "$target/$name")" = "../../.claude/skills/$name" ] || { echo "unsafe skill discovery link" >&2; exit 1; }
        elif [ -e "$target/$name" ]; then
          echo "unsafe skill discovery entry" >&2; exit 1
        else
          ln -s "../../.claude/skills/$name" "$target/$name"
        fi
      done
    done
    if [ "$kind" = feature ] && [ ! -f .claude/skills/gm-design-loop/SKILL.md ]; then
      echo "required gm-design-loop skill is unavailable" >&2
      exit 1
    fi
    if [ "$kind" = new_game ] && { [ ! -f .claude/skills/gm-new-game/scripts/context.mjs ] || [ ! -f .claude/skills/gm-new-game/scripts/relay.mjs ] || [ ! -f .claude/skills/gm-new-game/scripts/child.mjs ]; }; then
      echo "required gm-new-game skill is unavailable" >&2
      exit 1
    fi
  fi
  if [ -f $context_path/bundle.json ] && [ "$(node -p "require('$context_path/bundle.json').kind || ''")" = feature ]; then
    for dir in .claude .claude/skills .codex .codex/skills .agents .agents/skills; do
      [ ! -L "$dir" ] || { echo "unsafe skill directory" >&2; exit 1; }
    done
    mkdir -p .codex/skills .agents/skills
    for target in .codex/skills .agents/skills; do
      if [ -L "$target/gm-design-loop" ]; then
        [ "$(readlink "$target/gm-design-loop")" = '../../.claude/skills/gm-design-loop' ] || { echo "unsafe skill discovery link" >&2; exit 1; }
      elif [ -e "$target/gm-design-loop" ]; then
        echo "unsafe skill discovery entry" >&2; exit 1
      else
        ln -s '../../.claude/skills/gm-design-loop' "$target/gm-design-loop"
      fi
    done
  fi
  if [ "$recovered_bundle" = yes ]; then rm -f $context_path/bundle.missing; fi
  # The game's approved work this ticket should build on, inlined with gm-core in the first prompt (#1311).
  case "$ticket" in ''|*[!0-9]*) ;; *) [ ! -x node_modules/.bin/gm ] || timeout 300 node_modules/.bin/gm context "$ticket" --limit 5 --inject .claude/skills >&2 || true ;; esac
before_remove: |
  %%PUBLISH_HOST%%
  set -o pipefail
  root="$(pwd -P)"
  archive_path_hint=''
  case "${OGM_HOOK_SECRET_FILE:-}" in
    /*/*) archive_path_hint="$(/usr/bin/realpath -m -- "${OGM_HOOK_SECRET_FILE%/*}/generated-asset-history" 2>/dev/null || true)" ;;
  esac
  safe_host_path=''
  IFS=: read -r -a host_path_entries <<< "$PATH"
  for host_path_entry in "${host_path_entries[@]}"; do
    case "$host_path_entry" in /*) ;; *) continue ;; esac
    [ -d "$host_path_entry" ] || continue
    host_path_real="$(cd -P -- "$host_path_entry" && pwd -P)" || continue
    case "$host_path_entry/" in "$root/"*) continue ;; esac
    case "$host_path_real/" in "$root/"*) continue ;; esac
    if [ -n "$archive_path_hint" ]; then
      case "$host_path_real/" in "$archive_path_hint/"*) continue ;; esac
    fi
    safe_host_path="${safe_host_path:+$safe_host_path:}$host_path_real"
  done
  [ -n "$safe_host_path" ] || { echo "trusted host PATH unavailable" >&2; exit 0; }
  export PATH="$safe_host_path"
  host_git="$(type -P git)" || { echo "trusted git unavailable" >&2; exit 0; }
  host_git_real="$(/usr/bin/readlink -f -- "$host_git")" || exit 0
  case "$host_git_real" in "$root"/*) echo "unsafe git executable" >&2; exit 0 ;; esac
  git() { "$host_git_real" "$@"; }
  git status --short
  ticket="${AIUR_HOOK_TICKET_IDENTIFIER:-}"
  secret="$(cat "${OGM_HOOK_SECRET_FILE:-/nonexistent}" 2>/dev/null || true)"
  workspace_hash="$(node -p "require('node:crypto').createHash('sha256').update(process.cwd()).digest('hex')")"
  preview_token=""
  if [ -n "$ticket" ] && [ -n "$secret" ] && [ -n "${OGM_HOOK_SECRET_FILE:-}" ]; then
    preview_token="$(printf %s "$secret" | OGM_PREVIEW_GAME="$(basename "$(dirname "$OGM_HOOK_SECRET_FILE")")" OGM_PREVIEW_TICKET="$ticket" OGM_PREVIEW_GRANTS="$(dirname "$OGM_HOOK_SECRET_FILE")/preview-grants" node -e '
      const fs=require("node:fs"), c=require("node:crypto"), ticket=process.env.OGM_PREVIEW_TICKET, game=process.env.OGM_PREVIEW_GAME;
      if(!/^[1-9]\d{0,15}$/.test(ticket)||!/^[A-Za-z0-9_-]{1,200}$/.test(game)) process.exit(1);
      const grant=c.randomUUID(), expires=Date.now()+7200000, workspace=c.createHash("sha256").update(process.cwd()).digest("hex");
      fs.mkdirSync(process.env.OGM_PREVIEW_GRANTS,{recursive:true,mode:0o700});
      fs.writeFileSync(process.env.OGM_PREVIEW_GRANTS+"/"+workspace+".json",JSON.stringify({ticket,grant,game,expires}),{mode:0o600});
      const payload=Buffer.from(JSON.stringify({ticket,grant,game,expires})).toString("base64url");
      process.stdout.write(payload+"."+c.createHmac("sha256",fs.readFileSync(0,"utf8")).update("preview:"+payload).digest("base64url"));
    ' || true)"
  fi
  workspace_root="$root"
  source_clean() {
    local runtime_dir ignored status
    local -a generated=() ignored_generated=()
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
  # Only the host wrapper sees daemon credentials; game commands run without external network access.
  game_package() {
    local runtime result denied allowed sandbox_launcher path_entry canonical safe_path=''
    local -a path_entries=()
    IFS=: read -r -a path_entries <<< "$PATH"
    for path_entry in "${path_entries[@]}"; do
      case "$path_entry" in /*) ;; *) continue ;; esac
      [ -d "$path_entry" ] || continue
      canonical="$(cd -P -- "$path_entry" && pwd -P)" || continue
      case "$path_entry/" in "$workspace_root/"*) continue ;; esac
      case "$canonical/" in "$workspace_root/"*) continue ;; esac
      safe_path="${safe_path:+$safe_path:}$canonical"
    done
    [ -n "$safe_path" ] || { echo "trusted sandbox PATH unavailable" >&2; return 1; }
    local PATH="$safe_path"
    local -a sandbox_args=()
    local -a network_args=(--sandbox-state-disable-network) test_runner=()
    local -a deadline=() package_env=()
    if [ "$build_manager" = npm ]; then
      deadline=(timeout -k 5s 1800s)
      package_env=(NODE_ENV=production)
    fi
    trusted_sandbox_tool() {
      node -e '
        const fs=require("node:fs"), path=require("node:path"), root=fs.realpathSync(process.argv[1]), name=process.argv[2];
        const inside=(p)=>{const r=path.relative(root,p);return r==="" || (r!==".." && !r.startsWith(".."+path.sep) && !path.isAbsolute(r))};
        for (const dir of (process.env.PATH || "").split(path.delimiter)) {
          if (!path.isAbsolute(dir)) continue;
          const candidate=path.join(dir,name);
          try {const actual=fs.realpathSync(candidate);if(inside(candidate) || inside(actual) || !fs.statSync(actual).isFile())continue;fs.accessSync(actual,fs.constants.X_OK);process.stdout.write(actual);process.exit(0)} catch {}
        }
        process.exit(1);
      ' "$workspace_root" "$1"
    }
    sandbox_launcher="$(trusted_sandbox_tool codex)" || { echo "trusted codex sandbox unavailable" >&2; return 1; }
    if [ -n "${stage:-}" ]; then
      denied="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$stage")"
      sandbox_args+=(-c "permissions.gamebuilder.filesystem.${denied}=\"deny\"")
    fi
    if [ -e "$workspace_root/.git" ]; then
      denied="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$workspace_root/.git")"
      sandbox_args+=(-c "permissions.gamebuilder.filesystem.${denied}=\"read\"")
    fi
    if [ "$root" = "$workspace_root" ]; then
      # env -i below provides only the build environment. The daemon's core policy drops those variables.
      sandbox_args+=(-c 'shell_environment_policy.inherit="all"')
      denied="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$root/.gm")"
      sandbox_args+=(-c "permissions.gamebuilder.filesystem.${denied}=\"deny\"")
      local ogm_config archive_deny="$archive_root"
      ogm_config="$(/usr/bin/realpath -m -- "$HOME/.config/ogm")" || return 1
      # Bubblewrap cannot place a second deny mount inside the masked OGM config directory.
      case "$archive_root/" in "$ogm_config/"*) archive_deny="$ogm_config" ;; esac
      denied="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$archive_deny")"
      sandbox_args+=(-c "permissions.gamebuilder.filesystem.${denied}=\"deny\"")
      for denied in "${private_asset_stores[@]}"; do
        denied="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$denied")"
        sandbox_args+=(-c "permissions.gamebuilder.filesystem.${denied}=\"deny\"")
      done
      for allowed in "$asset_stage" "$cache_stage" "$npm_cache_stage"; do
        allowed="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$allowed")"
        sandbox_args+=(-c "permissions.gamebuilder.filesystem.${allowed}=\"write\"")
      done
      for denied in "$root/.claude/skills" "$root/.codex/skills" "$root/.agents/skills" \
        "$root/logs" "$root/.aiur-runtime" "$root/.claude/settings.local.json"; do
        [ -e "$denied" ] || continue
        denied="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$denied")"
        sandbox_args+=(-c "permissions.gamebuilder.filesystem.${denied}=\"deny\"")
      done
    fi
    if [ "$root" = "$workspace_root" ] && [ "${needs_test_build:-0}" = 1 ] &&
      [ "$#" = 2 ] && [ "$1" = run ] && [ "$2" = test ]; then
      # gm test serves its test build on loopback and writes a report that is not source.
      local namespace_launcher namespace_shell loopback_setup
      if ! namespace_launcher="$(trusted_sandbox_tool unshare)" ||
        ! namespace_shell="$(trusted_sandbox_tool sh)" || ! loopback_setup="$(trusted_sandbox_tool ip)"; then
        echo "trusted loopback namespace tools unavailable" >&2
        return 1
      fi
      sandbox_args+=(-c 'permissions.gamebuilder.network.enabled=true')
      network_args=()
      test_runner=("$namespace_launcher" -rn "$namespace_shell" -c 'ip=$1; shift; "$ip" link set lo up && exec "$@"' sh "$loopback_setup")
    fi
    runtime="$(mktemp -d "$root/.gm-publish-tmp.XXXXXXXX")" || return 1
    if [ "${#test_runner[@]}" != 0 ]; then
      if [ "$build_manager" = npm ]; then set -- "$@" --; fi
      set -- "$@" --out "$runtime/test-reports"
    fi
    result=0
    run_game_sandbox() {
      env -i PATH="$PATH" HOME="$HOME" CODEX_HOME="${CODEX_HOME:-}" \
        TMPDIR="$runtime" XDG_RUNTIME_DIR="$runtime" COREPACK_HOME="${COREPACK_HOME:-}" \
        OGM_ASSETS_ROOT="${asset_stage:-}" OGM_BLOB_ROOT="${asset_stage:-}/blob-store" \
        GM_ASSET_CACHE_DIR="${cache_stage:-}" GM_VERIFY_SOFTWARE_GL="${GM_VERIFY_SOFTWARE_GL:-}" \
        OGM_BUILD_OUTPUT_DIR="$root/dist" npm_config_cache="${npm_cache_stage:-}" npm_config_logs_max=0 \
        "${package_env[@]}" "${deadline[@]}" "$sandbox_launcher" sandbox "${sandbox_args[@]}" -P gamebuilder "${network_args[@]}" -C "$root" -- "${test_runner[@]}" "$build_manager" "$@"
    }
    if [ "$root" = "$workspace_root" ]; then
      (exec {fork_lock_fd}<&-; run_game_sandbox "$@") || result=$?
    else
      run_game_sandbox "$@" || result=$?
    fi
    rm -rf "$runtime"
    return "$result"
  }
  # Build what the workspace holds now; a stale dist/ from an earlier run never leaves it.
  if [ -n "$ticket" ] && [ -n "$secret" ]; then
    sha="$(git rev-parse HEAD)"
    context="$(curl -fsS --max-time 20 -H "Authorization: Bearer ${secret}" -H "X-OGM-Preview-Token: ${preview_token}" -H "X-OGM-Workspace: ${workspace_hash}" -H "x-gm-sha: $sha" \
      "${OGM_INTERNAL_URL:-http://127.0.0.1:0}/internal/jobs/by-ticket/${ticket}/publish-context")" || context=''
    game_path="$(printf '%s' "$context" | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{const p=JSON.parse(s).path;if(p===null || p==="")return;if(typeof p==="string" && !p.startsWith("/") && !p.split("/").includes("..")){process.stdout.write(p);return}}catch{}process.stdout.write("__INVALID__")})')"
    visibility="$(printf '%s' "$context" | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{const v=JSON.parse(s).visibility;if(v==="public" || v==="private")process.stdout.write(v)}catch{}})')"
    game_slug="$(printf '%s' "$context" | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{const v=JSON.parse(s).slug;if(typeof v==="string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v))process.stdout.write(v)}catch{}})')"
    repository_hash="$(printf '%s' "$context" | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{const v=JSON.parse(s).repositoryHash;if(typeof v==="string" && /^[a-f0-9]{64}$/.test(v))process.stdout.write(v)}catch{}})')"
    game_root="$root"
    if [ -n "$game_path" ]; then
      game_root=''
      if [ "$game_path" != '__INVALID__' ] && [ -f "$root/$game_path/package.json" ]; then
        candidate="$(realpath "$root/$game_path")"
        case "$candidate" in "$root"|"$root"/*) game_root="$candidate" ;; esac
      fi
    elif [ ! -f "$root/manifest.json" ] && [ ! -f "$root/gm.manifest.json" ] && [ ! -e "$root/.ogm-build.json" ]; then
      game_root=''
    fi
    if [ -z "$game_root" ] || [ -z "$visibility" ]; then
      echo "game publish context unavailable: nothing uploaded" >&2
      exit 0
    fi
    cd "$game_root"
    root="$game_root"
    private_asset_stores=()
    if [ "$root" = "$workspace_root" ]; then
      resolve_asset_store() {
        local configured="$1" lexical canonical path
        [ -n "$configured" ] || return 1
        lexical="$(/usr/bin/realpath -ms -- "$configured")" || return 1
        canonical="$(/usr/bin/realpath -m -- "$configured")" || return 1
        for path in "$lexical" "$canonical"; do
          [[ "$path" != / && "$path/" != "$workspace_root/"* && "$workspace_root/" != "$path/"* ]] || return 1
        done
        printf '%s' "$canonical"
      }
      canonical_assets="$(resolve_asset_store "$publish_assets")" || {
        echo "unsafe configured asset store: nothing uploaded" >&2
        exit 0
      }
      publish_assets="$canonical_assets"
      private_asset_stores+=("$canonical_assets")
      if [ -n "$publish_blobs" ]; then
        canonical_blobs="$(resolve_asset_store "$publish_blobs")" || {
          echo "unsafe configured blob store: nothing uploaded" >&2
          exit 0
        }
        if [[ "$canonical_assets/" = "$canonical_blobs/"* ]]; then
          private_asset_stores=("$canonical_blobs")
        elif [[ "$canonical_blobs/" != "$canonical_assets/"* ]]; then
          private_asset_stores+=("$canonical_blobs")
        fi
      fi
    fi
    build_manager=pnpm
    if [ "$root" = "$workspace_root" ] && [ -e .ogm-build.json ]; then
      if node -e 'const fs=require("node:fs"); try {const s=fs.lstatSync(".ogm-build.json"); if(!s.isFile() || s.size>8192) process.exit(1); const r=JSON.parse(fs.readFileSync(".ogm-build.json","utf8")); if(!r || Array.isArray(r) || Object.keys(r).some(k=>k!=="version" && k!=="packageManager") || r.version!==1 || r.packageManager!=="npm" || (!fs.existsSync("package-lock.json") && !fs.existsSync("npm-shrinkwrap.json"))) process.exit(1)} catch {process.exit(1)}'; then
        build_manager=npm
      else
        echo "invalid standalone build recipe: nothing uploaded" >&2
        exit 0
      fi
    fi
    generated_ready=1
    if [ "$root" = "$workspace_root" ]; then
      mkdir -p "$root/.gm"
      [ "$(realpath "$root/.gm")" = "$root/.gm" ] || { echo "unsafe workspace scratch" >&2; exit 0; }
      exec {fork_lock_fd}<"$root/.gm"
      /usr/bin/flock -n "$fork_lock_fd" || { echo "another standalone build is running" >&2; exit 0; }
      prepare_history_root() {
        archive_parent="$(cd -P "$(dirname "$OGM_HOOK_SECRET_FILE")" && pwd -P)" || return 1
        case "$archive_parent/" in "$workspace_root/"*) return 1 ;; esac
        archive_root="$archive_parent/generated-asset-history"
        case "$workspace_root/" in "$archive_root/"*) return 1 ;; esac
        mkdir -p -m 700 "$archive_root" || return 1
        [ "$(realpath "$archive_root")" = "$archive_root" ] || return 1
        chmod 700 "$archive_root" || return 1
      }
      prepare_history_root || { echo "persistent generated asset backup unavailable: nothing uploaded" >&2; exit 1; }
      generated_stash="$(mktemp -d "$archive_root/$workspace_hash-publish-XXXXXXXX")" || exit 1
      asset_stash_script='
        const fs=require("node:fs"), path=require("node:path"), cp=require("node:child_process");
        const [action,root,stash,git]=process.argv.slice(1), manifest=path.join(stash,"manifest.json");
        function parent(name,create) {
          let p=root;
          for(const part of name.split("/").slice(0,-1)) {
            p=path.join(p,part);
            if(create && !fs.existsSync(p)) fs.mkdirSync(p);
            if(!fs.lstatSync(p).isDirectory()) throw Error("unsafe generated asset parent");
          }
        }
        function same(a,b) {
          const x=fs.lstatSync(a), y=fs.lstatSync(b);
          if(x.isSymbolicLink() || y.isSymbolicLink()) return x.isSymbolicLink() && y.isSymbolicLink() && fs.readlinkSync(a)===fs.readlinkSync(b);
          if(!x.isFile() || !y.isFile() || x.size!==y.size || x.mode!==y.mode) return false;
          const first=fs.openSync(a,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
          try {const second=fs.openSync(b,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try {const p=Buffer.alloc(65536),q=Buffer.alloc(65536);while(true){const n=fs.readSync(first,p),m=fs.readSync(second,q);if(n!==m || !p.subarray(0,n).equals(q.subarray(0,m)))return false;if(!n)return true}} finally {fs.closeSync(second)}} finally {fs.closeSync(first)}
        }
        if(action==="save") {
          const records=[]; fs.writeFileSync(manifest,"[]");
          const tracked=cp.execFileSync(git,["-C",root,"ls-files","-z","--","public/a","public/assets"],{encoding:"utf8"}).split("\0").filter(Boolean);
          fs.writeFileSync(path.join(stash,"tracked.json"),JSON.stringify(tracked));
          for(const name of tracked) {
            if(!(name.startsWith("public/a/") || name.startsWith("public/assets/")) || name.split("/").includes("..")) throw Error("unsafe tracked asset path");
            parent(name,false); const source=path.join(root,name), s=fs.lstatSync(source);
            if(!s.isFile() && !s.isSymbolicLink()) throw Error("unsafe tracked asset file");
            const backup=path.join(stash,"tracked",name); fs.mkdirSync(path.dirname(backup),{recursive:true});
            fs.cpSync(source,backup,{dereference:false,verbatimSymlinks:true,preserveTimestamps:true,force:false,errorOnExist:true});
          }
          const names=cp.execFileSync(git,["-C",root,"ls-files","-z","--others","--ignored","--exclude-standard","--","public/a","public/assets"],{encoding:"utf8"}).split("\0").filter(Boolean);
          for(const name of names) {
            if(!(name.startsWith("public/a/") || name.startsWith("public/assets/")) || name.split("/").includes("..")) throw Error("unsafe generated asset path");
            parent(name,false); const source=path.join(root,name), s=fs.lstatSync(source);
            if(!s.isFile() && !s.isSymbolicLink()) throw Error("unsafe generated asset file");
            const backup=path.join(stash,"files",name); fs.mkdirSync(path.dirname(backup),{recursive:true});
            fs.cpSync(source,backup,{dereference:false,verbatimSymlinks:true,preserveTimestamps:true,force:false,errorOnExist:true});
            records.push(name); fs.writeFileSync(manifest,JSON.stringify(records));
          }
          for(const name of tracked) if(!same(path.join(root,name),path.join(stash,"tracked",name))) throw Error("tracked asset changed while saving it");
          for(const name of records) if(!same(path.join(root,name),path.join(stash,"files",name))) throw Error("generated asset changed while saving it");
          for(const name of records) fs.unlinkSync(path.join(root,name));
        } else {
          const conflicts=[];
          for(const name of JSON.parse(fs.readFileSync(manifest,"utf8"))) {
            const backup=path.join(stash,"files",name); try {fs.lstatSync(backup)} catch(e) {if(e.code==="ENOENT")continue;throw e}
            parent(name,true); const target=path.join(root,name);
            try {fs.lstatSync(target);if(!same(target,backup))conflicts.push(name)}
            catch(e) {if(e.code!=="ENOENT")throw e;fs.cpSync(backup,target,{dereference:false,verbatimSymlinks:true,preserveTimestamps:true,force:false,errorOnExist:true})}
          }
          for(const name of JSON.parse(fs.readFileSync(path.join(stash,"tracked.json"),"utf8"))) {
            parent(name,false);
            const source=path.join(root,name), backup=path.join(stash,"tracked",name);
            if(!same(source,backup)) {
              const changed=path.join(stash,"changed-tracked",name); fs.mkdirSync(path.dirname(changed),{recursive:true});
              fs.cpSync(source,changed,{dereference:false,verbatimSymlinks:true,preserveTimestamps:true,force:false,errorOnExist:true});
              conflicts.push(name);
            }
          }
          if(conflicts.length)fs.writeFileSync(path.join(stash,"conflicts.json"),JSON.stringify(conflicts));
        }
      '
      restore_generated() {
        local restore_ok=1
        node -e "$asset_stash_script" restore "$root" "$generated_stash" || restore_ok=0
        if [ "$restore_ok" = 0 ] || ! node -e 'const fs=require("node:fs"), d=process.argv[1]; try { if(JSON.parse(fs.readFileSync(d+"/manifest.json")).length || JSON.parse(fs.readFileSync(d+"/tracked.json")).length)process.exit(1) } catch {process.exit(1)}' "$generated_stash"; then
          echo "previous generated assets retained on the daemon host" >&2
        else
          rm -rf "$generated_stash"
        fi
        [ "$restore_ok" = 1 ]
      }
      trap restore_generated EXIT
      node -e "$asset_stash_script" save "$root" "$generated_stash" "$host_git_real" || generated_ready=0
    fi
    source_result=passed
    if [ "$generated_ready" != 1 ] || ! source_clean; then
      source_result=failed
      echo "game source is not clean at the recorded commit: nothing uploaded" >&2
      echo "commit untracked source files or ignore/remove generated public asset outputs" >&2
    fi
    if [ "$source_result" = passed ] && ! package_scripts="$(node -e '
      const fs=require("node:fs");
      let fd;
      try {
        fd=fs.openSync("package.json",fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
        if(!fs.fstatSync(fd).isFile()) throw Error("invalid package file");
        const scripts=JSON.parse(fs.readFileSync(fd,"utf8")).scripts;
        const build=typeof scripts?.build==="string" ? scripts.build : "";
        const test=typeof scripts?.test==="string" ? scripts.test : "";
        const npmTestBuild=typeof scripts?.["ogm:test-build"]==="string" && scripts["ogm:test-build"].trim()!=="";
        process.stdout.write(JSON.stringify({build,test,npmTestBuild}));
      } catch { process.exitCode=1; }
      finally { if(fd!==undefined) fs.closeSync(fd); }
    ')"; then
      source_result=failed
      echo "game package.json must be a regular JSON file: nothing uploaded" >&2
    fi
    skill_hash="$(cd "$workspace_root" && skill_fingerprint)" || source_result=failed
    rm -rf dist
    mkdir -p "$root/.gm"
    if [ "$(realpath "$root/.gm")" != "$root/.gm" ]; then
      echo "game scratch directory is not contained: nothing uploaded" >&2
      exit 0
    fi
    asset_stage="$(mktemp -d "$root/.gm/publish-assets.XXXXXXXX")"
    cache_stage="$(mktemp -d "$root/.gm/publish-cache.XXXXXXXX")"
    npm_cache_stage="$(mktemp -d "$root/.gm/publish-npm-cache.XXXXXXXX")"
    assets_ready=0
    asset_stage_result=not-run
    asset_stage_blobs="$publish_blobs"
    asset_stage_flags=()
    if [ "$root" = "$workspace_root" ]; then
      asset_stage_blobs=''
      asset_stage_flags+=(--standalone)
    fi
    if [ "$source_result" = passed ]; then asset_stage_result=failed; fi
    if [ "$source_result" = passed ] && [ -n "$publish_helper" ] && [ -f "$publish_helper" ] &&
      node "$publish_helper" "$root" "$asset_stage" "$publish_assets" "$asset_stage_blobs" "$visibility" "${asset_stage_flags[@]}" >&2; then
      assets_ready=1
      asset_stage_result=passed
    elif [ "$source_result" = passed ]; then
      echo "game asset staging failed: nothing uploaded" >&2
    fi
    test_result=not-run
    test_mode_result=not-run
    test_config_result=not-run
    test_artifact_hash=''
    test_build_hash=''
    stage=''
    build_output_safe() {
      node -e '
        const fs=require("node:fs"), path=require("node:path");
        const root=process.argv[1];
        function regularTree(dir) {
          for(const entry of fs.readdirSync(dir)) {
            const child=path.join(dir,entry), stat=fs.lstatSync(child);
            if(stat.isDirectory()) regularTree(child);
            else if(!stat.isFile() || stat.nlink!==1) throw Error("invalid build entry");
          }
        }
        try {
          if(!fs.lstatSync(root).isDirectory() || fs.realpathSync(root)!==root) throw Error("invalid build directory");
          regularTree(root);
        } catch { process.exit(1); }
      ' "$1"
    }
    build_hash() {
      tar --sort=name --mtime='UTC 1970-01-01' --owner=0 --group=0 --numeric-owner -cf - -C "$1" . | sha256sum | cut -d ' ' -f 1
    }
    snapshot_result=not-run
    integrity_result=not-run
    production_hash=''
    build_result=not-run
    install_result=not-run
    install_ready=1
    if [ "$assets_ready" = 1 ] && [ "$build_manager" = npm ]; then
      install_result=failed
      if [ -z "$game_slug" ] || [ -z "$repository_hash" ]; then install_ready=0; fi
      if [ "$install_ready" = 1 ]; then
        node -e '
          const fs=require("node:fs"), path=require("node:path");
          const [source, dest]=process.argv.slice(1);
          try {
            if (!fs.existsSync(source)) process.exit(0);
            if (fs.realpathSync(source)!==source || !fs.lstatSync(source).isDirectory()) throw Error("unsafe npm cache source");
            const copy=(a,b)=>{const s=fs.lstatSync(a);if(s.isDirectory()){fs.mkdirSync(b,{recursive:true});for(const n of fs.readdirSync(a))copy(path.join(a,n),path.join(b,n))}else if(s.isFile())fs.copyFileSync(a,b)};
            copy(source,dest);
          } catch { process.exit(1); }
        ' "$HOME/.config/ogm/npm-cache/$repository_hash/$game_slug" "$npm_cache_stage" || install_ready=0
      fi
      if [ "$install_ready" = 1 ] && game_package ci --offline --include=dev --no-audit --no-fund >&2; then
        install_result=passed
      else
        install_ready=0
      fi
    fi
    build_options=()
    if [ "$assets_ready" = 1 ] && [ "$install_ready" = 1 ]; then
      build_result=failed
      if [ "$root" = "$workspace_root" ] && [ "$build_manager" = pnpm ]; then
        build_script="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).build)' "$package_scripts")"
        [[ "$build_script" == *--base* ]] || build_options+=(--base=./)
        [[ "$build_script" == *--mode* ]] || build_options+=(--mode=published)
      fi
    fi
    # npm lifecycle scripts can write dist during install. Only the build should supply its output.
    if [ "$assets_ready" = 1 ] && [ "$install_ready" = 1 ] &&
       { [ "$build_manager" != npm ] || rm -rf dist; } && game_package run build "${build_options[@]}" >&2; then
      build_result=passed
      snapshot_result=failed
      if build_output_safe "$root/dist"; then
        stage="$(mktemp -d)"
        snapshot="$stage/dist"
        if cp -PR --preserve=mode dist "$snapshot" && build_output_safe "$snapshot" && production_hash="$(build_hash "$snapshot")"; then
          snapshot_result=passed
          if [ "$build_manager" != npm ] && [ -f manifest.json ] && [ "$(realpath manifest.json)" = "$root/manifest.json" ]; then
            # Keep source metadata and use only the gallery path emitted by the build.
            node -e '
              const fs = require("node:fs"), target = process.argv[1];
              const read = (path) => {
                const value = JSON.parse(fs.readFileSync(path, "utf8"));
                if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid manifest");
                return value;
              };
              const source = read("manifest.json"), stat = fs.lstatSync(target, {throwIfNoEntry: false});
              if (stat && !stat.isFile()) throw new Error("invalid built manifest");
              const built = stat ? read(target) : {};
              delete source.uiLibrary;
              if (typeof built.uiLibrary === "string") source.uiLibrary = built.uiLibrary;
              fs.writeFileSync(target, JSON.stringify(source, null, 2) + "\n", {flag: stat ? "w" : "wx"});
            ' "$snapshot/manifest.json" || snapshot_result=failed
          fi
          for file in design/design.json achievements.json assets.lock.json; do
            if [ "$build_manager" = npm ] && [ "$file" != assets.lock.json ]; then continue; fi
            if [ -f "$file" ] && [ "$(realpath "$file")" = "$root/$file" ]; then
              mkdir -p "$snapshot/$(dirname "$file")" && cp -P "$file" "$snapshot/$file" || snapshot_result=failed
            fi
          done
        fi
      fi
      test_script="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).test)' "$package_scripts")"
      needs_test_build="$(node -e 'process.stdout.write(/^\s*gm\s+test(?:\s|$)/u.test(process.argv[1]) ? "1" : "0")' "$test_script")"
      if [ "$needs_test_build" = 1 ]; then
        if node -e 'const words=process.argv[1].trim().split(/\s+/); if(words.shift()!=="gm" || words.shift()!=="test")process.exit(1); while(words.length){const word=words.shift();if(word==="--json")continue;const m=/^--(inputs|ticks|deadline|out)(?:=([A-Za-z0-9_./:-]+))?$/.exec(word);if(!m)process.exit(1);const value=m[2] ?? words.shift();if(!value || value.startsWith("-") || !/^[A-Za-z0-9_./:-]+$/.test(value))process.exit(1)}' "$test_script"; then
          test_config_result=passed
        else
          test_config_result=failed
          echo "gm test must use the default dist directory and simple arguments" >&2
        fi
        if [ "$build_manager" = npm ] && ! node -e 'if(!JSON.parse(process.argv[1]).npmTestBuild)process.exit(1)' "$package_scripts"; then
          test_config_result=failed
          echo "an npm fork using gm test needs an ogm:test-build script" >&2
        fi
      fi
      if [ "$snapshot_result" = passed ] && [ "$needs_test_build" = 1 ] && [ "$test_config_result" = passed ]; then
        test_mode_result=failed
        if { [ "$root" != "$workspace_root" ] || rm -rf dist; } &&
          { { [ "$build_manager" = npm ] && game_package run ogm:test-build >&2; } ||
            { [ "$build_manager" = pnpm ] && game_package exec vite build --mode test --base=./ >&2; }; } && build_output_safe "$root/dist"; then
          test_archive="$(mktemp)"
          if tar --format=ustar -czf "$test_archive" -C dist . && test_build_hash="$(build_hash dist)"; then
            test_artifact_hash="$(sha256sum "$test_archive" | cut -d ' ' -f 1)"
            test_mode_result=passed
          fi
          rm -f "$test_archive"
        fi
      fi
      if [ "$snapshot_result" = passed ] && [ "$test_mode_result" != failed ] && [ "$test_config_result" != failed ]; then
        test_result=failed
        if game_package run test >&2; then test_result=passed; fi
      fi
      if [ "$test_result" = passed ]; then
        integrity_result=passed
        if ! build_output_safe "$root/dist" || ! after_hash="$(build_hash dist)" ||
           [ "$after_hash" != "${test_build_hash:-$production_hash}" ]; then
          integrity_result=failed
        fi
      fi
      if [ "$test_result" != passed ] || [ "$snapshot_result" != passed ] || [ "$integrity_result" = failed ]; then
        rm -rf dist
        echo "game checks failed: nothing uploaded" >&2
      fi
    else
      rm -rf dist
      if [ "$build_result" = failed ]; then echo "build failed: nothing uploaded" >&2; fi
    fi
    if [ "$source_result" = passed ] && { ! source_clean built || [ "$(cd "$workspace_root" && skill_fingerprint)" != "$skill_hash" ]; }; then
      source_result=failed
      echo "game source changed during checks: nothing uploaded" >&2
    fi
    if [ "$root" = "$workspace_root" ]; then
      if ! restore_generated; then source_result=failed; fi
      trap - EXIT
    fi
    artifact_hash=''
    if [ "$source_result" = passed ] && [ "$test_result" = passed ] && [ "$snapshot_result" = passed ] && [ "$integrity_result" = passed ]; then
      if tar --format=ustar -czf "$stage.tgz" -C "$snapshot" .; then
        artifact_hash="$(sha256sum "$stage.tgz" | cut -d ' ' -f 1)"
      fi
    fi
    checks="$(node -e 'const [gitSha,build,mode,test,snapshot,integrity,hash,testHash,needsTestBuild,config,assets,source,manager,install]=process.argv.slice(1);const checks=[];for(const [name,result] of [["source integrity",source],["asset staging",assets],["dependency install",install],[manager+" run build",build],["production snapshot",snapshot],["test configuration",config],["test-mode build",mode],[manager+" run test",test],["production build integrity",integrity]])if(result!=="not-run")checks.push({name,result});console.log(JSON.stringify({gitSha,surface:"game",sizes:test==="passed" && needsTestBuild==="1"?["390x844","1180x820"]:[],checks,...(hash?{artifactSha256:hash}:{}),...(testHash?{testArtifactSha256:testHash}:{})}))' "$sha" "$build_result" "$test_mode_result" "$test_result" "$snapshot_result" "$integrity_result" "$artifact_hash" "$test_artifact_hash" "${needs_test_build:-0}" "$test_config_result" "$asset_stage_result" "$source_result" "$build_manager" "$install_result")"
    answer="$(curl -fsS --max-time 20 -X POST -H "Authorization: Bearer ${secret}" -H "X-OGM-Preview-Token: ${preview_token}" -H "X-OGM-Workspace: ${workspace_hash}" -H "x-gm-sha: $sha" -H "content-type: application/json" --data-binary "$checks" "${OGM_INTERNAL_URL:-http://127.0.0.1:0}/internal/jobs/by-ticket/${ticket}/publish-checks")" || answer=''
    check_id="$(printf '%s' "$answer" | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{try{const r=JSON.parse(s);if(r.result==="passed" && typeof r.id==="string")process.stdout.write(r.id)}catch{}})')"
    if [ -n "$check_id" ] && [ -n "$artifact_hash" ]; then
      status="$(curl -sS --max-time 120 --retry 3 --retry-connrefused -o /dev/null -w '%{http_code}' -X POST \
        -H "Authorization: Bearer ${secret}" -H "X-OGM-Preview-Token: ${preview_token}" -H "X-OGM-Workspace: ${workspace_hash}" -H "x-gm-sha: $sha" -H "x-gm-check-id: $check_id" -H "content-type: application/gzip" \
        --data-binary @"$stage.tgz" "${OGM_INTERNAL_URL:-http://127.0.0.1:0}/internal/jobs/by-ticket/${ticket}/build")"
      echo "build upload: HTTP ${status:-000}" >&2
    else
      echo "game checks not recorded: nothing uploaded" >&2
    fi
    if [ -n "$stage" ]; then rm -rf "$stage" "$stage.tgz"; fi
    rm -rf "$asset_stage" "$cache_stage" "$npm_cache_stage"
  fi
  if [ -n "${OGM_HOOK_SECRET_FILE:-}" ]; then
    OGM_PREVIEW_GRANTS="$(dirname "$OGM_HOOK_SECRET_FILE")/preview-grants" OGM_WORKSPACE_HASH="$workspace_hash" node -e 'require("node:fs").rmSync(process.env.OGM_PREVIEW_GRANTS+"/"+process.env.OGM_WORKSPACE_HASH+".json",{force:true})' || true
  fi
