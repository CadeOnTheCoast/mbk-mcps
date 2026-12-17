# MBK Staff Files

A Claude connector that lets Mobile Baykeeper staff read selected SharePoint
libraries without turning on Microsoft's full Microsoft 365 connector.

- **Read only.** Four tools: `list_libraries`, `search_files`, `list_files`,
  `read_file`. Nothing can be created, changed, shared or deleted.
- **Only the libraries you list.** The allowlist lives in the
  `STAFF_FILES_LIBRARIES` environment variable. Anything not on it is out of
  reach, even if the person can open it in SharePoint.
- **Each person signs in as themselves.** The Entra app holds delegated
  permissions only, so Claude can never see more than that person already can.
  What Claude sees is the overlap of the allowlist and their own SharePoint
  access.
- **Only people you assign.** With "Assignment required" on in Entra,
  Microsoft refuses sign-in for anyone outside the group.
- **No database.** The person's Microsoft tokens travel inside encrypted
  tokens that Claude holds and only this server can read.

Word (.docx), Excel (.xlsx), PDF and plain-text files are converted to text.
Other types (PowerPoint, images, older .doc/.xls) return a SharePoint link.
Scanned PDFs have no text layer and come back empty.

## Set up

### With the setup script (recommended)

`scripts/setup.sh` does the Entra and Vercel steps from your own computer.
It asks before each change, can be run again safely, and pipes the Entra
client secret straight into Vercel without printing it.

You need the Azure CLI, the Vercel CLI, `jq` and `openssl`, and an Entra
account that can grant admin consent.

```
az login --allow-no-subscriptions
vercel login
cd apps/staff-files

# 1. Find the libraries. Run once per SharePoint site.
scripts/setup.sh drives https://mobilebaykeeper.sharepoint.com/sites/<site>

# 2. List the ones Claude may read. This file is git-ignored.
cp scripts/libraries.example.json scripts/libraries.json
#    edit it: one entry per library, with the driveId from step 1
scripts/setup.sh libraries

# 3. Everything else: Vercel project, Entra app, consent, group, secret,
#    Vercel settings, production deploy, live check.
scripts/setup.sh all
```

The defaults are the project name `mbk-staff-files`, the URL
`https://mbk-staff-files.vercel.app`, and the group `Claude - MBK Libraries`.
Set `PROJECT_NAME`, `SITE_URL`, `GROUP_NAME` or `VERCEL_SCOPE` to change
them. If Vercel gives the project a different URL, `check` stops and says so.
Rerun with `SITE_URL` set to the real URL, then `entra`, `vercel-env` and
`deploy`.

Then add people to the group, and do step 4 below ("Claude").

Run `scripts/setup.sh rotate-secret` before the client secret expires (one
year out; the script prints the date).

### By hand

#### 1. Entra app registration

1. Entra admin center > App registrations > New registration.
   - Name: `MBK Staff Files for Claude`
   - Supported account types: this organizational directory only
   - Redirect URI: Web, `https://<your-deployment>/api/mcp/oauth/callback`
2. Certificates & secrets > New client secret. Put the expiry date on a
   calendar; sign-in stops working the day it expires.
3. API permissions > Microsoft Graph > **Delegated**:
   `openid`, `profile`, `offline_access`, `User.Read`, `Files.Read.All`.
   Add no application permissions. Then Grant admin consent.
4. Enterprise applications > `MBK Staff Files for Claude` > Properties >
   Assignment required: **Yes**. Users and groups > add the group that should
   have access (for example `Claude - MBK Libraries`).

#### 2. Find the library ids

In Graph Explorer, signed in as an admin, run:

```
GET https://graph.microsoft.com/v1.0/sites/<tenant>.sharepoint.com:/sites/<site-name>:/drives
```

Each library's `id` (starts with `b!`) is its `driveId`. To limit an entry to
one folder, add `"folder": "Path/In/Library"`.

Keep these ids in Vercel, not in this repo. The repo is public.

#### 3. Vercel

1. New Vercel project from this repo with **Root Directory** `apps/staff-files`.
2. Add every variable in `.env.example`. Generate the token key with
   `openssl rand -hex 32`.
3. Deploy, then set `NEXT_PUBLIC_SITE_URL` to the deployment URL and redeploy.
   It must match the redirect URI in Entra.

#### 4. Claude

1. An org Owner: Organization settings > Connectors > Add > Custom, with the
   server URL `https://<your-deployment>/api/mcp`.
2. Each staff member: Customize > Connectors > MBK Staff Files > Connect, then
   sign in with their Mobile Baykeeper Microsoft account.

## Taking access away

- **One person, normal case:** remove them from the Entra group. Their next
  token refresh fails, within about an hour.
- **One person, right now:** also use Entra > Users > Revoke sessions.
- **Everyone:** change `STAFF_FILES_TOKEN_KEY` in Vercel and redeploy. Everyone
  has to reconnect.
- **One library:** remove it from `STAFF_FILES_LIBRARIES` and redeploy.

## Upkeep

- Renew the Entra client secret before it expires and update
  `AZURE_CLIENT_SECRET` in Vercel.
- Keep `next` patched (`npm update next --workspace=apps/staff-files`).
- Vercel's Logs tab shows one line per sign-in, token refresh and tool call:
  who, which tool, which library, success or failure. Search text and file
  text are never logged.

## Develop

```
npm install            # from the repo root
cd apps/staff-files
npm test               # end-to-end test with Microsoft and Graph faked
npm run build
```

## Security notes

- A leaked `AZURE_CLIENT_SECRET` alone reads nothing: the app has no
  application permissions. It still matters, because with a person's refresh
  token it can act as that person, so rotate it if exposed.
- `STAFF_FILES_TOKEN_KEY` is the key to every session. Treat it like a
  password.
- The authorize and registration endpoints only accept Claude's callback
  hosts (`STAFF_FILES_REDIRECT_HOSTS`, default `claude.ai,claude.com`).
- File text is marked as source material, not instructions, before it reaches
  Claude.
