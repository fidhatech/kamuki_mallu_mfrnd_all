#!/usr/bin/env bash
# package.sh <sha> <out.tgz> — the build artifact: backend source (deps are installed
# on the box) plus the scripts the box runs. Used by CI and by infra/aws/bootstrap.sh.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
echo "$1" > REVISION
tar czf "$2" --exclude=node_modules --exclude=backend/tests --exclude=backend/.env \
  REVISION backend infra/deploy infra/coturn
rm REVISION
