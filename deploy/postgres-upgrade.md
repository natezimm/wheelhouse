# PostgreSQL 17 to 18

The stacks and integration tests use `postgres:18.6-bookworm`. A new major PostgreSQL
version needs a dump and restore. The Docker image for 18 mounts its volume at
`/var/lib/postgresql` and stores data under `18/docker`. The default volume name
is still the project's existing `db-data`, so starting 18 on unmigrated 17 data
fails instead of opening an empty database without a word. `WHEELHOUSE_DB_VOLUME`
names the migrated volume.

## Local migration

Stop any API running on the host first. From the repository root, with the old
database container still present:

```sh
python3 deploy/upgrade-postgres.py --check
python3 deploy/upgrade-postgres.py
```

The command creates a new volume, stops this project's running API and web containers,
dumps and restores the database, and compares every public table's row count. Only
then does it update `.env` and replace the database container. It checks the version
and counts again before it restarts the containers that were running. It keeps the
original volume and the existing Data Protection keys. If the cutover fails, it puts
the database and `.env` back before the containers restart.

Private snapshots go in `.postgres-upgrade-backups/<timestamp>/`: the database
dump, its SHA-256 digest, the table counts, the original `.env` when there is one, and a
resolved `rollback-compose.json`. Keep them private, and copy the checked snapshot off
the machine. A failed attempt keeps its new volume so you can look at it; to try again,
pass a new `--target-volume <name>`.

## Server migration before the next release

Plan a maintenance window and pause releases. Take the normal full instance backups,
Data Protection keys included, and check them. Copy `upgrade-postgres.py`
and the new production Compose file to `~/wheelhouse/upgrade-postgres.py` and
`~/wheelhouse/compose.pg18.yaml`, and keep the shared Compose file in use where it is.
Run this for each instance, replacing `demo` with its directory and name:

```sh
python3 ~/wheelhouse/upgrade-postgres.py \
  --directory ~/wheelhouse/demo \
  --compose-file ~/wheelhouse/compose.pg18.yaml \
  --project-name wheelhouse-demo \
  --operations-lock ~/wheelhouse/operations.lock
```

The operations lock keeps a deployment, backup or restore from running at the same time.
Check `/health` and the calendar after each cutover. Once **every existing instance**
has migrated, install `compose.pg18.yaml` as `~/wheelhouse/compose.yaml`. Remove
an instance's older `recovery-compose.yaml` only after that instance's checks
pass, so later snapshots name the PostgreSQL 18 image and volume.
Take new full backups and turn releases back on. A deployment refuses PostgreSQL
17 before it stops any container.

To roll back by hand after a cutover that worked, stop the API and web containers and
use the saved `rollback-compose.json` and original `.env`. That returns the data to
the moment of the upgrade, so deal with any writes made since first. Keep the 17 volume
until the app and the backup and restore checks pass.

## Rehearsal

`python3 deploy/test-postgres-upgrade.py` migrates data, JSON, foreign keys and a view,
forces a cutover to fail, and checks that the containers restart, all with Docker
resources it throws away afterwards. CI runs it in the stack job. Keep both scripts
the same as their copies in Know Ball.
