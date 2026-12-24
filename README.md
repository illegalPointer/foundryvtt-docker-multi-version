# Foundry VTT Multi-Version Docker

A Docker image and launcher for running multiple generations of **Foundry Virtual Tabletop** using the Node.js runtime appropriate to each Foundry generation.

The container watches a mounted directory for Foundry ZIP archives, installs supported versions into a persistent application volume, and starts the selected version.

> **This project does not include Foundry Virtual Tabletop.** You must obtain your own legally licensed Foundry distribution and provide its ZIP archive. Do not commit or redistribute Foundry ZIPs, application files, license keys, or user data.

## Features

- Supports Foundry generations V10 through V14, using the archive layouts supported by the launcher (root `main.js` or `resources/app/main.js`).
- Selects a Node.js runtime based on the Foundry package's `release.generation`.
- Installs ZIPs from a mounted directory on container startup.
- Keeps installed versions separate, allowing version selection without replacing user data.
- Supports an explicit version pin with `FOUNDRY_VERSION`.
- Uses persistent bind mounts for user data and installed application versions.

## Supported versions and runtimes

The current runtime mapping is:

| Foundry generation | Runtime in this image | Notes |
|---|---:|---|
| V10 | Node 20 | Tested by the maintainer |
| V11 | Node 20 | Tested by the maintainer |
| V12 | Node 20 | Matches the V12 package engine range below |
| V13 | Node 22 | Matches the V13 package engine range below |
| V14 | Node 24 | Matches the V14 package engine range below |

V10, V11 and V12 share the Node 20 runtime in this image. The launcher detects the Foundry generation from the archive's `package.json` and selects the corresponding runtime automatically.

The mapping is based on the package metadata checked for these example builds:

| Example archive | Foundry version | Declared Node engine range |
|---|---:|---|
| `FoundryVTT-12.343.zip` | 12.343.0 | `>=18.15.0 <22.0.0` |
| `FoundryVTT-Node-13.351.zip` | 13.351.0 | `>=20.18.0 <23.0.0` |
| `FoundryVTT-Node-14.371.zip` | 14.371.0 | `>=24.22.3 <25.0.0 || >=26.13.1 <27.0.0` |

These are example builds, not a guarantee that every future Foundry release will use the same runtime requirements or archive layout. Check the `engines.node`, `release.generation`, and `main` fields in the `package.json` included with every new Foundry archive before using it. Update `NODE_RUNTIMES` and the Dockerfile when Foundry changes its requirements.

**Node 20 is end-of-life.** This image uses it for Foundry V10, V11 and V12 because it has been tested with those generations and satisfies the example V12 package's engine range. Running legacy Foundry generations and an end-of-life runtime has security implications; use a newer Foundry generation where practical.

## Repository contents

```text
.
├── Dockerfile
├── run-server.js
├── compose.yaml
├── .env.example
├── .gitignore
├── .dockerignore
├── LICENSE
└── README.md
```

## Requirements

- Docker Engine with Docker Compose v2.
- Access to the DHI Node images referenced by the Dockerfile (run `docker login dhi.io` first).
- Debian-based images are required here: Foundry v13 segfaulted on the Alpine variants in testing.
- A valid Foundry Virtual Tabletop license and the relevant Foundry ZIP archive.
- A host directory with write permissions for the container's non-root user.

## Quick start

Clone the repository:

```bash
git clone https://github.com/YOUR-USER/YOUR-REPOSITORY.git
cd YOUR-REPOSITORY
```

Create the directories used by the Compose file:

```bash
mkdir -p data file app
```

Copy your Foundry ZIP archive into `file/`. For example:

```text
file/
├── FoundryVTT-10.x.zip
├── FoundryVTT-11.x.zip
├── FoundryVTT-12.343.zip
├── FoundryVTT-Node-13.351.zip
└── FoundryVTT-Node-14.371.zip
```

The V10 and V11 filenames above are illustrative; use the exact ZIP filenames you download.

You can put one or several supported ZIPs in this directory. The launcher installs any matching archive it finds when the container starts.

### Set bind-mount permissions

The container runs as UID/GID `1000`. The example uses bind mounts, so make sure the directories are writable by that user.

For a host where UID 1000 is the intended owner:

```bash
sudo chown -R 1000:1000 data app
```

The `file/` directory only needs to be readable by the container:

```bash
chmod -R a+rX file
```

Do not blindly change ownership of directories that are shared with other services. Adapt these commands to your host's UID/GID and security policy.

### Build and start

```bash
docker compose build
docker compose up -d
docker compose logs -f foundryvtt
```

By default, the launcher selects the installed version with the highest Foundry version number. For predictable production deployments, pin a version explicitly.

Open:

```text
http://localhost:30000
```

If you are exposing Foundry through a reverse proxy, configure the Foundry proxy settings and route prefix to match that proxy. The example Compose file publishes port 30000 directly and does not configure a reverse proxy.

## Selecting a Foundry version

Set `FOUNDRY_VERSION` to the exact archive basename without `.zip`.

For example, create a `.env` file:

```dotenv
FOUNDRY_VERSION=FoundryVTT-Node-13.351
```

Then recreate the service:

```bash
docker compose up -d --force-recreate
```

Other examples:

```dotenv
FOUNDRY_VERSION=FoundryVTT-10.x
```

```dotenv
FOUNDRY_VERSION=FoundryVTT-11.x
```

```dotenv
FOUNDRY_VERSION=FoundryVTT-12.343
```

```dotenv
FOUNDRY_VERSION=FoundryVTT-Node-14.371
```

Replace each example with the exact archive basename (without `.zip`) present in your `file/` directory.

To return to automatic selection, clear the variable:

```dotenv
FOUNDRY_VERSION=
```

The launcher fails with an error if the requested version has not been installed.

## Updating Foundry

1. Download the new Foundry ZIP from your Foundry account.
2. Place it in the `file/` directory.
3. Set `FOUNDRY_VERSION` to its exact filename (without `.zip`) if you want to pin it.
4. Recreate the container:

```bash
docker compose up -d --force-recreate
docker compose logs -f foundryvtt
```

The launcher calculates a SHA-256 hash for each archive. If the same archive has already been installed, it skips extraction. If an archive with the same filename changes, it extracts to a staging directory and validates the Foundry entrypoint before replacing the installed version directory.

**Back up your Foundry user data before upgrading.** Foundry may migrate data when a newer version starts. A backup of the data directory is the reliable way to roll back data migrations.

## Persistent directories

| Host path | Container path | Purpose |
|---|---|---|
| `./data` | `/data/foundryvtt` | Worlds, systems, modules, configuration and user data |
| `./file` | `/host` (read-only) | Foundry ZIP archives to install |
| `./app` | `/opt/foundryvtt` | Installed Foundry versions |

Do not delete `data/` when changing Foundry versions. It contains your Foundry user data.

The `app/` directory can be rebuilt from the ZIPs, but retaining it avoids repeated extraction.

## Configuration

The launcher accepts these optional environment variables:

| Variable | Default | Description |
|---|---|---|
| `FOUNDRY_VERSION` | newest installed version | Exact installed version directory to launch |
| `FOUNDRY_DATA_DIR` | `/data/foundryvtt` | Foundry data directory |
| `FOUNDRY_ZIP_DIR` | `/host` | Directory scanned recursively for ZIP files |
| `FOUNDRY_APP_DIR` | `/opt/foundryvtt` | Directory where application versions are stored |

Foundry's own server options can also be supplied through its configuration files or command-line arguments, but this launcher currently passes only `--dataPath`.

## Reverse proxy

If you use a reverse proxy, publish or expose the Foundry service only as required by your network design. Configure Foundry's proxy-related settings (for example, hostname, route prefix, proxy port, TLS and proxy hops) to match the proxy configuration.

The included Compose example uses direct port publishing:

```yaml
ports:
  - "30000:30000"
```

For a proxy-only deployment, you may instead attach the service to your proxy network and omit the host port mapping. Configure the proxy's WebSocket support and route prefix correctly.

## Logs and troubleshooting

Follow logs:

```bash
docker compose logs -f foundryvtt
```

Check the container state:

```bash
docker compose ps
```

Common issues:

- **No Foundry versions are installed:** confirm that a filename matching `FoundryVTT*.zip` exists under `file/` and that the directory is mounted at `/host`.
- **Unsupported archive / no `main.js`:** use the Node.js Foundry distribution where available, or verify that the archive contains one of the supported layouts: root `main.js` or `resources/app/main.js`.
- **Unsupported Foundry generation:** the archive's `package.json` declares a generation not yet mapped by this launcher.
- **Permission denied:** check ownership and permissions on `data/` and `app/`; the container is non-root.
- **Wrong version starts:** set `FOUNDRY_VERSION` explicitly.
- **Restart loop after a failed installation:** inspect the first `Startup failed` message in the logs. Correct or remove the invalid ZIP from `file/`, then recreate the container.

## Security and operational notes

- Foundry is proprietary software. This repository contains only the launcher and container configuration; users must provide their own authorized Foundry downloads.
- Do not publish Foundry ZIPs, license keys, world data, backups, or secrets in this repository.
- Keep Docker images and host packages updated.
- Node 20 is end-of-life; it is used for Foundry V10, V11 and V12 compatibility in this image. Prefer newer Foundry generations where possible, and treat legacy runtimes as a security trade-off.
- Back up `data/` before changing Foundry generations.
- This project is provided as-is. Validate new Foundry releases and runtime requirements before production use.

## License

The launcher and repository configuration are released under the [MIT License](LICENSE). That license does not apply to Foundry Virtual Tabletop or any third-party software included in user-provided archives.
