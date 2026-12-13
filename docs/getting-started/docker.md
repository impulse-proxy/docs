# Docker

This page answers one question: **how do I run the Impulse container?**

## Image Availability

The repository has no registry-publication workflow or public image reference.
Public registry availability has not been confirmed, so treat it as
unresolved. Do not guess a Docker Hub or GHCR image name. The repository
provides a production Dockerfile under `packaging/docker/`, which builds the
local image `impulse:packaging`.

The run contract below uses a configuration at `/etc/impulse/config.yaml`,
mounts its certificate files, and publishes both UDP and TCP for the listener
port.

## Build the Packaged Image

From an existing Impulse source checkout:

Run Docker commands as a user authorized to access the Docker daemon. Do not
add `sudo` by default; use the host's documented Docker access policy.

```bash
./packaging/docker/scripts/build-image.sh
```

This builds `packaging/docker/Dockerfile` and tags the result
`impulse:packaging`; pass another tag as the first argument to override it.
The image runs as UID `10001`, uses `/var/lib/impulse` as its working
directory, and starts:

```text
/usr/local/bin/impulse --config /etc/impulse/config.yaml
```

The builder stage uses the floating `rust:1-bookworm` tag, so the Rust
toolchain is whichever Rust 1.x release that tag points to at build time, and
two builds of the same commit can use different compilers. The runtime stage
is `debian:bookworm-slim`. Pin both base images (for example by digest) when
you need reproducible production images.

## Provide Configuration and Certificates

Use `packaging/docker/config.docker.yaml` as the container-specific starting
point, or mount a configuration prepared from
[Configuration Reference](/docs/configuration/reference). The single minimal
learning configuration lives in the
[Quickstart](/docs/getting-started/quickstart#3-create-the-minimal-configuration);
it is not duplicated here because container paths and backend reachability must
match your deployment.

Requirements:

- the config file is readable at `/etc/impulse/config.yaml`
- every certificate, key, certificate authority (CA), and file-backed secret path resolves inside the
  container
- the configured backend is reachable from the container network; container
  loopback refers to the Impulse container itself
- mounted files are readable by UID `10001`, unless you deliberately override
  the image user

### Create Development Certificates

`config.docker.yaml` reads `/etc/impulse/certs/proxy-cert.pem` and
`/etc/impulse/certs/proxy-key-pkcs8.pem`, which the commands below mount from
the repository `certs/` directory. That directory is ignored by Git, so a fresh
checkout has no certificates and the container exits at startup. Create a
self-signed development pair (requires OpenSSL):

```bash
make certs-selfsigned
```

This writes `certs/proxy-cert.pem` and `certs/proxy-key-pkcs8.pem` (plus DER
and non-PKCS#8 copies) for `localhost`, `proxy.impulse.local`, `127.0.0.1`,
and `::1`, valid for 365 days. Replace these files and paths for real use.

### Make the Key Readable by the Image User

`make certs-selfsigned` sets the private keys to mode `600`, owned by your host
user, so the image user (UID `10001`) cannot read the mounted key and startup
fails. `packaging/docker/scripts/fix-cert-perms.sh` grants read access through
a group instead: it sets the group of `certs/`, `proxy-key-pkcs8.pem`, and
`proxy-cert.pem` to a target group ID, and applies modes `750`, `640`, and
`644`. Its arguments are the certificate directory (default: the repository
`certs/`) and the group ID (default: `10001`).

The default group ID does not necessarily match the image: the Dockerfile
creates the user with a fixed UID but no fixed GID, so the group ID is chosen
when the image is built. Read it from the image and pass it explicitly:

```bash
docker run --rm --entrypoint id impulse:packaging
# uid=10001(impulse) gid=<gid>(impulse) groups=<gid>(impulse)

sudo ./packaging/docker/scripts/fix-cert-perms.sh "$(pwd)/certs" <gid>
```

Changing a file's group to a group you are not a member of requires root,
hence `sudo`.

## Run One Container

From the repository root, the packaged development inputs run as:

```bash
docker run --rm \
  --name impulse \
  -p 9889:9889/udp \
  -p 9889:9889/tcp \
  -v "$(pwd)/packaging/docker/config.docker.yaml:/etc/impulse/config.yaml:ro" \
  -v "$(pwd)/certs:/etc/impulse/certs:ro" \
  impulse:packaging
```

Publishing both protocols is intentional: TCP serves production HTTP/1.1 and
HTTP/2 through Pingora, while UDP serves experimental HTTP/3 on the same port.
The packaged configuration disables the optional metrics and Control API
listeners, so ports `9901` and `9902` are not published.

The placeholder backend in `config.docker.yaml` is container-local. Startup can
succeed without it, but proxied traffic cannot. Point it at a service on the
same Docker network or another address reachable from the container before
testing traffic.

## Run with Compose

The repository Compose file builds the same image, mounts the same packaged
configuration and certificates, and publishes only the proxy listener:

```bash
docker compose -f packaging/docker/docker-compose.yml up -d --build
docker compose -f packaging/docker/docker-compose.yml logs -f impulse
```

Stop it with:

```bash
docker compose -f packaging/docker/docker-compose.yml down
```

The Compose service sets `user: "0"`, so the container runs as root. Root can
read the mounted key even at mode `600`, which hides the permission problem
described above: a configuration that works under Compose can still fail with
`docker run` or any platform that keeps the image's UID `10001`. Review that
choice before production; the image itself defaults to UID `10001`. The Compose
service also sets `restart: unless-stopped`.

## Smoke Test

```bash
./packaging/docker/scripts/smoke-test.sh
```

The script starts the Compose stack with `--build`, waits up to 30 seconds for
the `impulse` service to be running, fails if port `9901` or `9902` is
published, prints the last 120 log lines, and stops the stack on exit. It uses
the Compose file, so it runs as root and needs the `certs/` files to exist; it
does not check the permissions step and does not send a request.

## Development Image

`packaging/docker/Dockerfile.dev` is a separate build-and-iterate image, not
used by any script or by the Compose file. It starts from `rust:1-bookworm`
with the same native toolchain, copies the repository `config/` and `certs/`
directories into the image (so create certificates first), runs a debug
`cargo build -p impulse --bin impulse`, and its default command is
`cargo run -p impulse --bin impulse -- --config config/config.development.yaml`.
That configuration binds `127.0.0.1` inside the container and enables the
Control API on port `9890` with a token read from
`certs/control-api-admin-token`, so it is not a way to serve traffic to the
host as written.

## Production Boundaries

- Build from a reviewed source tag and record the resulting local image digest
  for deployment; the repository does not establish an official published tag.
- Keep configuration, certificates, keys, and secret files in read-only mounts.
- Do not expose metrics or the Control API merely by publishing their ports.
  Configure their bind addresses, TLS, authentication, and network boundary as
  described in
  [Observability and Control Configuration](/docs/configuration/observability-and-control).
- Send container logs to stdout/stderr unless your platform has a deliberate
  file-volume and rotation policy.
- Use [Production Deployment](/docs/deployment/production) before serving real
  traffic.

## Related Pages

- [Quickstart](/docs/getting-started/quickstart)
- [Installation](/docs/getting-started/installation)
- [Configuration Reference](/docs/configuration/reference)
- [Production Deployment](/docs/deployment/production)
