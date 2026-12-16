#!/usr/bin/env python3
"""Exercise the built image with a disposable database and no external network."""

import base64
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path

POSTGRES = (
    "postgres:18.7-alpine3.24@sha256:"
    "ac1095d3d8f13389d89c7e136adc59e9052b550bb5be1cd5f32348e81502a35a"
)


def docker(*args, check=True):
    result = subprocess.run(
        ["docker", *args], capture_output=True, text=True, timeout=120
    )
    if check and result.returncode:
        # Keep generated credentials out of failure messages.
        raise RuntimeError(f"docker {args[0]} failed: {result.stderr[-2000:]}")
    return result.stdout if check else result


def main(image):
    suffix = secrets.token_hex(5)
    network = f"talib-smoke-{suffix}"
    database = f"{network}-db"
    application = f"{network}-app"
    password = secrets.token_urlsafe(24)
    created = []
    network_created = False
    fixture = tempfile.TemporaryDirectory(prefix="talib-smoke-config-")
    repo = Path(__file__).resolve().parents[2]
    version = json.loads((repo / "server/package.json").read_text())["version"]
    app_port = 3000

    def assert_config(env, port, static_root, overrides=()):
        # Load the same configuration module as the server in a separate process.
        # This checks resolved values, including APP_ENV's effect on debug logging.
        docker("exec", *overrides, application, "node", "-e", r"""
const assert = require('node:assert/strict');
const {NestFactory} = require('@nestjs/core');
const {AppConfigModule} = require('./dist/config/app/configuration.module');
const {AppConfigService} = require('./dist/config/app/configuration.service');
(async () => {
  const app = await NestFactory.createApplicationContext(AppConfigModule, {logger: false});
  const config = app.get(AppConfigService);
  assert.deepEqual([config.env, config.port, config.staticRootPath, config.debug],
                   JSON.parse(process.argv[1]));
  await app.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
""", json.dumps([env, port, static_root, env == "development"]))

    def stop_application():
        docker("stop", "--time", "10", application)
        state = json.loads(docker("inspect", application))[0]["State"]
        assert not state["Running"] and not state["OOMKilled"]
        assert state["ExitCode"] in (0, 143), f"Unclean shutdown: {state['ExitCode']}"

    try:
        # Inspect nested dependency trees in the final image, not just its labels.
        docker(
            "run", "--rm", "--network", "none", "--read-only",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--entrypoint", "node", image, "-e", r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
assert.notEqual(process.getuid(), 0);
assert.equal(require('cbor').encode([1, 2, 3]).toString('hex'), '83010203');
const forbidden = new Set(['npm', 'esbuild', 'typescript', 'vite', 'jest', 'ts-node']);
function inspectTree(directory) {
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    if (!entry.isDirectory()) continue;
    const full = path.join(directory, entry.name);
    if (entry.name.startsWith('@')) { inspectTree(full); continue; }
    const manifest = path.join(full, 'package.json');
    if (fs.existsSync(manifest)) {
      const name = JSON.parse(fs.readFileSync(manifest, 'utf8')).name;
      assert(!forbidden.has(name) && name !== '@nestjs/cli' && name !== '@liftedinit/ui', name);
    }
    const nested = path.join(full, 'node_modules');
    if (fs.existsSync(nested)) inspectTree(nested);
  }
}
inspectTree('/app/node_modules');
inspectTree('/app/server/node_modules');
for (const file of ['/usr/local/bin/npm', '/usr/local/bin/npx', '/usr/local/bin/yarn',
                    '/usr/local/bin/corepack', '/usr/local/lib/node_modules',
                    '/app/server/src', '/app/client/src', '/app/server/.env', '/app/.env.dev']) {
  assert(!fs.existsSync(file), file);
}
assert.equal(fs.statSync('/app/server/dist/main.js').uid, 0);
assert(fs.existsSync('/app/client/dist/index.html'));
""",
        )
        docker("pull", POSTGRES)
        docker("network", "create", "--internal", network)
        network_created = True
        # Track names before create so partially created containers are cleaned up.
        created.append(database)
        docker(
            "run", "-d", "--name", database, "--network", network,
            "--memory", "512m", "--cpus", "1", "--pids-limit", "128",
            "--tmpfs", "/var/lib/postgresql:rw,nosuid,nodev,size=256m",
            "--env", "POSTGRES_DB=talib", "--env", "POSTGRES_USER=talib",
            "--env", f"POSTGRES_PASSWORD={password}", POSTGRES,
        )
        for _ in range(60):
            ready = docker("exec", database, "pg_isready", "-h", "127.0.0.1",
                           "-U", "talib", "-d", "talib", check=False)
            if ready.returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Disposable PostgreSQL did not become ready")

        created.append(application)
        docker(
            "run", "-d", "--name", application, "--network", network,
            "--read-only",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=32m,mode=1777",
            "--memory", "768m", "--cpus", "1", "--pids-limit", "128",
            "--env", "DATABASE_TYPE=postgres", "--env", f"DATABASE_HOST={database}",
            "--env", "DATABASE_PORT=5432", "--env", "DATABASE_DATABASE=talib",
            "--env", "DATABASE_USERNAME=talib", "--env", f"DATABASE_PASSWORD={password}",
            "--env", "ADMIN_USERNAME=smoke-admin", "--env", f"ADMIN_PASSWORD={password}",
            "--env", f"JWT_SECRET={secrets.token_urlsafe(48)}", "--env", "APP_DEBUG=false", image,
        )
        def request(path, expected, method="GET", body=None, token=None):
            headers = {"Content-Type": "application/json"}
            if token:
                headers["Authorization"] = "Bearer " + token
            # Internal-only Docker networks do not publish host ports. Run the
            # HTTP client in the application container, without adding tools or
            # giving either fixture access to an external network.
            result = docker(
                "exec", application, "node", "-e", r"""
const [port, path, method, headers, body] = JSON.parse(process.argv[1]);
fetch('http://127.0.0.1:' + port + path, {
  method, headers, body: body === null ? undefined : JSON.stringify(body),
  signal: AbortSignal.timeout(10000)
}).then(async response => {
  console.log(JSON.stringify({status: response.status,
    body: Buffer.from(await response.arrayBuffer()).toString('base64')}));
}).catch(error => { console.error(error.message); process.exitCode = 1; });
""", json.dumps([app_port, path, method, headers, body]), check=False,
            )
            if result.returncode:
                raise OSError(f"Fixture HTTP request failed: {method} {path}")
            response = json.loads(result.stdout)
            if response["status"] != expected:
                raise AssertionError(f"{method} {path}: expected {expected}, got {response['status']}")
            return base64.b64decode(response["body"])

        for _ in range(60):
            try:
                document = json.loads(request("/api-json", 200))
                break
            except (OSError, AssertionError):
                if not json.loads(docker("inspect", application))[0]["State"]["Running"]:
                    raise RuntimeError("Application exited before becoming ready")
                time.sleep(1)
        else:
            raise RuntimeError("Application did not become ready")

        assert document["info"]["version"] == version
        assert_config("production", 3000, "/app/client/dist")
        html = request("/", 200).decode()
        script = re.search(r'src="(/assets/[^\"]+\.js)"', html)
        assert script, "Built frontend script missing"
        assert len(request(script.group(1), 200)) > 0
        assert json.loads(request("/api/v1/neighborhoods", 200)) == []
        request("/api/v1/auth/profile", 401)
        request("/api/v1/auth/profile", 401, token="invalid")
        request("/api/v1/auth/login", 401, method="POST", body={"username": "smoke-admin", "password": "wrong"})
        login = json.loads(request("/api/v1/auth/login", 200, method="POST", body={"username": "smoke-admin", "password": password}))
        token = login["access_token"]
        profile = json.loads(request("/api/v1/auth/profile", 200, token=token))
        assert profile["username"] == "smoke-admin"
        request("/api/v1/neighborhoods", 401, method="PUT", body={})
        for scheduler in ["scheduler", "metricsScheduler", "geoScheduler"]:
            path = f"/api/v1/{scheduler}/run"
            request(path, 401)
            request(path, 401, token="invalid")
            # Empty fixture DB and an internal network prevent external chain work.
            request(path, 200, token=token)
        state = json.loads(docker("inspect", application))[0]
        assert state["RestartCount"] == 0 and not state["State"]["OOMKilled"]
        docker("exec", application, "node", "-e", r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
// Node can set its Linux thread name independently of the executable name.
assert.equal(fs.realpathSync('/proc/1/exe'), process.execPath);
assert.deepEqual(fs.readFileSync('/proc/1/cmdline', 'utf8').split('\0').filter(Boolean),
                 ['node', 'dist/main']);
""")

        # Existing deployments may mount a private .env file instead of passing
        # configuration as environment variables. Match its owner with --user;
        # there is no need to make credentials world-readable or use UID 0.
        stop_application()
        docker("rm", application)
        created.remove(application)
        uid = os.getuid() or 1000
        gid = os.getgid() if os.getuid() else 1000
        config = Path(fixture.name) / ".env"
        config.write_text(
            f"DATABASE_TYPE=postgres\nDATABASE_HOST={database}\nDATABASE_PORT=5432\n"
            f"DATABASE_DATABASE=talib\nDATABASE_USERNAME=talib\nDATABASE_PASSWORD={password}\n"
            f"ADMIN_USERNAME=smoke-admin\nADMIN_PASSWORD={password}\n"
            f"JWT_SECRET={secrets.token_urlsafe(48)}\nAPP_DEBUG=false\n"
            "APP_ENV=development\nAPP_PORT=3101\nAPP_STATIC_ROOT=/smoke-static\n"
        )
        config.chmod(0o600)
        if os.getuid() == 0:
            os.chown(config, uid, gid)
        static_root = Path(fixture.name) / "static"
        static_root.mkdir(mode=0o755)
        static_page = "<html>Mounted static-root smoke fixture</html>"
        (static_root / "index.html").write_text(static_page)
        (static_root / "index.html").chmod(0o644)
        app_port = 3101
        created.append(application)
        docker(
            "run", "-d", "--name", application, "--network", network,
            "--read-only", "--user", f"{uid}:{gid}",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=32m,mode=1777",
            "--memory", "768m", "--cpus", "1", "--pids-limit", "128",
            "--mount", f"type=bind,src={config},dst=/app/server/.env,readonly",
            "--mount", f"type=bind,src={static_root},dst=/smoke-static,readonly", image,
        )
        for _ in range(60):
            try:
                request("/api-json", 200)
                break
            except (OSError, AssertionError):
                if not json.loads(docker("inspect", application))[0]["State"]["Running"]:
                    raise RuntimeError("Mounted-config application exited")
                time.sleep(1)
        else:
            raise RuntimeError("Mounted-config application did not become ready")
        assert_config("development", 3101, "/smoke-static")
        assert request("/", 200).decode() == static_page
        assert_config("production", 3202, "/app/client/dist", overrides=(
            "--env", "APP_ENV=production", "--env", "APP_PORT=3202",
            "--env", "APP_STATIC_ROOT=/app/client/dist",
        ))
        login = json.loads(request("/api/v1/auth/login", 200, method="POST", body={"username": "smoke-admin", "password": password}))
        profile = json.loads(request("/api/v1/auth/profile", 200, token=login["access_token"]))
        assert profile["username"] == "smoke-admin"
        stop_application()
        print("Runtime smoke passed: non-root/read-only operation, no build tools, CBOR, frontend, database, version, login/profile, scheduler authorization, configuration precedence/custom port/static root and clean SIGTERM shutdown.")
    except Exception:
        if application in created:
            logs = docker("logs", "--tail", "80", application, check=False)
            print((logs.stdout + logs.stderr).replace(password, "[fixture-password]"), file=sys.stderr)
        raise
    finally:
        for name in reversed(created):
            docker("rm", "--force", "--volumes", name, check=False)
        if network_created:
            docker("network", "rm", network, check=False)
        fixture.cleanup()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: smoke-image.py IMAGE")
    main(sys.argv[1])
