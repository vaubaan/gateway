#!/usr/bin/env bash
# Has this commit already passed CI? (.github/workflows/ci.yml, job `plan`, step `verdict`;
# docs/decisions/ci-in-parallel-jobs-and-one-verdict-per-commit.md)
#
#   scripts/ci-verdict.sh <owner/repo> <commit sha> <this run's id>
#
# Prints `green=true` when a push run of ci.yml on this very commit, other than this run,
# concluded `success`: the commit reached main by fast-forward to a branch that passed, so
# main (or a release of it) reuses that verdict. Prints `green=false` otherwise, and when
# the runs cannot be read: then the run checks everything.
#
# Needs `gh` and a token that may read the repository's Actions runs (GH_TOKEN).
set -euo pipefail

repo=${1:?usage: scripts/ci-verdict.sh <owner/repo> <sha> <run id>}
sha=${2:?usage: scripts/ci-verdict.sh <owner/repo> <sha> <run id>}
run_id=${3:?usage: scripts/ci-verdict.sh <owner/repo> <sha> <run id>}

if ! answer=$(gh api --method GET "repos/${repo}/actions/workflows/ci.yml/runs" \
  -f head_sha="$sha" -f event=push -f status=success -f per_page=20) ||
  ! runs=$(jq --arg sha "$sha" --argjson self "$run_id" -c \
    '[.workflow_runs[] | select(.id != $self and .head_sha == $sha and .event == "push" and .conclusion == "success") | {branch: .head_branch, url: .html_url}]' \
    <<<"$answer"); then
  echo "::warning title=No verdict to reuse::the runs of ${sha} could not be read; checking everything" >&2
  echo "green=false"
  exit 0
fi

count=$(jq 'length' <<<"$runs")
if [[ "$count" -gt 0 ]]; then
  first=$(jq -r '.[0] | "\(.branch) \(.url)"' <<<"$runs")
  echo "::notice title=Verdict reused::${sha} already passed every check: ${first}" >&2
  echo "green=true"
else
  echo "green=false"
fi
