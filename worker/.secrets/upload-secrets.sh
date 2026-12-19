#!/bin/bash
# Usage, from worker/: bash .secrets/upload-secrets.sh dev|production
# Puts the secrets of .secrets/<env> into the deployed Worker of that environment.

env=$1
for key in ANTHROPIC_API_KEY GITHUB_CLIENT_SECRET SESSION_SECRET WEBHOOK_SECRET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY UPLOAD_LINK_SECRET; do
  grep "^$key=" ".secrets/$env" | cut -d= -f2- | tr -d '\n\r ' | npx wrangler secret put "$key" --env "$env"
done
# Only dev has the sign-in of the previews (src/dev-login.ts); production must never get the password.
if [ "$env" = dev ]; then
  grep "^DEV_LOGIN_PASSWORD=" ".secrets/$env" | cut -d= -f2- | tr -d '\n\r ' | npx wrangler secret put DEV_LOGIN_PASSWORD --env "$env"
fi
