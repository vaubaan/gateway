#!/usr/bin/env bash
# The maintainers' host side of a deploy (handbook gateway-release-and-migration, "The host
# vps-rp"; ADR the-maintainers-gateways-run-on-one-docker-host-the-agent-drives-by-cli).
# Run by send.sh over ssh, from the tree it sent; `status`, `rollback` and `prune` also run
# from the copy every successful deploy installs as $VAUBAAN_HOST_ROOT/bin/host.sh.
#
#   host.sh deploy <commit> <instance>...   build the pair of <commit> once, then each
#                                           instance in turn; stop at the first failure
#   host.sh broker <version>                build and start the broker of oauth-broker-v<version>
#   host.sh rollback <instance>             start the instance's previous pair again
#   host.sh status                          each instance: pairs, container, commit served
#   host.sh env <instance> [<commit>]       the variables deploy/dev/compose.yaml needs for that
#                                           instance and pair (default: its current one), to
#                                           `eval` before a compose command by hand (a restore)
#   host.sh prune                           drop the trees, plugins directories and images no
#                                           instance's current or previous pair uses
#
# Layout under VAUBAAN_HOST_ROOT (default /srv/vaubaan):
#   trees/<commit>/                 `git archive <commit>` (send.sh)
#   trees/oauth-broker-v<version>/  apps/oauth-broker of that tag, deploy/dev of main
#   plugins/<commit>/               the pins of <commit>
#   instances/<instance>/gateway.env, current, previous
#   broker/broker.env
#   caddy/sites/<name>.caddy
#
# Exit codes: 0 done; 1 usage or a missing file; 2 a deploy failed and the previous pair
# serves again; 3 the new image migrated the store and does not serve (a pre-migration copy
# appeared): the previous pair is not started, since it cannot open a newer store, and the
# new one is left running or stopped, never in a restart loop; or the previous pair does
# not start either. A restore, under the operator's go (handbook, "A dev gateway", point 4).
set -euo pipefail

ROOT="${VAUBAAN_HOST_ROOT:-/srv/vaubaan}"
WAIT_SECONDS="${VAUBAAN_WAIT_SECONDS:-600}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { printf 'host.sh: %s\n' "$*"; }
die() {
  printf 'host.sh: %s\n' "$*" >&2
  exit 1
}

valid_commit() { [[ "$1" =~ ^[0-9a-f]{40}$ ]]; }
valid_name() { [[ "$1" =~ ^[a-z0-9][a-z0-9-]{0,62}$ ]]; }

# One deploy at a time on the host, whoever starts it.
take_lock() {
  mkdir -p "$ROOT"
  exec 9>"$ROOT/deploy.lock"
  flock -n 9 || die "another deploy holds $ROOT/deploy.lock"
}

image_of() { printf 'vaubaan-gateway:dev-%s' "$1"; }

compose_gateway() {
  local instance="$1" commit="$2"
  shift 2
  GATEWAY_INSTANCE="$instance" \
    GATEWAY_IMAGE="$(image_of "$commit")" \
    GATEWAY_PLUGINS_DIR="$ROOT/plugins/$commit" \
    GATEWAY_ENV_FILE="$ROOT/instances/$instance/gateway.env" \
    docker compose -p "$instance" -f "$ROOT/trees/$commit/deploy/dev/compose.yaml" "$@"
}

# The image and the plugins directory of one commit, built once.
build_pair() {
  local commit="$1" tree="$ROOT/trees/$1"
  [ -d "$tree" ] || die "no tree at $tree: send it with send.sh"
  local stamp
  stamp="$(cat "$tree/apps/gateway/build-commit.txt" 2>/dev/null || true)"
  [ "$stamp" = "$commit" ] || die "$tree is not \`git archive $commit\` (build-commit.txt: '$stamp')"

  if docker image inspect "$(image_of "$commit")" >/dev/null 2>&1; then
    say "image $(image_of "$commit") already built"
  else
    say "building $(image_of "$commit")"
    DOCKER_BUILDKIT=1 docker build -f "$tree/deploy/docker/Dockerfile" -t "$(image_of "$commit")" "$tree"
  fi

  local plugins="$ROOT/plugins/$commit"
  if [ -d "$plugins" ]; then
    say "plugins of $commit already written"
  else
    # In a container of the Dockerfile's own base image: no Node on the host, no new pin.
    local base
    base="$(sed -n 's/^FROM \([^ ]*\) AS base$/\1/p' "$tree/deploy/docker/Dockerfile")"
    [ -n "$base" ] || die "no \`FROM <image> AS base\` in $tree/deploy/docker/Dockerfile"
    local part="$ROOT/plugins/.part-$commit"
    rm -rf "$part"
    mkdir -p "$part"
    say "writing the plugins of $commit"
    docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
      -v "$tree:/src" -v "$part:/out" -w /src "$base" \
      sh -c 'npm ci --ignore-scripts --no-audit --no-fund && npm run plugins:pins -- --out /out'
    mv "$part" "$plugins"
  fi
}

# The pre-migration copies on the instance's volume, one per line: a one-off container of
# the pair, its entrypoint replaced, the gateway not started.
pre_migration_copies() {
  compose_gateway "$1" "$2" run --rm --no-deps -T --entrypoint sh gateway \
    -c 'ls -1 /data/pre-migration 2>/dev/null || true' 2>/dev/null || true
}

# What /healthz of the running instance names as its commit.
served_commit() {
  local instance="$1" commit="$2"
  compose_gateway "$instance" "$commit" exec -T gateway node -e \
    "fetch('http://127.0.0.1:3000/healthz').then(r=>r.json()).then(j=>process.stdout.write(String(j.commit))).catch(()=>process.exit(1))" \
    2>/dev/null || true
}

# Start one pair on one instance and check it serves that commit.
start_pair() {
  local instance="$1" commit="$2"
  if ! compose_gateway "$instance" "$commit" up -d --wait --wait-timeout "$WAIT_SECONDS"; then
    say "$instance: $commit did not become healthy"
    compose_gateway "$instance" "$commit" logs --no-color --tail 80 gateway || true
    return 1
  fi
  local served
  served="$(served_commit "$instance" "$commit")"
  # /healthz names the commit short (7 characters): a prefix of the full sha.
  if [ "${#served}" -lt 7 ] || [[ "$commit" != "$served"* ]]; then
    say "$instance: /healthz names '$served', not $commit"
    return 1
  fi
}

read_pair() { cat "$ROOT/instances/$1/$2" 2>/dev/null || true; }

deploy() {
  local commit="${1:-}"
  shift || true
  valid_commit "$commit" || die "deploy needs a full commit (40 hex), got '$commit'"
  [ "$#" -gt 0 ] || die "deploy needs at least one instance"
  local instance
  for instance in "$@"; do
    valid_name "$instance" || die "bad instance name '$instance'"
    [ -f "$ROOT/instances/$instance/gateway.env" ] || die "no $ROOT/instances/$instance/gateway.env"
  done

  take_lock
  build_pair "$commit"

  for instance in "$@"; do
    local current previous
    current="$(read_pair "$instance" current)"
    if [ "$current" = "$commit" ]; then
      say "$instance: already on $commit"
      continue
    fi
    say "$instance: ${current:-nothing} -> $commit"
    local copies_before
    copies_before="$(pre_migration_copies "$instance" "$commit")"
    if start_pair "$instance" "$commit"; then
      [ -n "$current" ] && printf '%s\n' "$current" >"$ROOT/instances/$instance/previous"
      printf '%s\n' "$commit" >"$ROOT/instances/$instance/current"
      say "$instance: serves $commit"
      continue
    fi
    if [ "$(pre_migration_copies "$instance" "$commit")" != "$copies_before" ]; then
      say "$instance: $commit migrated the store (a new pre-migration copy) and does not serve;"
      say "$instance: ${current:-the previous pair} cannot open the migrated store: not started."
      local state
      state="$(compose_gateway "$instance" "$commit" ps -a --format '{{.State}}' gateway 2>/dev/null | head -n 1)"
      if [ "$state" = running ]; then
        say "$instance: $commit left running (not healthy, or not serving $commit)."
      else
        compose_gateway "$instance" "$commit" stop gateway >/dev/null 2>&1 || true
        say "$instance: $commit stopped (${state:-no container}), so that it does not restart in a loop."
      fi
      say "Restore under the operator's go: handbook gateway-release-and-migration, \"A dev gateway\", point 4."
      exit 3
    fi
    if [ -z "$current" ]; then
      say "$instance: no previous pair to go back to; stopping before the next instance"
      exit 2
    fi
    say "$instance: back to $current; stopping before the next instance"
    if start_pair "$instance" "$current"; then
      exit 2
    fi
    say "$instance: $current does not start either: the new image may have migrated the store."
    say "Restore under the operator's go: handbook gateway-release-and-migration, \"A dev gateway\", point 4."
    exit 3
  done

  mkdir -p "$ROOT/bin"
  install -m 0755 "$HERE/host.sh" "$ROOT/bin/host.sh"
}

rollback() {
  local instance="${1:-}"
  valid_name "$instance" || die "rollback needs an instance name"
  take_lock
  local current previous
  current="$(read_pair "$instance" current)"
  previous="$(read_pair "$instance" previous)"
  [ -n "$previous" ] || die "$instance has no previous pair"
  say "$instance: ${current:-nothing} -> $previous"
  if ! start_pair "$instance" "$previous"; then
    say "$instance: $previous does not start: restore under the operator's go (handbook, \"A dev gateway\", point 4)."
    exit 3
  fi
  printf '%s\n' "$previous" >"$ROOT/instances/$instance/current"
  if [ -n "$current" ]; then
    printf '%s\n' "$current" >"$ROOT/instances/$instance/previous"
  else
    rm -f "$ROOT/instances/$instance/previous"
  fi
}

broker() {
  local version="${1:-}"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "broker needs a version x.y.z, got '$version'"
  local tree="$ROOT/trees/oauth-broker-v$version"
  [ -d "$tree/apps/oauth-broker" ] || die "no $tree/apps/oauth-broker: send it with send.sh broker"
  [ -f "$ROOT/broker/broker.env" ] || die "no $ROOT/broker/broker.env"
  take_lock
  local image="vaubaan-oauth-broker:$version"
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    say "building $image"
    DOCKER_BUILDKIT=1 docker build -f "$tree/apps/oauth-broker/Dockerfile" -t "$image" "$tree/apps/oauth-broker"
  fi
  if ! BROKER_IMAGE="$image" BROKER_ENV_FILE="$ROOT/broker/broker.env" \
    docker compose -p oauth-broker -f "$tree/deploy/dev/broker.compose.yaml" \
    up -d --wait --wait-timeout "$WAIT_SECONDS"; then
    say "the broker $version did not become healthy"
    exit 2
  fi
  printf '%s\n' "$version" >"$ROOT/broker/current"
  say "the broker serves $version"
}

env_of() {
  local instance="${1:-}" commit="${2:-}"
  valid_name "$instance" || die "env needs an instance name"
  [ -n "$commit" ] || commit="$(read_pair "$instance" current)"
  valid_commit "$commit" || die "$instance has no current pair; name a commit"
  printf "export GATEWAY_INSTANCE='%s' GATEWAY_IMAGE='%s' GATEWAY_PLUGINS_DIR='%s' GATEWAY_ENV_FILE='%s' COMPOSE_FILE='%s' COMPOSE_PROJECT_NAME='%s'\n" \
    "$instance" "$(image_of "$commit")" "$ROOT/plugins/$commit" "$ROOT/instances/$instance/gateway.env" \
    "$ROOT/trees/$commit/deploy/dev/compose.yaml" "$instance"
}

status() {
  local dir instance current previous state served
  for dir in "$ROOT"/instances/*/; do
    [ -d "$dir" ] || continue
    instance="$(basename "$dir")"
    current="$(read_pair "$instance" current)"
    previous="$(read_pair "$instance" previous)"
    state="$(docker ps -a --filter "label=com.docker.compose.project=$instance" --format '{{.Status}}' | head -n 1)"
    served=""
    if [ -n "$current" ] && [ -d "$ROOT/trees/$current" ]; then
      served="$(served_commit "$instance" "$current")"
    fi
    printf '%s\tcurrent %s\tprevious %s\t%s\tserves %s\n' \
      "$instance" "${current:--}" "${previous:--}" "${state:-no container}" "${served:--}"
  done
  printf 'oauth-broker\tcurrent %s\n' "$(cat "$ROOT/broker/current" 2>/dev/null || echo -)"
}

prune() {
  take_lock
  local keep=" " file dir name
  for file in "$ROOT"/instances/*/current "$ROOT"/instances/*/previous; do
    [ -f "$file" ] && keep+="$(cat "$file") "
  done
  for dir in "$ROOT"/trees/* "$ROOT"/plugins/*; do
    [ -d "$dir" ] || continue
    name="$(basename "$dir")"
    valid_commit "$name" || continue
    [[ "$keep" == *" $name "* ]] && continue
    say "removing $dir"
    rm -rf "$dir"
  done
  # Our own images only, by name; never a prune of the host's images.
  docker images --format '{{.Repository}}:{{.Tag}}' 'vaubaan-gateway' | while read -r image; do
    name="${image#vaubaan-gateway:dev-}"
    [ "$name" != "$image" ] || continue
    valid_commit "$name" || continue
    [[ "$keep" == *" $name "* ]] && continue
    say "removing image $image"
    docker image rm "$image" >/dev/null
  done
}

command="${1:-}"
shift || true
case "$command" in
  deploy) deploy "$@" ;;
  broker) broker "$@" ;;
  rollback) rollback "$@" ;;
  status) status ;;
  env) env_of "$@" ;;
  prune) prune ;;
  *) die "usage: host.sh deploy <commit> <instance>... | broker <version> | rollback <instance> | status | env <instance> [<commit>] | prune" ;;
esac
