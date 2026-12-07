# DockTun Scripts

Helper and provisioning scripts for [DockTun](https://github.com/oOflyeyesOo/docktun).

| File | Purpose |
|---|---|
| [`release_installer.py`](release_installer.py) | Release asset generator producing immutable digest-pinned standalone `compose.yml` + `release.json` bundles from [`../compose.prebuilt.yml`](../compose.prebuilt.yml). |

> `proxmox-lxc.sh` moved to [AIOStreams-All-Local](https://github.com/oOflyeyesOo/AIOStreams-All-Local/blob/main/scripts/proxmox-lxc.sh) — install it with the one-liner below. The full guide is still in [docs/proxmox-lxc.md](../docs/proxmox-lxc.md).

---

## Proxmox VE Hardened Media LXC (`proxmox-lxc.sh`)

Run directly on your Proxmox VE 8/9 host as `root`:

```bash
curl -fsSL https://raw.githubusercontent.com/oOflyeyesOo/AIOStreams-All-Local/proxmox-lxc-v1.1.1/scripts/install-proxmox-lxc.sh | bash -s -- --non-interactive
```

> **Preview safely first:** `curl -fsSL https://raw.githubusercontent.com/oOflyeyesOo/AIOStreams-All-Local/proxmox-lxc-v1.1.1/scripts/install-proxmox-lxc.sh | bash -s -- --non-interactive --dry-run`

---

<details open>
<summary><b>What Goes Inside <code>/opt/docktun/projects/aiostreams</code> (Inside the LXC)</b></summary>
<br>

After `proxmox-lxc.sh` finishes, your LXC's project directory (`/opt/docktun/projects/aiostreams`, mounted inside DockTun at `/opt/projects/aiostreams`) contains pre-staged starter files and an in-folder `README.md`:

### Files You Place in That Directory

| File / Folder | Required? | What to Do |
|---|---|---|
| `compose.yml` *(or `compose.yaml`)* | **Yes** | Place your AIOStreams / media Docker Compose stack here (keep **only one** compose file per project folder). Can be pre-staged automatically with `--aio-compose <file>` or `--aio-repo <git_url>`. |
| `.env` | **Yes** | For `AIOStreams-All-Local` checkouts with `compose.setup.yml`, run `SETUP_UID="$(id -u)" SETUP_GID="$(id -g)" docker compose -f compose.setup.yml --profile setup run --rm env-init` before `docker compose --profile core up -d`; otherwise run `cp -n .env.generated .env && chmod 0600 .env`. Never rotate secrets once `data/` has persisted files, and never commit `.env` or `.env.generated`. |
| Extra app configs *(optional)* | Optional | Store stack config/state under `./` or `./data/`. Proxmox host media binds are mounted at `/mnt/media` (plus any custom `--mount` targets). |

### Files Pre-Created by `proxmox-lxc.sh`

| File / Folder | Mode | Purpose |
|---|---|---|
| `data/` | `2775` | Persistent application data directory owned by `<admin-user>:docker`. |
| `.env.generated` | `0600` | Pre-seeded starter env with independent 64-char hex values for `ADDON_PASSWORD`, `SECRET_KEY`, `POSTGRES_PASSWORD`, `PROWLARR_API_KEY`, `POSTERSPLUS_ACCESS_KEY`, `STREMTHRU_AUTH`, plus `COMPOSE_PROFILES=core`, `INTERNAL_BIND_IP=127.0.0.1`, `BASE_URL`, `AIOMETADATA_HOST`, and `NODE_OPTIONS=--dns-result-order=ipv4first` (regenerated per key on clone first boot under `--template-hygiene`). |
| `.env.template` | `0644` | Safe non-secret reference template (`REPLACE_WITH_64_HEX_CHARS` for all 6 secret keys). |
| `nginx-proxy-streaming.conf.example` | `0644` | Streaming TLS Nginx example (`proxy_buffering off`, HTTP `206` byte-ranges, `127.0.0.1:3001` vs `aiostreams:3001`, Debian 12 Nginx `1.22` note). |
| `check-readiness.sh` | `0755` | Verifies `/dev/net/tun`, Docker/Compose, `/dev/shm`, `nofile=65536`, DNS, GPU (`nvidia-smi` / `vainfo`), UFW + `DOCKER-USER`, DockTun `/healthz`, and port collisions. |
| `README.md` | `0644` | In-folder guide covering `compose.setup.yml` `env-init`, DockTun UI stacks, `docker run` (`aiostreams-aio:latest` `-v aio-data:/data` `/data/.env` without host `.env`), and GPU/Wolf notes (preserved across re-runs and `--aio-repo` clones). |

</details>

---

<details open>
<summary><b>LXC Wiring, Shared GPU Snippets & Quick Launch</b></summary>
<br>

- **`userland-proxy: false` Loopback Rule**: Host-LXC Nginx/Caddy configs must proxy to `http://127.0.0.1:3001` (never `localhost`, which can resolve to IPv6 `::1`). Containers on the external `docktun` bridge network can use `http://aiostreams:3001`.
- **Ports `8080` & `80`**: DockTun uses `8080` by default (pass `--docktun-port 8081` if co-hosting Wolf Den or `0.0.0.0:8080` sidecars), and `docktun-zeroconf` (`http://docktun.local`) binds `:80` + `5353/udp` unless `--no-zeroconf` is passed.
- **Intel / AMD Shared GPU (`compose.yml`)**:
  ```yaml
  devices:
    - /dev/dri:/dev/dri
    # - /dev/kfd:/dev/kfd  # Uncomment for AMD ROCm / compute
  ```
- **NVIDIA Shared GPU (`compose.yml`)**:
  ```yaml
  environment:
    - NVIDIA_VISIBLE_DEVICES=all
    - NVIDIA_DRIVER_CAPABILITIES=compute,video,utility
  deploy:
    resources:
      reservations:
        devices:
          - driver: nvidia
            count: all
            capabilities: [gpu]
  ```
- **Launch Commands (Inside LXC)**:
  ```bash
  cd /opt/docktun/projects/aiostreams
  # If using AIOStreams-All-Local checkout (compose.setup.yml):
  SETUP_UID="$(id -u)" SETUP_GID="$(id -g)" docker compose -f compose.setup.yml --profile setup run --rm env-init
  # Or for standalone/DockTun stacks: cp -n .env.generated .env && chmod 0600 .env
  sudo ./check-readiness.sh
  docker compose --profile core up -d   # or deploy in DockTun Web UI -> Projects
  ```
- **Standalone All-in-One `docker run` (`ghcr.io/ooflyeyesoo/aiostreams-aio:latest`)**: Does not use a host `.env` file (`prepare_env.py` creates `/data/.env` inside `aio-data:/data` and forces `INTERNAL_BIND_IP=0.0.0.0` internally; pass `-e ADDON_PASSWORD=...` via private `--env-file`). Because nested DinD requires `--privileged`, use Source/Manager Compose inside unprivileged Proxmox LXCs.

See [../docs/proxmox-lxc.md](../docs/proxmox-lxc.md) for the complete 54-flag CLI reference, architecture details, and Wolf/Purah gaming guide.

</details>
