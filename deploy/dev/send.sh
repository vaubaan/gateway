#!/usr/bin/env bash
# The agent's side of a deploy to the maintainers' host (handbook
# gateway-release-and-migration, "The host vps-rp"). Run from a checkout of the repository.
#
#   send.sh gateway <commit> <instance>...   send `git archive <commit>` and deploy it
#   send.sh broker <version>                 send oauth-broker-v<version> and start it
#   send.sh status | rollback <instance> | prune
#
# Environment:
#   VPS_HOST, VPS_USER   the host and the deploy user (its key in ~/.ssh, the host's in known_hosts)
#   MAIN_REF             main as GitHub has it, e.g. `github/main` after `git fetch github`;
#                        a commit that is not on it is refused (main only)
#   VPS_ROOT             the host's directory (default /srv/vaubaan)
set -euo pipefail

: "${VPS_HOST:?set VPS_HOST}"
: "${VPS_USER:?set VPS_USER}"
VPS_ROOT="${VPS_ROOT:-/srv/vaubaan}"

die() {
  printf 'send.sh: %s\n' "$*" >&2
  exit 1
}

remote() { ssh -o BatchMode=yes "$VPS_USER@$VPS_HOST" "$@"; }

# Unpack the tar read on stdin into <dir> on the host, once: an existing tree is kept.
# `-i`: the broker sends two archives in a row, each with its own end marker.
unpack_remote() {
  local dir="$1"
  remote "set -eu; d='$dir'; if [ -d \"\$d\" ]; then cat >/dev/null; echo \"send.sh: \$d already there\"; " \
    "else rm -rf \"\$d.part\"; mkdir -p \"\$d.part\"; tar -xi -C \"\$d.part\"; mv \"\$d.part\" \"\$d\"; fi"
}

on_main() {
  : "${MAIN_REF:?set MAIN_REF to main as GitHub has it (e.g. github/main)}"
  git rev-parse --verify --quiet "$MAIN_REF^{commit}" >/dev/null || die "no ref $MAIN_REF here"
  git merge-base --is-ancestor "$1" "$MAIN_REF" || die "$1 is not on $MAIN_REF: main only"
}

gateway() {
  local wanted="${1:-}"
  shift || true
  [ -n "$wanted" ] || die "gateway needs a commit"
  [ "$#" -gt 0 ] || die "gateway needs at least one instance"
  local instance
  for instance in "$@"; do
    [[ "$instance" =~ ^[a-z0-9][a-z0-9-]{0,62}$ ]] || die "bad instance name '$instance'"
  done
  local commit
  commit="$(git rev-parse --verify --quiet "$wanted^{commit}")" || die "no commit '$wanted' here"
  on_main "$commit"
  # The archive stamps apps/gateway/build-commit.txt (export-subst): /healthz names $commit.
  git archive --format=tar "$commit" | unpack_remote "$VPS_ROOT/trees/$commit"
  remote "$VPS_ROOT/trees/$commit/deploy/dev/host.sh" deploy "$commit" "$@"
}

broker() {
  local version="${1:-}"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "broker needs a version x.y.z"
  local tag="oauth-broker-v$version"
  git rev-parse --verify --quiet "refs/tags/$tag" >/dev/null || die "no tag $tag here"
  on_main "$tag^{commit}"
  local main
  main="$(git rev-parse "$MAIN_REF^{commit}")"
  # The broker's sources from its tag; the compose files and host.sh from main.
  {
    git archive --format=tar "$tag" apps/oauth-broker
    git archive --format=tar "$main" deploy/dev
  } | unpack_remote "$VPS_ROOT/trees/$tag"
  remote "$VPS_ROOT/trees/$tag/deploy/dev/host.sh" broker "$version"
}

command="${1:-}"
shift || true
case "$command" in
  gateway) gateway "$@" ;;
  broker) broker "$@" ;;
  status) remote "$VPS_ROOT/bin/host.sh" status ;;
  rollback)
    [[ "${1:-}" =~ ^[a-z0-9][a-z0-9-]{0,62}$ ]] || die "rollback needs an instance name"
    remote "$VPS_ROOT/bin/host.sh" rollback "$1"
    ;;
  prune) remote "$VPS_ROOT/bin/host.sh" prune ;;
  *) die "usage: send.sh gateway <commit> <instance>... | broker <version> | status | rollback <instance> | prune" ;;
esac
