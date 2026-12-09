#!/usr/bin/env bash
# Decide which image tags this workflow run may publish.
#
# A run can be repeated or start late: an old release can be re-run after a
# newer one was published, and so can an old commit of main. This script makes
# sure such a run never moves an alias (latest, X.Y, edge) backwards and never
# rebuilds a version that is already published.
#
# Inputs (environment):
#   IMAGE              image repository, e.g. lifted/talib
#   GITHUB_EVENT_NAME  push or pull_request
#   GITHUB_REF_TYPE    branch or tag
#   GITHUB_REF_NAME    branch name, tag name, or <number>/merge for a PR
#   GITHUB_SHA         commit being built
#   GITHUB_OUTPUT      file the outputs are appended to
#
# Outputs:
#   version  value for the image's version label
#   build    true if the image must be built
#   tags     image references to give the built image, one per line
#   retag    aliases to point at the existing <version> image, space separated
set -euo pipefail

: "${IMAGE:?}" "${GITHUB_EVENT_NAME:?}" "${GITHUB_REF_TYPE:?}"
: "${GITHUB_REF_NAME:?}" "${GITHUB_SHA:?}" "${GITHUB_OUTPUT:?}"

# Succeeds if the reference exists in the registry and fails if it does not.
# Any other failure (network, credentials) stops the run: guessing "absent"
# could overwrite a published image.
published() {
  local output
  if output="$(docker buildx imagetools inspect "$1" 2>&1 </dev/null)"; then
    return 0
  fi
  if grep -qiE "not found|manifest unknown" <<<"$output"; then
    return 1
  fi
  echo "::error::Could not check $1 in the registry: $output" >&2
  exit 1
}

# Succeeds if version $1 is greater than version $2 (both X.Y.Z).
newer() {
  [[ "$1" != "$2" && "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n1)" == "$1" ]]
}

version=""
build=true
tags=()
retag=()

if [[ "$GITHUB_EVENT_NAME" == "pull_request" ]]; then
  # Built to prove the image builds; never pushed.
  version="pr-${GITHUB_REF_NAME%%/*}"
  tags+=("$version")

elif [[ "$GITHUB_REF_TYPE" == "tag" ]]; then
  version="${GITHUB_REF_NAME#v}"
  aliases=()

  if [[ "$version" != *-* ]]; then
    # A stable release owns "X.Y" and "latest" unless a newer stable release
    # is already published. Git tags give the candidates; the registry says
    # which of them were really published.
    minor="${version%.*}"
    newer_in_minor=false
    newer_overall=false
    while read -r tag; do
      other="${tag#v}"
      if newer "$other" "$version" && published "$IMAGE:$other"; then
        newer_overall=true
        if [[ "${other%.*}" == "$minor" ]]; then
          newer_in_minor=true
        fi
      fi
    done < <(git tag --list 'v[0-9]*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' || true)

    if [[ "$newer_in_minor" == false ]]; then aliases+=("$minor"); fi
    if [[ "$newer_overall" == false ]]; then aliases+=("latest"); fi
  fi

  if published "$IMAGE:$version"; then
    # A version never changes once published. Only repair its aliases.
    build=false
    retag=("${aliases[@]}")
    echo "::notice::$IMAGE:$version is already published; it will not be rebuilt"
  else
    tags+=("$version" "${aliases[@]}")
  fi

else
  # A commit of main. "edge" follows the tip of main, so a run for a commit
  # that main has already moved past must not take it back.
  version="edge"
  tags+=("$GITHUB_SHA")
  if [[ "$(git rev-parse origin/main)" == "$GITHUB_SHA" ]]; then
    tags+=("edge")
  else
    echo "::notice::$GITHUB_SHA is no longer the tip of main; edge is left alone"
  fi
fi

{
  echo "version=$version"
  echo "build=$build"
  echo "tags<<EOF"
  for tag in "${tags[@]}"; do echo "$IMAGE:$tag"; done
  echo "EOF"
  echo "retag=${retag[*]}"
} >>"$GITHUB_OUTPUT"

echo "version: $version"
echo "build:   $build"
echo "tags:    ${tags[*]}"
echo "retag:   ${retag[*]}"
