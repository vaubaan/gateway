#!/usr/bin/env bash
# Has this commit already passed CI? (.github/workflows/ci.yml, job `plan`, step `verdict`;
# docs/decisions/ci-in-parallel-jobs-and-one-verdict-per-commit.md)
#
#   scripts/ci-verdict.sh <owner/repo> <commit sha> <this run's id>
#
# Prints `green=true` when a manual run (workflow_dispatch) of ci.yml on this very commit,
# other than this run, concluded `success`: a maintainer ran ci.yml in full on the release's
# commit before its tag, so the release gates reuse that verdict. Prints `green=false`
# otherwise, and when the runs cannot be read: then the run checks everything. No push starts
# ci.yml any more (docs/workflow/coding-workflow.md).
#
# Needs `gh` and a token that may read the repository's Actions runs (GH_TOKEN).
set -euo pipefail

repo=${1:?usage: scripts/ci-verdict.sh <owner/repo> <sha> <run id>}
sha=${2:?usage: scripts/ci-verdict.sh <owner/repo> <sha> <run id>}
run_id=${3:?usage: scripts/ci-verdict.sh <owner/repo> <sha> <run id>}

if ! answer=$(gh api --method GET "repos/${repo}/actions/workflows/ci.yml/runs" \
  -f head_sha="$sha" -f event=workflow_dispatch -f status=success -f per_page=20) ||
  ! runs=$(jq --arg sha "$sha" --argjson self "$run_id" -c \
    '[.workflow_runs[] | select(.id != $self and .head_sha == $sha and .event == "workflow_dispatch" and .conclusion == "success") | {branch: .head_branch, url: .html_url}]' \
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
