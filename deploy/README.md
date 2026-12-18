# Deploying Wheelhouse

An instance still on PostgreSQL 17 must finish the [PostgreSQL 18 migration](postgres-upgrade.md)
before the next release. A new instance starts on PostgreSQL 18.

One server can run any number of Wheelhouse instances, for example a public demo and a family's private one. Each instance is a folder under `~/wheelhouse` with its own `.env`, database and domain. Instances share only the image version.

Each merge to `main` runs the tests, tags the next version, publishes the images to GitHub Container Registry, and moves the demo and then the family instances on the server to that version. See [Release](#release).

## Once per server

1. Install Docker with the Compose plugin, and make sure the deploy user can run `docker ps` without `sudo`.
2. Add four secrets to the GitHub repository: `GCP_HOST` (the server's address), `GCP_USER` (the deploy user), `GCP_SSH_KEY` (a private key that user accepts) and `GCP_KNOWN_HOSTS` (the server's host key as a `known_hosts` line, such as `203.0.113.10 ssh-ed25519 AAAA...`, for the same address as `GCP_HOST`). The deploy refuses to connect to a server whose host key does not match.

The server needs no registry credentials of its own. Each release signs it in with a short-lived token and signs it out afterwards.

## Once per instance

Pick a name (`demo` below), a domain and a mode:

- `Demo` gives every visitor their own private copy of a fictional family, with no sign-in, and deletes each copy after a day.
- `Family` is private. Nothing is readable without signing in.

1. Point the domain's DNS `A` record at the server.
2. From a checkout of this repository, create the instance on the server. [`new-instance.sh`](new-instance.sh) makes the instance's folder and its `.env` (readable only by you, since it holds a fresh database password), picks a loopback port no other instance uses, and gives the server's nginx a site for the domain. It uses `sudo` for nginx, so the server's user needs to run `sudo` without a password, as a Google Cloud VM's does.

   ```bash
   ssh <server> 'bash -s' -- demo wheelhouse.example.com Demo < deploy/new-instance.sh
   ```

3. Once the domain points at the server, add HTTPS on the server:

   ```bash
   sudo certbot --nginx --redirect -d wheelhouse.example.com
   ```

4. For a `Family` instance, set up [Google sign-in](#google-sign-in). Until it is, nobody can sign in, and each release says so.

The instance starts on the next release. To start it without a new version, open the latest **Release** run that deployed (not a held one) under the repository's Actions and choose **Re-run all jobs**.

## Google sign-in

Parents sign in to a family instance with their own Google accounts. Google is used only to say who they are; nothing else is read from their accounts. The family's calendars come from one shared Google account that a parent connects afterwards (see [Google Calendar](#google-calendar)). The demo never calls Google.

Once, in the [Google Cloud console](https://console.cloud.google.com/), in a project of your choosing:

1. Under **Google Auth Platform**, configure the consent screen: an **External** app with the instance's name and your support email. The only scopes it needs are `openid`, `email` and `profile`, which need no Google review.
2. Add each parent's Google address and the shared calendar account under **Audience > Test users** while the app is in **Testing**. Testing expires Google's grants after 7 days, which is fine for sign-in but not for the Calendar connection, so publish the app once Calendar is set up (see [Google Calendar](#google-calendar)).
3. Under **Clients**, create an OAuth client of type **Web application**. Add `https://<the instance's domain>/api/auth/google/callback` and `https://<the instance's domain>/api/calendar/google/callback` as authorized redirect URIs. Add the same two paths on `http://localhost:8080` too if you want to try them locally.

Then fill in the client and the parents' addresses in the instance's `.env` on the server (`~/wheelhouse/<name>/.env`), and re-run the latest release to apply them. Only the addresses listed can sign in, and removing one signs that parent out on their next request.

```
WHEELHOUSE_GOOGLE_CLIENT_ID=<client id>.apps.googleusercontent.com
WHEELHOUSE_GOOGLE_CLIENT_SECRET=<client secret>
WHEELHOUSE_PARENT_EMAILS=<first parent's address>,<second parent's address>
```

The first parent to sign in creates the family, in their phone's time zone, with themselves as its first parent; rename it in Settings. If they add the other parent in Settings under the name on that parent's Google account, the other parent's first sign-in takes over that member instead of adding a second one.

## Google Calendar

The family's calendars live in one shared Google account, with a calendar for each person or type, each shared to both parents' own accounts with edit rights. Wheelhouse keeps one refresh token for that account, encrypted, so it can read the calendars with nobody signed in.

Once, in the same Google Cloud project as sign-in:

1. Under **APIs & Services > Library**, enable the **Google Calendar API**.
2. Under **Google Auth Platform > Data Access**, add the scope `https://www.googleapis.com/auth/calendar`.
3. Under **Branding**, set the app's home page to `https://<the instance's domain>/` and its privacy policy to `https://<the instance's domain>/privacy`.
4. Under **Audience**, **Publish app**. In Testing, Google expires the Calendar grant after 7 days and the wall stops updating. A published app that asks for Calendar access but has not been verified by Google shows a warning on its consent screen and is limited to 100 accounts, which a family never reaches. To go on past the warning, choose **Advanced**, then the link to continue.

Then, signed in as a parent, open **Settings > Calendars > Connect Google Calendar** on a phone, pick the shared account, and allow calendar access. Choose which calendars show and whose each one is. If Google later stops accepting the connection (its password changed, or access was removed in the account), Settings says so and offers to connect again.

## AI features

Describe it and Ask the calendar call Anthropic ([ADR 0014](../docs/adr/0014-ai-features-with-a-budget.md)). They stay off until `WHEELHOUSE_AI_ENABLED=true` and the API can sign in to Anthropic; `new-instance.sh` writes `WHEELHOUSE_AI_ENABLED=true` for a demo and `false` for a family instance.

First, in the [Claude Console](https://platform.claude.com), use a workspace for the instance (one for all your projects is fine), buy prepaid credit (about $10 is months of demo use) and leave **auto-reload off**. The balance is then the most the instance can ever spend.

### Sign in with no key (recommended)

The API signs in as the VM's Google service account by workload identity federation ([ADR 0015](../docs/adr/0015-sign-in-to-anthropic-without-a-key.md)): it asks the VM's metadata server for a short-lived Google identity token and Anthropic swaps it for an access token, so there is no Anthropic secret on the server or in the backups.

1. Find the VM's service account and its numeric id, in Cloud Shell:

   ```bash
   gcloud compute instances describe <vm> --zone <zone> --format='value(serviceAccounts[0].email)'
   gcloud iam service-accounts describe <that email> --format='value(uniqueId)'
   ```

2. In the Claude Console, open **Settings > Workload identity > Connect workload** and choose **Google Cloud**. Keep the issuer `https://accounts.google.com`. Make the rule match the audience `https://api.anthropic.com` and the claims `sub` (the numeric id) and `email` (the account's address); never a `subject_prefix`, which would match accounts in other projects. Choose the workspace from the first step and name the service account (for example `wheelhouse-demo`). Note the rule id (`fdrl_…`), the service account id (`svac_…`) and the organization id (under **Settings > Organization**).
3. In the instance's `.env`, fill in `WHEELHOUSE_ANTHROPIC_FEDERATION_RULE_ID`, `WHEELHOUSE_ANTHROPIC_ORGANIZATION_ID` and `WHEELHOUSE_ANTHROPIC_SERVICE_ACCOUNT_ID`, and leave `WHEELHOUSE_ANTHROPIC_API_KEY` empty, since a key wins. Add `WHEELHOUSE_ANTHROPIC_WORKSPACE_ID` only if the rule covers more than one workspace. None of these is a secret.
4. Restart that instance's API with `wh up -d api` (the helper in [the runbook](../docs/runbook.md#first-look)), or wait for the next release. `/health`'s `ai` check says `enabled: true`, and the Console's wizard sees the first exchange once someone uses Describe it.

Any process on the VM can ask for the same Google token, so the rule trusts the VM as a whole, as a key in `.env` would. The demo and a family instance on the same VM share the rule, and so the workspace's credit; a family instance still sends nothing until its own `WHEELHOUSE_AI_ENABLED` is true.

### Sign in with a key

Make an API key in the workspace and put it in the instance's `.env` as `WHEELHOUSE_ANTHROPIC_API_KEY=...`, then restart the API as above. The prepaid balance with auto-reload off is what a leaked key can spend. To move to federation later, fill in the federation lines, empty the key line, restart, then delete the key in the Console.

On a family instance, turning them on sends the family's event titles, places and times for the days a parent asks about to Anthropic (never notes, and private events only as "Busy"). Google's Limited Use rules allow that only for a feature the user asked for and disclosed in the privacy policy; `/privacy` describes it on every instance, so tell the family before you set the line.

To turn them off at once, set `WHEELHOUSE_AI_ENABLED=false` and restart the API. The daily budget (`Ai__DailyUnits`, 2 million units by default) and what each alert means are in the [runbook](../docs/runbook.md#ai-degraded).

## Travel times

"Leave by" times come from Google's Routes API, signed in as the VM's own service account, so there is no key ([ADR 0016](../docs/adr/0016-travel-times-from-google-routes-without-a-key.md)). They are off on a family instance until `WHEELHOUSE_TRAVEL_ENABLED=true`; the demo makes its times up and never calls Google. Once per project, in Cloud Shell:

1. Turn on the API: `gcloud services enable routes.googleapis.com`.
2. Let the VM's service account use the project's services, so the calls can be billed to the project: `gcloud projects add-iam-policy-binding "$(gcloud config get-value project)" --member="serviceAccount:<the VM's service account email>" --role=roles/serviceusage.serviceUsageConsumer`.
3. Check the VM's access scopes include `cloud-platform`: `curl -s -H 'Metadata-Flavor: Google' http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/scopes` on the VM. If it does not list `https://www.googleapis.com/auth/cloud-platform`, stop the VM, then `gcloud compute instances set-service-account <vm> --zone <zone> --service-account <the same email> --scopes cloud-platform`, and start it again.
4. Optionally, in the console under **Google Maps Platform > Quotas**, cap Compute Routes at 160 a day, so a bug can never pass the free 5,000 traffic-aware routes a month.

Then set `WHEELHOUSE_TRAVEL_ENABLED=true` in the family instance's `.env` and `wh up -d api`. To check, open an event with a place in the next week: its details say "Leave by". If they do not, `wh logs api | grep "routes could not"` names the error's type and status (403 usually means step 1, 2 or 3 is missing).

## Change an instance's domain

An instance can start on one domain, such as a subdomain, and move to another later. Keep the old domain working until everyone has moved.

1. Point the new domain's DNS `A` record at the server.
2. On the server, add the new name next to the old one in the instance's nginx site, then extend its certificate to cover both:

   ```bash
   sudo sed -i 's/server_name old.example.com;/server_name old.example.com new.example.com;/' /etc/nginx/sites-available/old.example.com
   ```

   ```bash
   sudo certbot --nginx --redirect --expand -d old.example.com -d new.example.com
   ```

3. On a `Family` instance, add `https://<new domain>/api/auth/google/callback` and `https://<new domain>/api/calendar/google/callback` to the Google OAuth client's authorized redirect URIs, and point the app's home page and privacy policy at the new domain.
4. The sign-in cookie belongs to the domain it was issued on, so nothing carries over. Each parent signs in again at the new address, and each wall display is removed in Settings, pointed at the new address and paired again. The family's data stays as it was.

Nothing in the instance's `.env` names its domain, so no release is needed.

## Release

### Automatically, on each merge (the usual way)

Every push to `main`, which is every merged pull request, runs **Actions > Release**:

1. The CI jobs test the merged commit. A failure stops here and nothing is released.
2. The next version is tagged on that commit. It is the last `vX.Y.Z` tag with the patch
   number bumped, or the minor or major number when a pull request merged since that tag
   has the `release:minor` or `release:major` label.
3. Both images are built and published.
4. Every `Demo` instance is backed up, moved to the version and checked in a browser.
5. Only if that passed, every `Family` instance is backed up, moved and checked the same way.
6. The GitHub release is published with notes listing the pull requests it includes.

A demo that fails to start or fails its check fails the run before any family instance is
touched; the family keeps the version it had. Fix forward with another merge, or restore
the demo from its snapshot (see [Backups and release recovery](#backups-and-release-recovery)).
A failure in the family step leaves the demo on the new version.

Merges that arrive while a release runs wait for it. If several wait, only the newest
runs, and its release includes the others (and their labels).

**Holding a release.** To merge without releasing, add the `release:hold` label to the pull
request before merging, or put `[no release]` in its title (the release reads the merged
pull request's title, since a merge commit's message is only "Merge pull request #N") or in
the message of a commit pushed straight to `main`. The tests still run, and
the next merge that is not held releases everything since the last version. To pause all
automatic releases, for example before a busy family weekend, set the repository variable
`AUTO_RELEASE` to `off` under **Settings > Secrets and variables > Actions > Variables**,
and delete it or set it to `on` to resume.

To retry a failed release, re-run its failed jobs; re-running all its jobs deploys the same
version again. A held or superseded commit is never released on its own.

### By hand from GitHub

Open **Actions > Release > Run workflow**, choose branch **main** and enter a new version
such as **v0.8.0**. The run tests that exact commit, creates its tag, builds both images and
deploys like an automatic release. The version must match `vMAJOR.MINOR.PATCH`, with or
without a prerelease suffix. Existing tags are never moved; choose a new version if a tag
belongs to another commit. A tag that the workflow's token creates does not start a second
run, so the manual run does the whole release itself.

Watch the test, prepare, images and deploy jobs. The deploy job runs the browser smoke
checks, and the release is live only once it passes. Then reload each site and check Today
and Calendar, and open `/wall` for the wall layout. A family instance still needs Google
sign-in and a calendar connection before it shows real events.

### From a local checkout

```bash
git tag v0.1.0
```

```bash
git push origin v0.1.0
```

The release fails, and says which instance, if any instance's `/health` does not answer within a minute.

## Look at an instance

Run these on the server.

```bash
docker compose --project-name wheelhouse-demo ps
```

```bash
docker compose --project-name wheelhouse-demo logs --tail 100 api
```

The API logs one JSON object per line. [docs/runbook.md](../docs/runbook.md) shows how to read them, what `/health` reports, and what to do for each alert and common failure.

## Alerts

[`monitoring.sh`](monitoring.sh) sets up Google Cloud Monitoring to watch each instance's `https://<domain>/health` every 5 minutes from several regions, outside the server, so it also notices the whole VM going away. It emails when an instance stops answering for 5 minutes, when its calendar check has not been Healthy for 15 minutes (Google needs reconnecting, or a calendar or the sync worker has stopped), and when its HTTPS certificate expires within 14 days. Each email links to its section of the runbook. The demo gets the same checks; its calendar check is always Healthy, since it never syncs with Google.

Run it once in [Cloud Shell](https://console.cloud.google.com/?cloudshell=true), in the project that holds the server, from a checkout of this repository, with the address to email and every instance's domain:

```bash
gcloud config set project <project id>
bash deploy/monitoring.sh <your email> <demo domain> <family domain>
```

Google emails the address once to confirm it. Running the script again, for example after adding an instance, makes only what is missing. The checks and alerts are under **Monitoring > Uptime checks** and **Monitoring > Alerting** in the console, where they can be snoozed or deleted. Uptime checks are free at this volume; Google's [Cloud Monitoring pricing](https://cloud.google.com/stackdriver/pricing) lists any charge for alert policies.

## Backups and release recovery

Before any new API starts, the server pulls the candidate images, stops each existing
instance's web and API containers, and saves a custom-format PostgreSQL dump, the Data
Protection keys with their ownership, the previous Compose file and the whole environment.
No migration runs until every existing instance has finished its backup and the archive
checks pass. The sites are down for this short window, while PostgreSQL keeps running.
If a backup fails, the old services start again and no migration runs.

The release log prints a recovery directory under `~/wheelhouse/backups/`. Each instance
has a subfolder with checksums and a `COMPLETE` marker. A first deployment without an
existing database has `FIRST_DEPLOY` instead, and there is nothing to restore.
These files hold credentials and family data. Their permissions are private, they stay on
the server, and they are never uploaded as Actions artifacts. The retention policy below
removes old backups and images. These local snapshots do not survive losing the server;
[nightly off-server backups](#nightly-off-server-backups) do.

If an API fails to start or fails its health check, the release stops that instance's API
and web, so a migration cannot be retried halfway. Instances that have not reached their
migration go back to their old versions. Instances that already updated stay updated. The
release fails and names the snapshot to use. A failed browser smoke check also fails the
release, but leaves healthy services running so you can look at them.

### Restore one instance

Do not restart an older image on a migrated database. Read the printed snapshot path and
stop the family from using the instance first. A restore discards every database write
made after that snapshot, including changes the Google sync wrote. Google itself is not
rolled back: the next sync after reconnecting reads its current calendars again.

On the server, substitute the instance name and its matching snapshot directory:

```bash
bash ~/wheelhouse/restore.sh demo ~/wheelhouse/backups/<run>/demo --confirm-data-loss
```

The command checks the checksums and pulls the old images before it stops anything. It
then recreates that instance's database from the dump, restores its encryption keys and
environment, starts the old version and checks health. It holds the same operations lock
as a deployment. A failed restore leaves the web and API stopped until someone fixes it.
It never drops another instance's database or deletes a Docker volume.
Use the restored instance's `recovery-compose.yaml` for Compose commands by hand until
the next release, which keeps that file in its next snapshot.
Run the browser check again, and sign in and open the calendar yourself on a family instance.

Nothing restores a database by itself, because a restore could erase new family edits
or make a partial migration worse without anyone noticing. Every restore needs the
`--confirm-data-loss` flag.

## Nightly off-server backups

Every night at about 10:00 UTC, `wheelhouse-backup.timer` dumps each running instance's
database with `pg_dump`, takes its Data Protection keys (without them the stored Google
Calendar connection cannot be read), its `.env` and its Compose file, and uploads one
archive per instance to a private Cloud Storage bucket as `<instance>/<UTC time>.tar`.
Nothing stops: `pg_dump` reads one consistent snapshot while the instance keeps running.
It waits for a release or restore that holds the operations lock, and one failed
instance does not stop the others from being backed up.

The server can only add objects to the bucket. It cannot read, replace or delete a
backup, so a compromised server cannot reach old backups or destroy them. A lifecycle
rule on the bucket deletes backups after 30 days. Each archive holds family data and
credentials, so keep the bucket private.

Each release installs the timer, and warns in its log while backups are not set up or
when none has succeeded for two days.

### Set it up once

Run these in [Cloud Shell](https://console.cloud.google.com/?cloudshell=true), in the
project that holds the server. Fill in the first three lines: the bucket name must be
unique across all of Cloud Storage, and the region should be the server's, so uploads
cost nothing.

```bash
BUCKET=<project id>-wheelhouse-backups
VM=<server's VM name>
ZONE=<server's zone, such as us-central1-a>
```

```bash
PROJECT="$(gcloud config get-value project)"
REGION="${ZONE%-*}"
ACCOUNT="wheelhouse-backup@$PROJECT.iam.gserviceaccount.com"
gcloud storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
printf '{"rule":[{"action":{"type":"Delete"},"condition":{"age":30}}]}' > lifecycle.json
gcloud storage buckets update "gs://$BUCKET" --lifecycle-file=lifecycle.json
gcloud iam service-accounts create wheelhouse-backup --display-name="Wheelhouse backups"
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$ACCOUNT" --role=roles/storage.objectCreator
```

The server uploads as its VM's service account. Check which one it has now:

```bash
gcloud compute instances describe "$VM" --zone="$ZONE" --format='value(serviceAccounts[].email,serviceAccounts[].scopes)'
```

Give it the new account instead. This stops the VM for about a minute, so every site on
it is briefly down; its static address stays the same. If anything else on the VM used
the old account, such as the Ops Agent, grant the new account those roles too (for the
Ops Agent, `roles/logging.logWriter` and `roles/monitoring.metricWriter`).

```bash
gcloud compute instances stop "$VM" --zone="$ZONE"
gcloud compute instances set-service-account "$VM" --zone="$ZONE" --service-account="$ACCOUNT" --scopes=cloud-platform
gcloud compute instances start "$VM" --zone="$ZONE"
```

The broad scope is safe here: the new account's only permission is adding objects to
this one bucket.

Then, on the server, name the bucket:

```bash
echo 'WHEELHOUSE_BACKUP_BUCKET=<bucket>' > ~/wheelhouse/backup.env
```

The next release installs the backup script and timer. After it, take the first backup
at once and check that it reached the bucket:

```bash
sudo systemctl start wheelhouse-backup.service
sudo journalctl -u wheelhouse-backup.service --no-pager -n 20
```

```bash
gcloud storage ls "gs://$BUCKET/*/"
```

### Restore from the bucket

Restoring discards every change made after the backup, as with
[a release snapshot](#restore-one-instance). From Cloud Shell or any machine signed in to
Google Cloud as you, download the backup you want and copy it to the server:

```bash
gcloud storage ls "gs://$BUCKET/family/"
gcloud storage cp "gs://$BUCKET/family/<UTC time>.tar" .
scp "<UTC time>.tar" <server>:
```

On the server, unpack it. It makes a folder named after the instance, which `restore.sh`
checks:

```bash
mkdir -p ~/restore && tar -xf ~/"<UTC time>.tar" -C ~/restore
```

The images are private, and the server only signs in to the registry during a release.
Create a GitHub [personal access token (classic)](https://github.com/settings/tokens/new)
with only `read:packages`, sign the server in with it, restore, then sign out:

```bash
docker login ghcr.io --username <GitHub user>
bash ~/wheelhouse/restore.sh family ~/restore/family --confirm-data-loss
docker logout ghcr.io
```

Delete `~/restore` and the downloaded archive afterwards, and the token on GitHub.

To check a backup without restoring over anything, run the [restore drill](../docs/restore-drill.md)
(`restore-drill.sh`), which restores it into scratch containers beside the instance and verifies it.

**On a new server**, set it up as in [Once per server](#once-per-server) and point the
domain at it, then copy the operations scripts across from a checkout of the release the
backup came from, and create the instance under the same name before restoring it:

```bash
ssh <server> 'mkdir -p ~/wheelhouse'
scp deploy/restore.sh <server>:wheelhouse/
ssh <server> 'bash -s' -- family family.example.com Family < deploy/new-instance.sh
```

Restore before the first release on the new server. The backup's `.env` brings back the
original database password, Google client and parents, and a database a release had
already created would have a different password. `new-instance.sh` prints the port it
gave the site; if the backup's port (`grep WHEELHOUSE_HTTP_PORT ~/restore/family/instance.env`)
differs, change `proxy_pass` to it in `/etc/nginx/sites-available/<domain>` and run
`sudo systemctl reload nginx`. Then add HTTPS with `certbot` as for a
new instance, run `restore.sh` as above, and re-run the latest release so the timers and
scripts are installed again. Phones and the wall stay signed in, because the keys that
sign their cookies are part of the backup.

## Post-deployment browser smoke checks

The release runner installs Chromium and reaches each deployed instance through a
short-lived SSH tunnel to its loopback port, so it needs no public domain names or new
secrets. It checks the app behind nginx. It does not check public DNS, certificates or
the server's own nginx routing.

- Demo: checks Today's content and the phone's way to Calendar, then checks that an
  event the real demo API returns appears in the wall layout. The check gets its own
  expiring demo copy and leaves other visitors' copies alone.
- Family: checks health, private mode, that a signed-out visitor sees no family data,
  and the Google sign-in screen in a fresh browser. It never signs in or reads private
  family content.
- A runtime error or an API server error fails the check. The release keeps only
  screenshots of a passing demo wall, for seven days. It uploads no private screenshots,
  browser traces or response bodies.

A release succeeds only once the browser checks pass. To run a check by hand from a
machine with this checkout, install the `web/` dependencies and Playwright's Chromium,
open an SSH tunnel to the instance's loopback port, then run:

```bash
SMOKE_URL=http://127.0.0.1:18080 SMOKE_MODE=Demo node deploy/smoke.mjs
```

Use `Family` for a private instance. No check here signs in to a family instance, so
check real sign-in and Google Calendar access yourself.

## Check release tooling

```bash
python3 -m unittest discover -s deploy -p 'test_*.py' -v
node --test deploy/test-smoke.mjs
```

The operations tests run the real Bash scripts against stand-in commands that can be
thrown away. They cover the order of steps when one fails, the checksum checks and the
order of a restore. The smoke script's tests run it against small HTTP fixtures and
check that it passes a good page and fails one with content missing; the release itself
runs it against the live API.

## Storage limits and backup expiration

Each release installs `wheelhouse-storage.timer` on the VM through the deploy user's
passwordless `sudo`. It runs daily, up to 15 minutes late at random, and after a reboot,
as that user rather than root. Cleanup also runs after a release's browser checks pass.
No cron entry is needed. If the timer cannot be installed, the release stops before it
stops any service.

The defaults:

- Each backup can be deleted **7 days after the UTC time in its directory name**, and
  the next cleanup deletes it. That holds for release snapshots that passed, failed or
  never finished, the newest one included. Recovery from further back needs a backup
  kept elsewhere, such as the off-server bucket.
- Before it pulls images, and again before it stops any service, a deployment needs
  **2 GiB free plus twice the current database sizes and 64 MiB per instance**.
  Without that much it refuses to deploy. It never grows the disk or buys storage, and
  a failed image pull also stops it before any service is stopped.
- Image cleanup removes only versioned `wheelhouse-api` and `wheelhouse-web` tags that
  no container uses, stopped ones included, and that no current instance or kept backup
  names. It never force-removes an image, prunes volumes or touches another app's images.

Cleanup takes the same lock as deployment and recovery, and waits while either runs.
It leaves directories it does not recognize, and symlinked ones, alone. Daily cleanup
makes no backups and never touches the off-server bucket, whose own lifecycle rule
deletes nightly backups.

To change the limits, create or edit `~/wheelhouse/storage-policy.json` on the VM:

```json
{
  "retention_days": 7,
  "minimum_free_gib": 2
}
```

Both values must be positive whole numbers. A shorter window keeps fewer backups to
recover from. A change applies from the next cleanup or deploy check, with no new release.

Check the timer or run cleanup now:

```bash
systemctl status wheelhouse-storage.timer
sudo journalctl -u wheelhouse-storage.service --no-pager -n 30
python3 ~/wheelhouse/storage.py cleanup
```

If the free-space check blocks a release, run cleanup, look at `df -h` and
`docker system df`, then try again. If stopped containers still use old images, check
those containers and remove the ones you no longer need yourself; cleanup keeps their
images on purpose. Cleanup never deletes a backup inside the retention window to make
room for a release.
