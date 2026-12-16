# Talib Blockchain Explorer for MANY Protocol

# Development 

To start the instance for local dev simply run docker-compose:
`docker-compose up`

### Development Config: 
- You will need a many ledger or kvstore chain to sync blocks.
- Follow the login steps below and add a network to sync.

### Documentation
Swagger REST API documentation is availabe at /api. 

# Login
All modifying endpoints to the Talib server are protected by a password. Currently, there is no update frontend that would allow you to login and make modifications, so a user would have to login manually via the command line and use the JWT token to make requests.

For example, to add a new neighborhood instance, first login to get a JWT:

```bash
# The admin password is set in the .env file.
$ curl -X POST -H "Content-Type: application/json" -d '{"username": "admin", "password":"admin"}' http://localhost:3000/api/v1/auth/login
{"access_token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOjAsInVzZXJuYW1lIjoiYWRtaW4iLCJpYXQiOjE2ODU2NTE3MDcsImV4cCI6MTY4NTY1MTc2N30.iR41GGP2zqNrfyoTXd6Ul7t7_Q4tHg0r1gHZj7D_OvA"}
```

An easier way to set the environment would be to extract the token and set it to a TALIB_TOKEN environment variable like so:

```bash
$ set TALIB_TOKEN "$(curl -X POST -H "Content-Type: application/json" -d '{"username": "admin", "password":"admin"}' http://localhost:3000/api/v1/auth/login | jq -r .access_token)"
```

Then, use the token to make the update request:

```bash
$ curl http://localhost:3000/api/v1/neighborhoods -X PUT -H "Authorization: Bearer $TALIB_TOKEN" -H "Content-Type: application/json" -d '{"name": "Manifest QA Neighborhood", "description": "The Ledger QA neighborhood of the Manifest network.", "url": "https://qa-api.liftedinit.tech"}'
{"id":4,"address":"mae6o6amfv5upukm4n42rnnz4vicewllq3nx2k3yprhr3vny33","url":"https://qa-api.liftedinit.tech/","name":"Manifest QA Neighborhood","description":null}⏎
```

The manual scheduler triggers are GET requests, but they require the same token:

```bash
$ curl -H "Authorization: Bearer $TALIB_TOKEN" http://localhost:3000/api/v1/scheduler/run
$ curl -H "Authorization: Bearer $TALIB_TOKEN" http://localhost:3000/api/v1/metricsScheduler/run
$ curl -H "Authorization: Bearer $TALIB_TOKEN" http://localhost:3000/api/v1/geoScheduler/run
```

Without a valid token they answer `401 Unauthorized`. The scheduled runs configured through `SCHEDULER_CRON`, `METRICS_SCHEDULER_CRON` and `GEO_SCHEDULER_CRON` happen inside the server and do not use these endpoints.

# Releases

Talib follows [semantic versioning](https://semver.org). The version is recorded in the three `package.json` files, and a release is a git tag `vX.Y.Z` on `main`.

## Docker images

Images are published to Docker Hub as `lifted/talib`:

The runtime image uses a digest-pinned Node 24 base and runs the compiled server
directly as the non-root `node` user (UID/GID 1000). It contains the built client
and server's production dependencies; npm, Nest CLI and frontend build tools are
not included. `APP_ENV` defaults to `production`, `APP_STATIC_ROOT` to
`/app/client/dist` and `APP_PORT` to `3000`. Explicit container environment
variables take precedence over a mounted `.env`, which takes precedence over
the image's non-secret `.env.defaults` file and application defaults. All three
settings can be changed in the mounted file. Supply secrets through environment
variables or a read-only
`/app/server/.env` mount readable by UID 1000. For a private file owned by a
different non-root account, set the container's `user: UID:GID` to match its
owner rather than widening file permissions. Server environment files are
excluded from the build context; `client/.env` contains public build settings.
The build applies available Alpine package updates on that base before testing
and scanning the final image.

The image supports a read-only root filesystem, dropped capabilities and
`no-new-privileges`. CI exercises these restrictions against a disposable
PostgreSQL database, checks frontend/API/login behavior and rejects fixable
high/critical image findings before publishing that exact tested image, without
rebuilding it. The server enables Nest shutdown hooks for container stop signals.
To run the same smoke test locally with Docker and Python 3:

```bash
docker build -t talib:runtime-test .
python3 .github/scripts/smoke-image.py talib:runtime-test
```

The smoke test uses an isolated internal network and generated credentials;
it does not connect to a chain or an existing database. Dependabot checks the
Docker base weekly within Node 24; major updates wait for the CBOR dependency
to support them. Updating a pin requires rebuilding and testing a new image;
published version tags are not rebuilt.

| Tag | Published from | Meaning |
|---|---|---|
| `X.Y.Z` | tag `vX.Y.Z` | One specific release. Never moves. |
| `X.Y` | tag `vX.Y.Z` | The newest patch release of `X.Y`. |
| `latest` | tag `vX.Y.Z` | The newest release. |
| `edge` | every merge to `main` | The current state of `main`, released or not. |
| full commit SHA | every merge to `main` | One specific commit of `main`. |

A pre-release tag such as `v1.2.0-rc.1` only publishes `1.2.0-rc.1`. It does not move `X.Y` or `latest`.

A release never moves a tag backwards, and a published version is never rebuilt:

- A patch for an older line, such as `v1.1.3` after `v1.2.0`, moves `1.1` but leaves `latest` alone.
- Running the workflow again for a release that is already published builds nothing. It only points `X.Y` and `latest` back at that release if no newer release exists.
- Running it again for an older commit of `main` republishes that commit's SHA tag and leaves `edge` alone.

## Cutting a release

1. On a branch, bump the version in all three manifests and the lockfile:

   ```bash
   $ npm version <patch|minor|major> --workspaces --include-workspace-root --no-git-tag-version
   ```

2. Open a pull request titled `chore(release): vX.Y.Z` and merge it.

3. Tag the merge commit on `main` and push the tag:

   ```bash
   $ git switch main && git pull
   $ git tag -a vX.Y.Z -m "vX.Y.Z"
   $ git push origin vX.Y.Z
   ```

The tag starts the `Build and push Docker image` workflow. It checks that the tag matches the version in the manifests and points to a commit on `main`, publishes the images, and creates a GitHub release with generated notes. Pull requests labelled `dependencies` are listed separately in those notes.
