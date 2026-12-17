#!/usr/bin/env bash
# MBK Staff Files: one-time setup for Entra and Vercel.
#
# Run this on your own computer, signed in as yourself. Nothing here runs
# anywhere else, and the Entra client secret goes straight from Azure into
# Vercel without being printed.
#
# Needs: Azure CLI (az), Vercel CLI (vercel), jq, openssl, curl.
#   az login --allow-no-subscriptions     (an account that can grant admin consent)
#   vercel login
#
# Usage, from apps/staff-files:
#   scripts/setup.sh drives <sharepoint-site-url>   list a site's libraries and their drive ids
#   scripts/setup.sh libraries                      check scripts/libraries.json
#   scripts/setup.sh all                            vercel-project, entra, vercel-env, deploy, check
#   scripts/setup.sh vercel-project                 create and link the Vercel project
#   scripts/setup.sh entra                          app registration, consent, assignment, secret
#   scripts/setup.sh vercel-env                     everything else Vercel needs
#   scripts/setup.sh deploy                         production deploy
#   scripts/setup.sh check                          confirm the live endpoints answer
#   scripts/setup.sh rotate-secret                  new Entra client secret into Vercel
#
# Settings (environment variables, all optional):
#   PROJECT_NAME    Vercel project name             (default mbk-staff-files)
#   SITE_URL        production URL, no trailing /   (default https://$PROJECT_NAME.vercel.app)
#   APP_NAME        Entra app display name          (default "MBK Staff Files for Claude")
#   GROUP_NAME      Entra group allowed to sign in  (default "Claude - MBK Libraries")
#   ALLOWED_DOMAIN  staff email domain              (default mobilebaykeeper.org)
#   VERCEL_SCOPE    Vercel team slug, if not your default
#   ASSUME_YES=1    answer yes to every confirmation

set -euo pipefail
set +x # never trace: a secret passes through a pipe below

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LIBS_FILE="$APP_DIR/scripts/libraries.json"

PROJECT_NAME="${PROJECT_NAME:-mbk-staff-files}"
SITE_URL="${SITE_URL:-https://$PROJECT_NAME.vercel.app}"
SITE_URL="${SITE_URL%/}"
APP_NAME="${APP_NAME:-MBK Staff Files for Claude}"
GROUP_NAME="${GROUP_NAME:-Claude - MBK Libraries}"
ALLOWED_DOMAIN="${ALLOWED_DOMAIN:-mobilebaykeeper.org}"
CALLBACK="$SITE_URL/api/mcp/oauth/callback"

GRAPH_APP_ID="00000003-0000-0000-c000-000000000000" # Microsoft Graph
SCOPES="openid profile offline_access User.Read Files.Read.All"
GRAPH="https://graph.microsoft.com/v1.0"

# ---------------------------------------------------------------- helpers

say() { printf '\n== %s\n' "$*"; }
info() { printf '   %s\n' "$*"; }
die() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }

confirm() {
  [ "${ASSUME_YES:-}" = "1" ] && return 0
  local answer
  read -r -p "   $1 [y/N] " answer
  case "$answer" in y | Y | yes | YES) return 0 ;; *) return 1 ;; esac
}

need() {
  local cmd
  for cmd in "$@"; do
    command -v "$cmd" >/dev/null 2>&1 || die "$cmd is not installed."
  done
}

vc() {
  # Vercel CLI, run from the app folder, in the chosen team.
  if [ -n "${VERCEL_SCOPE:-}" ]; then
    (cd "$APP_DIR" && vercel --scope "$VERCEL_SCOPE" "$@")
  else
    (cd "$APP_DIR" && vercel "$@")
  fi
}

az_signed_in() {
  az account show >/dev/null 2>&1 || die "Sign in first: az login --allow-no-subscriptions"
}

vercel_linked() {
  [ -f "$APP_DIR/.vercel/project.json" ] || die "No Vercel project linked yet. Run: scripts/setup.sh vercel-project"
}

vercel_has_env() {
  # True when a production variable with this name already exists.
  local names
  names="$(vc env ls production </dev/null 2>/dev/null | awk '{print $1}')" || return 1
  grep -qx "$1" <<<"$names"
}

vercel_set_env() {
  # Replace a production variable. The value comes on stdin so it never
  # appears in the process list or shell history.
  local name="$1"
  if vercel_has_env "$name"; then
    vc env rm "$name" production --yes </dev/null >/dev/null
  fi
  vc env add "$name" production >/dev/null
  info "set $name"
}

json_of() { printf '%s' "$1" | jq -c .; }

# ---------------------------------------------------------------- drives

cmd_drives() {
  need az jq
  az_signed_in
  local url="${1:-}"
  [ -n "$url" ] || die "Give a site URL, like https://mobilebaykeeper.sharepoint.com/sites/Communications"
  local host path
  host="$(printf '%s' "$url" | sed -E 's#^https?://([^/]+).*#\1#')"
  path="$(printf '%s' "$url" | sed -E 's#^https?://[^/]+##; s#/$##; s#/(Shared%20Documents|Shared Documents|Forms|SitePages).*$##')"
  [ -n "$path" ] || path="/"
  say "Libraries on $host$path"
  local site_id
  if [ "$path" = "/" ]; then
    site_id="$(az rest --method get --url "$GRAPH/sites/$host" --query id -o tsv)"
  else
    site_id="$(az rest --method get --url "$GRAPH/sites/$host:$path" --query id -o tsv)"
  fi
  az rest --method get --url "$GRAPH/sites/$site_id/drives?\$select=id,name,webUrl" \
    | jq -r '.value[] | "   \(.name)\n     driveId: \(.id)\n     \(.webUrl)\n"'
  info "Copy the driveId values you want into scripts/libraries.json (see libraries.example.json)."
}

# ---------------------------------------------------------------- libraries

libraries_json() {
  [ -f "$LIBS_FILE" ] || die "Make scripts/libraries.json first (copy scripts/libraries.example.json)."
  jq -ce '
    if type != "array" or length == 0 then error("must be a non-empty array") else . end
    | map(
        if (.key | type) != "string" or (.key | test("^[a-z0-9][a-z0-9-]{0,39}$") | not) then error("bad key: \(.key)")
        elif (.driveId | type) != "string" or (.driveId | test("^[A-Za-z0-9!_-]+$") | not) or (.driveId | test("REPLACE")) then error("bad driveId for \(.key)")
        else . end)
    | if (map(.key) | unique | length) != length then error("duplicate keys") else . end
  ' "$LIBS_FILE" 2>/dev/null || die "scripts/libraries.json is not valid. Each entry needs key, name and a real driveId."
}

cmd_libraries() {
  need jq
  local libs
  libs="$(libraries_json)"
  say "scripts/libraries.json"
  printf '%s' "$libs" | jq -r '.[] | "   \(.key): \(.name)\(if .folder then " (folder \(.folder))" else "" end)"'
  if command -v az >/dev/null 2>&1 && az account show >/dev/null 2>&1; then
    local id name
    for id in $(printf '%s' "$libs" | jq -r '.[].driveId'); do
      if name="$(az rest --method get --url "$GRAPH/drives/$id?\$select=name" --query name -o tsv 2>/dev/null)"; then
        info "found $name"
      else
        die "Drive $id was not found. Check the id with: scripts/setup.sh drives <site-url>"
      fi
    done
  fi
}

# ---------------------------------------------------------------- vercel

cmd_vercel_project() {
  need vercel
  say "Vercel project $PROJECT_NAME"
  vc whoami >/dev/null 2>&1 || die "Sign in first: vercel login"
  if [ -f "$APP_DIR/.vercel/project.json" ]; then
    info "already linked ($(jq -r .projectId "$APP_DIR/.vercel/project.json"))"
    return
  fi
  confirm "Create or link the Vercel project \"$PROJECT_NAME\" for apps/staff-files?" || die "Nothing changed."
  vc link --yes --project "$PROJECT_NAME" >/dev/null
  info "linked"
}

cmd_vercel_env() {
  need vercel jq openssl az
  vercel_linked
  az_signed_in
  local libs tenant app_id
  libs="$(libraries_json)"
  tenant="$(az account show --query tenantId -o tsv)"
  app_id="$(az ad app list --display-name "$APP_NAME" --query '[0].appId' -o tsv)"
  [ -n "$app_id" ] || die "No Entra app named \"$APP_NAME\" yet. Run: scripts/setup.sh entra"

  say "Vercel settings for $PROJECT_NAME (production)"
  printf '%s' "$SITE_URL" | vercel_set_env NEXT_PUBLIC_SITE_URL
  printf '%s' "$tenant" | vercel_set_env AZURE_TENANT_ID
  printf '%s' "$app_id" | vercel_set_env AZURE_CLIENT_ID
  printf '%s' "$ALLOWED_DOMAIN" | vercel_set_env STAFF_FILES_ALLOWED_DOMAIN
  printf '%s' "$libs" | vercel_set_env STAFF_FILES_LIBRARIES

  if vercel_has_env STAFF_FILES_TOKEN_KEY; then
    info "kept STAFF_FILES_TOKEN_KEY (changing it signs everyone out)"
  else
    openssl rand -hex 32 | tr -d '\n' | vercel_set_env STAFF_FILES_TOKEN_KEY
  fi
  vercel_has_env AZURE_CLIENT_SECRET || info "AZURE_CLIENT_SECRET is not set yet. Run: scripts/setup.sh entra"
}

cmd_deploy() {
  need vercel
  vercel_linked
  say "Production deploy"
  confirm "Deploy apps/staff-files to production on Vercel?" || die "Not deployed."
  vc deploy --prod --yes
}

# ---------------------------------------------------------------- entra

graph_scope_ids_json() {
  # Look up the delegated permission ids by name instead of hard-coding them.
  local graph_sp scope id out="[]"
  graph_sp="$(az ad sp show --id "$GRAPH_APP_ID" -o json)"
  for scope in $SCOPES; do
    id="$(printf '%s' "$graph_sp" | jq -r --arg s "$scope" '.oauth2PermissionScopes[] | select(.value == $s) | .id')"
    [ -n "$id" ] || die "Could not find the Graph permission $scope"
    out="$(printf '%s' "$out" | jq -c --arg id "$id" '. + [{id: $id, type: "Scope"}]')"
  done
  jq -cn --arg app "$GRAPH_APP_ID" --argjson access "$out" '[{resourceAppId: $app, resourceAccess: $access}]'
}

cmd_entra() {
  need az jq vercel
  az_signed_in
  vercel_linked
  local tenant
  tenant="$(az account show --query tenantId -o tsv)"
  say "Entra tenant $tenant"
  info "App:      $APP_NAME"
  info "Redirect: $CALLBACK"
  info "Delegated Microsoft Graph permissions: $SCOPES"
  info "Group:    $GROUP_NAME"
  confirm "Create or update this app registration?" || die "Nothing changed."

  # 1. App registration: single tenant, web redirect, delegated scopes only.
  local app_id access_file
  app_id="$(az ad app list --display-name "$APP_NAME" --query '[0].appId' -o tsv)"
  if [ -z "$app_id" ]; then
    app_id="$(az ad app create --display-name "$APP_NAME" --sign-in-audience AzureADMyOrg \
      --web-redirect-uris "$CALLBACK" --query appId -o tsv)"
    info "created app $app_id"
  else
    az ad app update --id "$app_id" --sign-in-audience AzureADMyOrg --web-redirect-uris "$CALLBACK"
    info "updated app $app_id"
  fi
  access_file="$(mktemp)"
  graph_scope_ids_json >"$access_file"
  # This replaces the whole permission list, so nothing else stays on the app.
  az ad app update --id "$app_id" --required-resource-accesses "@$access_file"
  rm -f "$access_file"
  info "permissions set to: $SCOPES (no application permissions)"

  # 2. Enterprise app, with Assignment required.
  local sp_id
  sp_id="$(az ad sp list --filter "appId eq '$app_id'" --query '[0].id' -o tsv)"
  if [ -z "$sp_id" ]; then
    sp_id="$(az ad sp create --id "$app_id" --query id -o tsv)"
    info "created enterprise app"
  fi
  az ad sp update --id "$app_id" --set appRoleAssignmentRequired=true
  info "Assignment required: on"

  # 3. The group allowed to sign in.
  local group_id
  group_id="$(az ad group list --filter "displayName eq '$GROUP_NAME'" --query '[0].id' -o tsv)"
  if [ -z "$group_id" ]; then
    if confirm "Group \"$GROUP_NAME\" doesn't exist. Create it (empty, security group)?"; then
      group_id="$(az ad group create --display-name "$GROUP_NAME" \
        --mail-nickname "$(printf '%s' "$GROUP_NAME" | tr -cd '[:alnum:]-' | tr '[:upper:]' '[:lower:]')" \
        --query id -o tsv)"
      info "created group (add people in Entra or with: az ad group member add)"
    else
      info "skipped group; assign people to the enterprise app yourself"
    fi
  fi
  if [ -n "$group_id" ]; then
    local assigned
    assigned="$(az rest --method get --url "$GRAPH/servicePrincipals/$sp_id/appRoleAssignedTo" \
      --query "value[?principalId=='$group_id'] | length(@)" -o tsv)"
    if [ "$assigned" = "0" ]; then
      if az rest --method post --url "$GRAPH/servicePrincipals/$sp_id/appRoleAssignedTo" \
        --headers "Content-Type=application/json" \
        --body "$(jq -cn --arg p "$group_id" --arg r "$sp_id" \
          '{principalId: $p, resourceId: $r, appRoleId: "00000000-0000-0000-0000-000000000000"}')" >/dev/null; then
        info "assigned group to the app"
      else
        info "Could not assign the group. Assigning groups needs Entra ID P1; assign people one by one instead."
      fi
    else
      info "group already assigned"
    fi
  fi

  # 4. Admin consent for exactly these delegated scopes, for the whole org.
  local graph_sp_id grant_id
  graph_sp_id="$(az ad sp show --id "$GRAPH_APP_ID" --query id -o tsv)"
  say "Admin consent"
  info "This lets assigned staff sign in without a consent prompt, for these scopes only:"
  info "$SCOPES"
  if confirm "Grant admin consent now?"; then
    grant_id="$(az rest --method get \
      --url "$GRAPH/oauth2PermissionGrants?\$filter=clientId eq '$sp_id' and resourceId eq '$graph_sp_id'" \
      --query 'value[0].id' -o tsv)"
    if [ -n "$grant_id" ]; then
      az rest --method patch --url "$GRAPH/oauth2PermissionGrants/$grant_id" \
        --headers "Content-Type=application/json" --body "$(jq -cn --arg s "$SCOPES" '{scope: $s}')" >/dev/null
    else
      az rest --method post --url "$GRAPH/oauth2PermissionGrants" \
        --headers "Content-Type=application/json" \
        --body "$(jq -cn --arg c "$sp_id" --arg r "$graph_sp_id" --arg s "$SCOPES" \
          '{clientId: $c, consentType: "AllPrincipals", resourceId: $r, scope: $s}')" >/dev/null
    fi
    info "consent granted"
  else
    info "skipped; grant it later in Entra > App registrations > API permissions"
  fi

  # 5. Client secret, straight into Vercel.
  if vercel_has_env AZURE_CLIENT_SECRET; then
    info "AZURE_CLIENT_SECRET already in Vercel; kept. To replace it: scripts/setup.sh rotate-secret"
  else
    new_secret_into_vercel "$app_id"
  fi
}

new_secret_into_vercel() {
  local app_id="$1" end
  end="$(date -u -v+1y +%Y-%m-%d 2>/dev/null || date -u -d '+1 year' +%Y-%m-%d)"
  say "Client secret"
  # The secret is created and handed to Vercel in one pipe. It is never printed.
  az ad app credential reset --id "$app_id" --append --display-name "vercel $(date -u +%Y-%m-%d)" \
    --end-date "$end" --query password -o tsv | tr -d '\n' | vercel_set_env AZURE_CLIENT_SECRET
  info "expires $end. Put a reminder on your calendar to run: scripts/setup.sh rotate-secret"
}

cmd_rotate_secret() {
  need az vercel jq
  az_signed_in
  vercel_linked
  local app_id
  app_id="$(az ad app list --display-name "$APP_NAME" --query '[0].appId' -o tsv)"
  [ -n "$app_id" ] || die "No Entra app named \"$APP_NAME\"."
  confirm "Make a new client secret and replace it in Vercel? Redeploy afterwards." || die "Nothing changed."
  new_secret_into_vercel "$app_id"
  info "After the redeploy works, delete the old secret in Entra > App registrations > Certificates & secrets."
}

# ---------------------------------------------------------------- check

cmd_check() {
  need curl jq
  say "Checking $SITE_URL"
  local code resource
  code="$(curl -s -o /dev/null -w '%{http_code}' "$SITE_URL/api/mcp")"
  [ "$code" = "401" ] || die "$SITE_URL/api/mcp answered $code, expected 401. Is SITE_URL the production URL?"
  info "/api/mcp asks for sign-in (401)"
  resource="$(curl -s "$SITE_URL/.well-known/oauth-protected-resource" | jq -r .resource)"
  [ "$resource" = "$SITE_URL/api/mcp" ] \
    || die "The app thinks its URL is ${resource%/api/mcp}. Set SITE_URL to the real production URL and rerun entra and vercel-env, then deploy."
  info "discovery points at $resource"
  curl -s "$SITE_URL/.well-known/oauth-authorization-server" | jq -e '.registration_endpoint' >/dev/null \
    || die "Authorization server metadata is missing."
  info "authorization metadata ok"
  say "Ready. In Claude: Organization settings > Connectors > Add > Custom, URL $SITE_URL/api/mcp"
}

# ---------------------------------------------------------------- main

cmd_all() {
  cmd_libraries
  cmd_vercel_project
  cmd_entra
  cmd_vercel_env
  cmd_deploy
  cmd_check
}

case "${1:-}" in
  drives) shift; cmd_drives "$@" ;;
  libraries) cmd_libraries ;;
  vercel-project) cmd_vercel_project ;;
  entra) cmd_entra ;;
  vercel-env) cmd_vercel_env ;;
  deploy) cmd_deploy ;;
  check) cmd_check ;;
  rotate-secret) cmd_rotate_secret ;;
  all) cmd_all ;;
  *) sed -n '2,32p' "$0"; exit 1 ;;
esac
