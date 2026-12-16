#!/usr/bin/env python3
"""Fetch every PR created or merged in a window, with timeline, commits and files.

Usage: fetch_prs.py <owner/repo> <since YYYY-MM-DD> <until YYYY-MM-DD> <out.json>
Needs: gh (authenticated, read access). Splits the search by day to stay under
the 1000-result search cap.
"""
import json, subprocess, sys, datetime, time

REPO, SINCE, UNTIL, OUT = sys.argv[1:5]

Q = """
query($q:String!,$after:String){ search(query:$q,type:ISSUE,first:15,after:$after){
 pageInfo{hasNextPage endCursor}
 nodes{... on PullRequest{
  number title url author{login} headRefName baseRefName isDraft state
  createdAt mergedAt closedAt additions deletions changedFiles
  baseRefOid headRefOid mergeCommit{oid}
  labels(first:30){nodes{name}}
  files(first:100){totalCount nodes{path}}
  commits(first:100){totalCount nodes{commit{oid committedDate messageHeadline parents{totalCount}}}}
  timelineItems(first:200,itemTypes:[HEAD_REF_FORCE_PUSHED_EVENT,READY_FOR_REVIEW_EVENT,CONVERT_TO_DRAFT_EVENT,
     CLOSED_EVENT,REOPENED_EVENT,MERGED_EVENT,LABELED_EVENT,UNLABELED_EVENT,ISSUE_COMMENT,PULL_REQUEST_COMMIT]){
   totalCount
   nodes{__typename
    ... on HeadRefForcePushedEvent{createdAt actor{login}}
    ... on ReadyForReviewEvent{createdAt}
    ... on ConvertToDraftEvent{createdAt}
    ... on ClosedEvent{createdAt actor{login}}
    ... on ReopenedEvent{createdAt actor{login}}
    ... on MergedEvent{createdAt actor{login}}
    ... on LabeledEvent{createdAt label{name}}
    ... on UnlabeledEvent{createdAt label{name}}
    ... on IssueComment{createdAt author{login} body}
    ... on PullRequestCommit{commit{oid pushedDate committedDate}}
   }}
 }}}}
"""

def gh(q, after):
    args = ["gh", "api", "graphql", "-f", f"query={Q}", "-f", f"q={q}"]
    if after:
        args += ["-f", f"after={after}"]
    for i in range(5):
        p = subprocess.run(args, capture_output=True, text=True)
        if p.returncode == 0:
            return json.loads(p.stdout)
        sys.stderr.write(p.stderr[:300] + "\n")
        time.sleep(10 * (i + 1))
    raise SystemExit("gh failed")

prs = {}
d = datetime.date.fromisoformat(SINCE)
end = datetime.date.fromisoformat(UNTIL)
while d <= end:
    for kind in ("created", "merged"):
        q = f"repo:{REPO} is:pr {kind}:{d.isoformat()}"
        after = None
        while True:
            r = gh(q, after)["data"]["search"]
            for n in r["nodes"]:
                for c in n.get("timelineItems", {}).get("nodes", []):
                    if c["__typename"] == "IssueComment":
                        c["body"] = (c.get("body") or "")[:600]
                prs[n["number"]] = n
            if not r["pageInfo"]["hasNextPage"]:
                break
            after = r["pageInfo"]["endCursor"]
        sys.stderr.write(f"{REPO} {kind} {d}: total {len(prs)}\n")
    d += datetime.timedelta(days=1)

json.dump(sorted(prs.values(), key=lambda x: x["number"]), open(OUT, "w"))
print(len(prs))
