#!/usr/bin/env python3
"""Exercise the built image with a disposable database and no external network."""

import json
import re
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request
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
    version = json.loads(Path("server/package.json").read_text())["version"]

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
            ready = docker("exec", database, "pg_isready", "-U", "talib", check=False)
            if ready.returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Disposable PostgreSQL did not become ready")

        created.append(application)
        docker(
            "run", "-d", "--name", application, "--network", network,
            "--publish", "127.0.0.1::3000", "--read-only",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=32m,mode=1777",
            "--memory", "768m", "--cpus", "1", "--pids-limit", "128",
            "--env", "DATABASE_TYPE=postgres", "--env", f"DATABASE_HOST={database}",
            "--env", "DATABASE_PORT=5432", "--env", "DATABASE_DATABASE=talib",
            "--env", "DATABASE_USERNAME=talib", "--env", f"DATABASE_PASSWORD={password}",
            "--env", "ADMIN_USERNAME=smoke-admin", "--env", f"ADMIN_PASSWORD={password}",
            "--env", f"JWT_SECRET={secrets.token_urlsafe(48)}", "--env", "APP_DEBUG=false", image,
        )
        port = json.loads(docker("inspect", application))[0]["NetworkSettings"]["Ports"]["3000/tcp"][0]["HostPort"]
        base = f"http://127.0.0.1:{port}"

        def request(path, expected, method="GET", body=None, token=None):
            headers = {"Content-Type": "application/json"}
            if token:
                headers["Authorization"] = "Bearer " + token
            data = None if body is None else json.dumps(body).encode()
            req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
            try:
                response = urllib.request.urlopen(req, timeout=10)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                content = response.read()
                if response.status != expected:
                    raise AssertionError(f"{method} {path}: expected {expected}, got {response.status}")
                return content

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
        assert docker("exec", application, "cat", "/proc/1/comm").strip() == "node"
        print("Runtime smoke passed: non-root/read-only operation, no build tools, CBOR, frontend, database, version, login/profile and scheduler authorization.")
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


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: smoke-image.py IMAGE")
    main(sys.argv[1])
