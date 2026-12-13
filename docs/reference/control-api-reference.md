# Control API Reference

This page is the authority for Impulse 0.7.10 Control API endpoints, roles,
request fields, response fields, and HTTP status semantics.

## Open These First

Use this table for common runtime-introspection tasks:

| Need | Endpoint |
|---|---|
| current runtime state, backend health, quota backend state, watchdog state, observability package metadata | `GET /admin/runtime` |
| retained generations, rollback candidates, and recent runtime operations | `GET /admin/runtime/history` |
| one generation's retained record and related entries | `GET /admin/runtime/history/{generation}` |
| check whether a candidate config is valid and compatible | `POST /admin/runtime/validate` |
| dry-run a change and record it in history | `POST /admin/runtime/preview` |
| commit a compatible runtime-managed change | `POST /admin/runtime/activate` |

## Endpoint Index

| Endpoint | Method | Default minimum role | Purpose |
| --- | --- | --- | --- |
| `/health` | `GET` | none (`viewer` when protected) | liveness |
| `/ready` | `GET` | none (`viewer` when protected) | readiness |
| `/admin/runtime` | `GET` | `viewer` | current runtime snapshot |
| `/admin/runtime/history` | `GET` | `viewer` | retained generations and operation history |
| `/admin/runtime/history/{generation}` | `GET` | `viewer` | one retained generation and related entries |
| `/admin/runtime/validate` | `POST` | `operator` | validate a candidate without mutating runtime |
| `/admin/runtime/preview` | `POST` | `operator` | validate and record a preview |
| `/admin/runtime/activate` | `POST` | `operator` | activate a compatible candidate generation |
| `/admin/runtime/rollback` | `POST` | `operator` | restore a retained generation |
| `/admin/runtime/reload` | `POST` | `operator` | legacy full-config reload shortcut |
| `/admin/runtime/reload-certs` | `POST` | `operator` | reload listener certificate material |
| `/admin/runtime/restart` | `POST` | `admin` | request controlled restart through the watchdog |

## Common Control API Flows

Replace angle-bracket placeholders with deployment-specific values.

### Read Current Runtime State

```bash
curl --http1.1 --cacert <path> \
  -H "Authorization: Bearer <token>" \
  https://<control-host>:<port>/admin/runtime
```

### Validate, Preview, and Activate a Candidate

```bash
curl --http1.1 --cacert <path> -X POST \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  https://<control-host>:<port>/admin/runtime/validate \
  -d '{"config_path":"<path>","reason":"preflight"}'

curl --http1.1 --cacert <path> -X POST \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  https://<control-host>:<port>/admin/runtime/preview \
  -d '{"config_path":"<path>","reason":"preview"}'

curl --http1.1 --cacert <path> -X POST \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  https://<control-host>:<port>/admin/runtime/activate \
  -d '{"config_path":"<path>","expected_generation":<active-generation>,"reason":"deploy"}'
```

Read `<active-generation>` from `runtime.generation` in `GET /admin/runtime` or
`active_generation` in `GET /admin/runtime/history`. Activate and reload reject
a body without `expected_generation` with `400`.

### Roll Back to a Retained Generation

```bash
curl --http1.1 --cacert <path> \
  -H "Authorization: Bearer <token>" \
  https://<control-host>:<port>/admin/runtime/history

curl --http1.1 --cacert <path> -X POST \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  https://<control-host>:<port>/admin/runtime/rollback \
  -d '{"target_generation":<target-generation>,"expected_active_generation":<active-generation>,"reason":"rollback"}'
```

## Protocol

The Control API uses **HTTP/1.1 over TLS**. HTTP/2 is not supported.

When using curl, pass `--http1.1` explicitly. Curl negotiates HTTP/2 by default
when connecting to a TLS endpoint, and the Control API rejects that connection:

```bash
curl --http1.1 --cacert <path> https://<address>:<port>/...
```

Use a certificate authority (CA) path that verifies the configured Control API certificate. Reserve
`--insecure` for isolated development diagnostics.

## Authentication

The exact TLS, bearer-token, mutual TLS (mTLS) identity, role-based access
control (RBAC), IP-allowlist, audit, and
connection-limit fields are defined in
[Observability and Control Configuration](/docs/configuration/observability-and-control).
This section describes how those settings affect HTTP requests.

Supported authentication shapes:

- bearer token only
- mTLS only
- mTLS + bearer token

Authentication and authorization are separate concerns:

- authentication proves who the caller is
- authorization decides whether the caller has `viewer`, `operator`, or `admin`

Bearer-token form:

```http
Authorization: Bearer <token>
```

Compatibility note:

- `observability.control_api.auth_token` remains supported as the legacy single-token admin credential
- the legacy token retains `admin` privileges
- new deployments should prefer `observability.control_api.auth.bearer_tokens[]` with explicit roles
- compatibility boundary: a new Impulse binary accepts legacy `auth_token` configs, but an older binary rejects configs that use the newer nested control-plane fields

Default role model:

- `viewer`: runtime snapshot and history reads
- `operator`: `viewer` plus validate, preview, activate, rollback, reload, and cert reload
- `admin`: `operator` plus restart

## Route Access Rules

Route families:

- `/health` and `/ready`: unauthenticated unless their protection flag is set
- `/admin/runtime*` reads: `authorization.runtime_read_role` (`viewer` by default)
- runtime mutation routes except restart: `authorization.runtime_mutate_role` (`operator` by default)
- `/admin/runtime/restart`: `authorization.restart_role` (`admin` by default)

Default contract rules:

- `viewer` is the minimum privileged read role
- `operator` is the minimum non-restart mutation role
- `admin` is required for restart
- responses distinguish invalid authentication from insufficient role

## Response Contract

Privileged routes distinguish authentication failure from authorization failure:

- `401 Unauthorized`: missing authentication or invalid authentication
- `403 Forbidden`: authenticated caller is under-scoped, or the source-address policy rejected the request
- `429 Too Many Requests`: authentication attempts from this peer are throttled

Gate failures return JSON with `error`, `reason`, and `required_role`:

```json
{"error":"unauthorized","reason":"missing_authentication","required_role":"operator"}
```

The reload and reload-certs routes add `"reloaded": false` to this body, and
the restart route adds `"accepted": false`.

| Status | `error` | `reason` values |
| --- | --- | --- |
| `401` | `unauthorized` | `missing_authentication`, `invalid_authorization_header` (header is not valid text), `invalid_bearer_token` (not a `Bearer` credential, or no configured token matches), `conflicting_authentication_principals` (a bearer token and an mTLS identity were both presented but do not reconcile to one actor) |
| `403` | `forbidden` | `insufficient_role`, `source_ip_not_allowed`, `malformed_forwarding_headers` (trusted proxy headers could not be parsed), `missing_peer_context` |
| `429` | `too_many_requests` | `authentication_throttled` |

Authentication throttling is keyed to the transport peer address, never to
forwarding headers. Five failed authentication attempts (missing or invalid
credentials) from one peer address within 60 seconds block that address for 60
seconds. While it is blocked, requests without valid credentials receive `429`
with `Retry-After: 60`. A request with valid credentials is still accepted and
clears the peer's failure record. Throttling applies only to routes that
require a role, so unprotected `/health` and `/ready` are not throttled.

The source-address policy (`ip_allowlist`) is checked before authentication
and applies to every route, including unprotected `/health` and `/ready`.

When Control API mTLS is `required`, a missing or invalid client certificate
fails during the TLS handshake and does not produce an HTTP `401` or `403`.

Other responses that do not use the JSON gate shape:

- An unknown path, or a known path with the wrong method, returns `404` with
  the plain-text body `not found`.
- When the Control API authentication policy changes (for example through an
  activation that edits `observability.control_api`) while a connection is
  open, the next request on that connection receives `401` with the plain-text
  body `control API authentication policy changed` and `Connection: close`.
  Reconnect and retry.
- If the server-side task for validate, preview, activate, reload, or rollback
  fails unexpectedly, the response is `500` with `{"error":"internal_error"}`.

## Request Bodies

Validate, preview, activate, reload, and rollback read a JSON request body:

- The body is limited to 64 KiB. A larger body returns `413` with
  `{"error":"request body exceeded 65536 bytes"}`.
- Unknown fields are rejected. A misspelled field, or a field that belongs to
  another endpoint (for example `expected_generation` sent to rollback),
  returns `400` with `{"error":"invalid request body: ..."}`.
- Validate, preview, activate, and reload accept an empty body and treat it as
  an empty object. Activate and reload then fail the `expected_generation`
  check. Rollback requires a body: an empty body returns `400` with
  `{"error":"request body is required"}`.
- `requested_by` is accepted for compatibility but ignored. Generation history
  and audit events record the authenticated actor (the identity's actor ID, or
  `control_api` when none is available), not a caller-supplied name.

Request fields for validate, preview, activate, and reload:

| Field | Type | Validate and preview | Activate and reload | Purpose |
| --- | --- | --- | --- | --- |
| `config_path` | string | Optional | Optional | Read this config file instead of the active runtime config source. A successful activation makes it the new active source. |
| `expected_generation` | integer | Optional | **Required** | The generation the caller expects to be active. Validate and preview use the active generation when it is omitted. Activate and reload return `400` with `{"error":"expected_generation is required for runtime mutation"}` when it is missing, and `409` when it does not match the active generation. |
| `reason` | string | Optional | Optional | Recorded in generation history and audit events. Defaults to the operation name, for example `runtime_activate`. |
| `requested_by` | string | Ignored | Ignored | Accepted for compatibility only. |

## Configuration Boundary

Configuration examples and validation rules intentionally live in
[Observability and Control Configuration](/docs/configuration/observability-and-control).
In particular, that page defines how protected health/readiness routes, custom
role thresholds, mTLS identities, trusted proxy headers, and connection limits
alter the defaults shown here.

## Endpoints

### `GET /health`

Purpose:

- liveness check
- watchdog state visibility

Returns `200` whenever the Control API can answer:

```json
{
  "status": "ok",
  "uptime_ms": 86400000,
  "watchdog": {
    "enabled": true,
    "degraded": false,
    "restart_requested": false
  }
}
```

A degraded watchdog or a pending restart does not change the status code;
inspect the `watchdog` fields.

Expected use:

- load balancer or platform liveness probe
- operator sanity check

### `GET /ready`

Purpose:

- readiness state for serving traffic

Returns `200` when `ready` is `true` and `503` otherwise, with the same body:

```json
{
  "ready": true,
  "healthy_backends": 3,
  "total_backends": 3,
  "restart_requested": false
}
```

`ready` is `true` only when no restart has been requested, the runtime is not
shutting down, and either no backends are configured or at least one backend is
healthy.

Expected use:

- deployment orchestration
- maintenance and rollout checks

### `GET /admin/runtime`

Purpose:

- runtime snapshot for operators

Default minimum role:

- `viewer`

Returns `200` with these top-level fields:

| Field | Contents |
| --- | --- |
| `uptime_ms` | Milliseconds since the Control API service started. |
| `protocols` | Support level per protocol: `http1` and `http2` are `stable`, `http3` is `experimental`. |
| `workers` | `expected`: the expected worker count. |
| `watchdog` | `enabled`, `degraded`, `restart_requested`, `restart_reason`, `restart_requested_at_ms`. |
| `adaptive_admission` | `enabled`, `current_limit`, `inflight_percent`. |
| `plugins` | `generation`, `compiled` and `active` plugin kinds, `required_but_unavailable`, and `health` (`status` `healthy` or `degraded`, `generation_aligned`, `active_instance_count`, optional `reason`). |
| `quota` | `enabled`, `enforcement`, `backend_failure_policy`, `active_backend`, `backend_status`, and per-policy `policies`. |
| `observability` | Introspection metadata, described below. |
| `auth` | `providers`: one entry per upstream, with a `jwt` object when the upstream uses JWT authentication. Reason counts for `jwt_validation_failures`, `jwt_algorithm_rejections`, and `unknown_kid_events`. |
| `jwks` | `sources`: per JWKS source cache state, key count, and last refresh attempt, success, and failure. |
| `backends` | `healthy`, `total`, and a `lifecycle` entry per backend with health, membership, resolved addresses, and per-upstream placements. |
| `metrics` | `requests_total`, `requests_success`, `requests_failure`, `active_connections`, `backend_timeouts`, `backend_errors`. |
| `tls` | `listeners` keyed by `<address>:<port>` and `upstreams` with one entry per upstream name. Listener file paths are reduced to their file name. |
| `secrets` | Configured secret `providers` and loaded secret `material` metadata. No secret values or references. |
| `extension_model` | `status` is `compiled_only`: plugins are compiled in; there is no dynamic plugin interface. |
| `runtime` | `generation` and `config_path` of the active generation. Omitted when no runtime generation is available. |

There is no top-level `generation` or `readiness` field. Read the active
generation from `runtime.generation` or `observability.current_generation`, and
readiness from `GET /ready`.

Expected use:

- debugging
- rollout validation
- incident response

The `observability` block is the runtime-introspection entry point for
operators. `GET /admin/runtime/history` and
`GET /admin/runtime/history/{generation}` return the same block:

| Field | Contents |
| --- | --- |
| `contract_version` | Observability contract version, currently `v1`. |
| `audit_schema_version` | Audit event schema version, currently `v1`. |
| `audit_sink` | `enabled`, `target` (`log` or `file`), `degraded`, and `reason` when degraded. The only degraded reason is `writer_thread_start_failed`: the file sink's writer thread could not start and audit events are dropped until restart. |
| `current_generation` | The active generation, or `null` when none is available. |
| `dashboard_packages` | Legacy dashboard identifiers with `dashboard_id`, `definition_path`, and `focus`. |
| `backend_health_summary` | `availability` (`empty`, `healthy`, or `degraded`), `placed_total`, `healthy`, `unhealthy`, `unknown`, `active_membership`, `suppressed_membership`, `removed_membership`. |
| `quota_backend_health_summary` | `enabled`, `active_backend` (`in_memory` or `redis`), `availability`, `degraded`, optional `health_reason` and `last_observed_at_unix_ms`, and `recent_error_count`. |
| `recent_admin_actions` | Up to five most recent generation change events: `kind`, `operation`, `generation`, `status`, `requested_at_ms`, `event_emitted_at_ms`, `summary`, and, when set, `config_version`, `requested_by`, `trigger_source`, and `completed_at_ms`. |

The block has no `documentation` field.

`dashboard_packages` is retained as a compatibility field. In the source
checkout, the `retries_hedges` identifier is stale: the referenced Grafana
dashboard and Prometheus rules remain shipped but query removed hedge series.
Treat these values as legacy identifiers, not evidence that those series are
available. The mismatch is tracked in
[Observability Operations](/docs/operations/observability).

Abbreviated example for one listener and one upstream with no authentication
or quota policy. Array contents depend on the configuration and on the plugin
features compiled into the binary; two of the six `dashboard_packages` entries
are shown.

```json
{
  "uptime_ms": 86400000,
  "protocols": { "http1": "stable", "http2": "stable", "http3": "experimental" },
  "workers": { "expected": 4 },
  "watchdog": {
    "enabled": true,
    "degraded": false,
    "restart_requested": false,
    "restart_reason": "",
    "restart_requested_at_ms": 0
  },
  "adaptive_admission": { "enabled": true, "current_limit": 2048, "inflight_percent": 2 },
  "plugins": {
    "generation": 12,
    "compiled": ["api_key_auth", "jwt_auth", "external_auth", "quota"],
    "active": [],
    "required_but_unavailable": [],
    "health": { "status": "healthy", "generation_aligned": true, "active_instance_count": 0 }
  },
  "quota": {
    "enabled": false,
    "enforcement": "enforce",
    "backend_failure_policy": "fail_closed",
    "active_backend": "in_memory",
    "backend_status": { "availability": "disabled", "degraded": false, "recent_errors": [] },
    "policies": []
  },
  "observability": {
    "contract_version": "v1",
    "audit_schema_version": "v1",
    "audit_sink": { "enabled": true, "target": "log", "degraded": false },
    "current_generation": 12,
    "dashboard_packages": [
      {
        "dashboard_id": "edge_traffic",
        "definition_path": "deploy/observability/grafana/edge-traffic.json",
        "focus": "edge traffic, status mix, and latency"
      },
      {
        "dashboard_id": "control_plane",
        "definition_path": "deploy/observability/grafana/control-plane.json",
        "focus": "runtime activity, watchdog state, and control-plane health"
      }
    ],
    "backend_health_summary": {
      "availability": "degraded",
      "placed_total": 3,
      "healthy": 2,
      "unhealthy": 1,
      "unknown": 0,
      "active_membership": 3,
      "suppressed_membership": 0,
      "removed_membership": 0
    },
    "quota_backend_health_summary": {
      "enabled": false,
      "active_backend": "in_memory",
      "availability": "disabled",
      "degraded": false,
      "recent_error_count": 0
    },
    "recent_admin_actions": []
  },
  "auth": {
    "providers": [{ "upstream": "api" }],
    "jwt_validation_failures": [],
    "jwt_algorithm_rejections": [],
    "unknown_kid_events": []
  },
  "jwks": { "sources": [] },
  "backends": {
    "healthy": 2,
    "total": 3,
    "lifecycle": [
      {
        "backend": "api-1",
        "health": "unhealthy",
        "health_reason": "timeout",
        "membership": "active",
        "authority_host": "10.0.0.11",
        "authority_port": 8080,
        "resolved_addrs": ["10.0.0.11:8080"],
        "resolution_generation": 1,
        "last_refresh_success_at_unix_seconds": null,
        "placements": [
          { "upstream": "api", "backend_index": 0, "healthy": false, "active_requests": 0, "ewma_latency_ms": null }
        ]
      }
    ]
  },
  "metrics": {
    "requests_total": 120345,
    "requests_success": 119800,
    "requests_failure": 545,
    "active_connections": 37,
    "backend_timeouts": 12,
    "backend_errors": 30
  },
  "tls": {
    "listeners": {
      "0.0.0.0:9889": {
        "default_cert": ".../fullchain.pem",
        "default_key": ".../privkey.pem",
        "default_cert_not_after_unix_seconds": 1798761600,
        "sni_names": [],
        "client_auth_enabled": false,
        "require_client_cert": false,
        "generation": 1,
        "last_loaded_at_unix_ms": 1765500000000,
        "last_reload_status": "loaded"
      }
    },
    "upstreams": {
      "api": {
        "verify_certificates": true,
        "strict_sni": true,
        "custom_ca_file_configured": false,
        "custom_ca_dir_configured": false
      }
    }
  },
  "secrets": { "providers": [], "material": [] },
  "extension_model": {
    "status": "compiled_only",
    "details": "Plugins are statically compiled and generation-owned; no dynamic in-process plugin ABI is exposed."
  },
  "runtime": { "generation": 12, "config_path": "/etc/impulse/config.yaml" }
}
```

A listener's `last_reload_status` is `loaded` after startup and
`cert_reload_applied` after a successful `reload-certs`.

### `POST /admin/runtime/validate`

Purpose:

- parse and validate a candidate config, and report whether it could be activated — without touching the running runtime

Returns `200` with the candidate plan, per-domain diff, and rejected changes.
An incompatible candidate still returns `200`; inspect `rejected_changes` and
`candidate_status`. A malformed body returns `400`, and an oversized body
returns `413`.

The body is optional. See [Request Bodies](#request-bodies) for the fields.

Expected use:

- CI gating on config changes before a deploy
- confirming a config is loadable before scheduling a maintenance window

Default minimum role:

- `operator`

Example:

```bash
curl --http1.1 --cacert <path> -X POST https://<control-host>:<port>/admin/runtime/validate \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  -d '{"config_path":"<path>","reason":"preflight"}'
```

### `POST /admin/runtime/preview`

Purpose:

- same planning work as validate, recorded in generation history as an operator preview

Returns `200` with the same plan shape as validate. Neither endpoint mutates
the active generation. The body is optional and takes the same fields as
validate.

Expected use:

- operator dry-run immediately before an activation, when you want the attempt in the audit trail

Default minimum role:

- `operator`

### `POST /admin/runtime/activate`

Purpose:

- stage and commit a config change, returning the structured activation result

Request body: `expected_generation` is required; `config_path` and `reason`
are optional. See [Request Bodies](#request-bodies).

Returns `202` on success with the activation result: `request`,
`active_generation`, `activated_generation`, `status`, `rejected_changes`, and
`history_entry`. Failures are classified rather than collapsed into `500`:

| Status | Meaning |
| --- | --- |
| `400` | `expected_generation` is missing, the body is malformed or has an unknown field, or the candidate config is invalid |
| `409` | conflict — a stale `expected_generation`, or changes that require a restart |
| `413` | the body is larger than 64 KiB |
| `500` | resource preparation failed, or the runtime swap itself failed |

A missing `expected_generation` returns:

```json
{"error":"expected_generation is required for runtime mutation"}
```

A rejected activation returns `error`, `reason`, `rejection_reason`,
`active_generation`, `candidate_generation`, `status`, `rejected_changes`, and
`history_entry`.

Expected use:

- the preferred activation path — prefer this over the legacy `/reload` shortcut, since it returns the full diff, rejection detail, and generation history entry

Default minimum role:

- `operator`

Example:

```bash
curl --http1.1 --cacert <path> -X POST https://<control-host>:<port>/admin/runtime/activate \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  -d '{"config_path":"<path>","expected_generation":<active-generation>,"reason":"deploy"}'
```

### `POST /admin/runtime/rollback`

Purpose:

- restore a previously retained runtime generation

Required request body:

| Field | Type | Required | Purpose |
| --- | --- | --- | --- |
| `target_generation` | integer | Yes | The retained generation to restore. |
| `expected_active_generation` | integer | Yes | The generation the caller expects to be active. Missing: `400` with `{"error":"expected_active_generation is required for runtime rollback"}`. Mismatched: `409`. |
| `reason` | string | No | Recorded in generation history and audit events. Defaults to `runtime_rollback`. |
| `requested_by` | string | No | Accepted for compatibility and ignored; the authenticated actor is recorded. |

The rollback body does not accept `expected_generation` or `config_path`; they
are rejected as unknown fields.

Returns `202` on success with the rollback result: `request`,
`active_generation`, `rolled_back_to`, `status`, `rejected_changes`, and
`history_entry`. Failures:

| Status | Meaning |
| --- | --- |
| `400` | empty body (`{"error":"request body is required"}`), malformed body, missing `target_generation` or `expected_active_generation`, an unknown field, or a target whose configuration is invalid |
| `403` | the target generation has different Control API security settings and the caller does not have the `admin` role |
| `404` | the target generation is not retained (unknown generation) |
| `409` | the target is retained but not rollback-eligible, or the active generation moved |
| `413` | the body is larger than 64 KiB |
| `500` | resource preparation failed, or the rollback swap itself failed |

Rolling back to a generation whose `observability.control_api` authentication
token, token reference, TLS settings, `auth`, `authorization`, `ip_allowlist`,
or `audit` settings differ from the active generation requires a caller with
the `admin` role, even though the route's minimum role is `operator`. Other
callers receive:

```json
{"rolled_back":false,"error":"forbidden","reason":"rollback_changes_control_api_security"}
```

Other rejections return `error`, `rejection_reason`, `active_generation`,
`target_generation`, `rolled_back_to`, `status`, `rejected_changes`, and
`history_entry`.

Use `GET /admin/runtime/history` first to pick a target whose `rollback_candidate` is `true`.

Default minimum role:

- `operator` (`admin` when the rollback changes Control API security settings)

Example:

```bash
curl --http1.1 --cacert <path> -X POST https://<control-host>:<port>/admin/runtime/rollback \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  -d '{"target_generation":<target-generation>,"expected_active_generation":<active-generation>}'
```

### `GET /admin/runtime/history`

Purpose:

- list retained runtime generations and the recorded history of control-plane operations

Response shape:

| Field | Type | Purpose |
| --- | --- | --- |
| `active_generation` | integer | The generation serving traffic. |
| `observability` | object | The same introspection block as `GET /admin/runtime`; see [`GET /admin/runtime`](#get-adminruntime). |
| `retained_generations` | array | Retained generation records — the state needed to choose a rollback target. |
| `entries` | array | Operation log (validate, preview, activate, rollback), newest first. |

Each entry in `retained_generations`:

| Field | Type | Purpose |
| --- | --- | --- |
| `generation` | integer | The generation number. |
| `status` | string | One of `active`, `previous`, `failed_prepare`, `rolled_back`, `superseded`. |
| `rollback_candidate` | bool | Whether `/admin/runtime/rollback` accepts this generation as a target. |
| `has_bundle` | bool | Whether the runtime bundle is still retained. A rollback target needs `true`. |
| `note` | string | Present only when there is explanatory detail, e.g. why a staged prepare failed. |

`status: failed_prepare` records a candidate generation that was never successfully prepared; it has `has_bundle: false` and carries the failure reason in `note`.

Each entry in `entries` has `generation`, `operation` (`validate`, `preview`,
`activate`, or `rollback`), `status`, `config_source`, `config_version`,
`requested_by`, `trigger_source`, `requested_at_ms`, `completed_at_ms`,
`summary`, `diff`, and `rejected_changes`.

History is held in memory and is lost on restart. Retention is fixed:

| Record | Retained |
| --- | --- |
| `retained_generations` | the active generation plus up to 8 earlier generation records |
| `entries` | the 32 most recent operations |
| generation change events (source of `observability.recent_admin_actions`) | the 64 most recent; the snapshot shows the 5 newest |

Expected use:

- choosing a safe rollback target
- auditing who changed runtime config, when, and from which config source
- diagnosing why a staged activation never committed
- correlating runtime operations with audit and observability views

Default minimum role:

- `viewer`

Example:

```bash
curl --http1.1 --cacert <path> \
  -H "Authorization: Bearer <token>" \
  https://<control-host>:<port>/admin/runtime/history
```

### `GET /admin/runtime/history/{generation}`

Purpose:

- the retained-generation record and operation entries for a single generation

Returns `200` with `generation`, `observability`, its `retained_generation`,
and related `entries`. Returns `404` with
`{"error":"generation <n> not found in runtime history"}` when the generation
is not retained. A non-numeric `{generation}` returns the plain-text `404`.

Default minimum role:

- `viewer`

### `POST /admin/runtime/reload`

Legacy shortcut. Prefer `POST /admin/runtime/activate`, which returns the full diff and rejection detail.

Purpose:

- reload the full config from disk and apply changes to upstreams, backends, policies, timeouts, and `log.level`

Config source:

- without `config_path`, the reload re-reads the **active runtime config source**
- after startup, the active source is the startup path; activating another
  `config_path` makes that path the source for later reloads
- pass `config_path` in the body to read a different file; a successful activation makes that path the new active source

Important scope note:

- listener bind addresses, control API bind, and metrics bind cannot change without a restart
- log format/file settings, tracing config (`observability.tracing.*`), and
  `performance.control_plane_threads` require a restart; `log.level` applies live
- in-flight requests on the old config complete normally; new requests use the new config immediately

Expected use:

- adding or removing backends
- changing load balancing, timeouts, resilience, or routing policy at runtime

Default minimum role:

- `operator`

Request body: the same fields as activate. `expected_generation` is required;
a request with no body, or a body without `expected_generation`, returns `400`
with `{"error":"expected_generation is required for runtime mutation"}`. See
[Request Bodies](#request-bodies).

Returns `202` on success:

```json
{"reloaded":true,"generation":13,"candidate_generation":13,"status":"active"}
```

A rejected reload returns `reloaded: false` with `error`, `reason`,
`rejection_reason`, `generation` (the active generation), `candidate_generation`,
and `status`. The status is `400` for an invalid candidate config, `409` for a
stale `expected_generation` or a restart-required change, and `500` when
resource preparation failed, runtime state was unavailable, or the swap failed.

Example, re-reading the active config source:

```bash
curl --http1.1 --cacert <path> -X POST https://<control-host>:<port>/admin/runtime/reload \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  -d '{"expected_generation":<active-generation>}'
```

Activating an alternate config file:

```bash
curl --http1.1 --cacert <path> -X POST https://<control-host>:<port>/admin/runtime/reload \
  -H "Authorization: Bearer <token>" \
  -H "content-type: application/json" \
  -d '{"config_path":"<path>","expected_generation":<active-generation>}'
```

### `POST /admin/runtime/reload-certs`

Purpose:

- reload listener certificate and related trust material for **new handshakes**

Important scope note:

- this is not full config hot reload
- existing sessions keep their already-negotiated certificate and auth state
- it reloads every active listener's default and SNI identities and client-auth
  CA from their configured paths; it does not reload upstream TLS material

Request: no body is read.

The reload is staged across all listeners. On success it returns `202`:

```json
{
  "reloaded": true,
  "reason": "cert_reload_applied",
  "listener_count": 1,
  "listeners": [
    {
      "listener": "0.0.0.0:9889",
      "status": "cert_reload_applied",
      "loaded_at_unix_ms": 1765500000000,
      "generation": 2,
      "default_cert_not_after_unix_seconds": 1798761600
    }
  ]
}
```

`generation` is the listener TLS generation, which increases on each
successful reload; it is not the runtime generation.

If any listener's material fails to load, no listener is changed and the
response is `500`:

```json
{
  "reloaded": false,
  "reason": "cert_reload_failed",
  "listeners": [
    {
      "listener": "0.0.0.0:9889",
      "status": "failed",
      "reason": "listener_tls_invalid",
      "error": "<load error>"
    }
  ]
}
```

If staging succeeds but installing the new state fails, the `500` body has
`reloaded: false`, `reason: "cert_reload_failed"`, and an `error` string
instead of `listeners`.

Expected use:

- listener certificate rotation
- listener trust-material refresh

Default minimum role:

- `operator`

Example:

```bash
curl --http1.1 --cacert <path> -X POST https://<control-host>:<port>/admin/runtime/reload-certs \
  -H "Authorization: Bearer <token>"
```

### `POST /admin/runtime/restart`

Purpose:

- request a controlled restart/drain workflow through the watchdog coordinator

Request: no body is read.

| Status | Body | Meaning |
| --- | --- | --- |
| `202` | `{"accepted":true,"restart_requested":true,"reason":"admin_runtime_api"}` | The watchdog accepted the restart request. |
| `409` | `{"accepted":false,"restart_requested":<bool>,"reason":"restart pending or cooldown active"}` | A restart is already pending or the watchdog restart cooldown is active. |
| `503` | `{"accepted":false,"error":"watchdog disabled"}` | The watchdog is disabled, so no restart can be requested. |

After a restart is accepted, `GET /ready` returns `503` because
`restart_requested` is `true`.

Expected use:

- operational restart requests
- orchestrated maintenance flow

Default minimum role:

- `admin`

## Audit Event Shape

The Control API audit stream is the operator history surface for admin-plane
actions. Audit sink configuration is defined in
[Observability and Control Configuration](/docs/configuration/observability-and-control#audit-output).

Current audit schema version:

- `v1`

The stable top-level event fields are:

- `schema_version`
- `event_id`
- `event_type`
- `time_unix_ms`
- `request_id`
- `trace_id`
- `span_id`
- `listener`
- `upstream`
- `backend`
- `actor`
- `action`
- `target`
- `generation`
- `result`
- `reason`
- `failure_class`
- `peer_addr`
- `authn`

`request_id`, `trace_id`, `span_id`, `listener`, `upstream`, `backend`,
`reason`, `failure_class`, and `peer_addr` are omitted when they have no value.
`upstream` and `backend` are part of the schema but are not set by any current
Control API event.

Use audit for actor attribution, authn and authz failure history, and attempt-versus-result correlation for runtime operations.

## Related Pages

- [Metrics Reference](/docs/reference/metrics-reference)
- [Control Plane](/docs/operations/control-plane)
- [Operations Runbook](/docs/operations/runbook)
