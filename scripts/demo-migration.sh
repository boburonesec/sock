#!/usr/bin/env bash
# Used by .github/workflows/migrate-demo.yml. `status` succeeds when the database
# was reached and is either up to date or only has pending migrations; anything
# else (no connection, a failed migration) is an error.
set -Eeuo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "::error::DEMO_DATABASE_URL is not set in the 'demo' environment of this repository."
  exit 1
fi

# The repository is public and so are its logs: hide the database address too.
# GitHub masks only the whole secret by itself.
if [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
  node -e '
    const u = new URL(process.env.DATABASE_URL);
    for (const v of [u.host, u.hostname, u.username, u.password, decodeURIComponent(u.password), u.pathname.slice(1)])
      if (v && v.length > 3) console.log(`::add-mask::${v}`);
  '
fi

prisma() { pnpm --filter @paypoq/api exec prisma "$@"; }

case "${1:-}" in
  status)
    code=0
    output=$(prisma migrate status 2>&1) || code=$?
    printf '%s\n' "$output"
    if [[ $code -ne 0 ]]; then
      if grep -qi 'have failed' <<<"$output" || ! grep -qi 'not yet been applied' <<<"$output"; then
        echo "::error::The database could not be checked, or a migration has failed. See runbook 3.2.1."
        exit 1
      fi
      echo "::notice::There are migrations to apply."
    fi
    ;;
  migrate)
    prisma migrate deploy
    prisma migrate status
    ;;
  *)
    echo "Usage: demo-migration.sh status|migrate" >&2
    exit 2
    ;;
esac
