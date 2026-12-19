#!/bin/bash
# Usage, from worker/: bash .secrets/upload-secrets.sh dev|production
# Puts the secrets of .secrets/<env> into the deployed Worker of that environment. A key with no line or no value in the file is skipped
# (so a secret already in the Worker is never overwritten with an empty one).

env=$1
if [ "$env" != dev ] && [ "$env" != production ]; then echo "Usage: bash .secrets/upload-secrets.sh dev|production" >&2; exit 1; fi

put() {
  value=$(grep "^$1=" ".secrets/$env" | cut -d= -f2- | tr -d '\n\r ')
  if [ -z "$value" ]; then echo "skipped $1: no value in .secrets/$env"; return; fi
  printf '%s' "$value" | npx wrangler secret put "$1" --env "$env"
}

for key in ANTHROPIC_API_KEY GITHUB_CLIENT_SECRET SESSION_SECRET WEBHOOK_SECRET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY UPLOAD_LINK_SECRET; do put "$key"; done
# Only dev has the sign-in of the previews (src/dev-login.ts); production must never get the password.
if [ "$env" = dev ]; then put DEV_LOGIN_PASSWORD; fi
