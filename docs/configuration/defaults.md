# Configuration Defaults

This page lists the values Impulse applies when configuration fields are
omitted. Use it to answer two questions:

- which fields may be omitted from the YAML
- what value or behavior Impulse applies when they are omitted

Use [Configuration Reference](/docs/configuration/reference) for concise
examples and links to the page that owns each field's semantics and validation.

This page describes Impulse 0.7.10. Items marked **Unreleased** are on the
source `master` branch after the `v0.7.10` tag and are not in the `0.7.10`
release; see [Version scope](/docs/reference/status-and-limitations#version-scope).

## How Defaults Work

Defaults apply only when a field is omitted. Validation runs after defaults, so
enabling a related feature can make another field required.

Examples:

- `observability.control_api.enabled` defaults to `false`
- `observability.control_api.auth_token` defaults to `null`
- if you set `observability.control_api.enabled: true`, validation then requires
  a legacy or role-bearing bearer token, or required mTLS

## Common Mistakes

- assuming `null` and omission mean the same thing for every nested field
- assuming defaults make a section production-safe without reviewing operational implications
- reading defaults without also checking whether a related feature becomes required when enabled

## Important Non-Defaults

The following top-level and structural fields are still required and do not have a default:

- either `listen` or a non-empty `listeners` list
- `upstream`
- `upstream.<name>.route`
- `upstream.<name>.backends`
- `upstream.<name>.backends[].id`
- `upstream.<name>.backends[].address`

`listeners` defaults to `[]`. When non-empty, it replaces the legacy `listen`
block, and the legacy block may be omitted. Every effective listener must still
configure a complete TLS identity through
`tls.cert` plus `tls.key`, or through at least one `tls.certificates[]` entry.

## Top-Level Defaults

| Field | Default | Notes |
| --- | --- | --- |
| `version` | `1` | Current schema version |
| `listeners` | `[]` | Optional multi-listener override |
| `load_balancing` | `null` | No top-level balancing fallback; configure balancing under each upstream |
| `upstream_tls` | object defaults | See [Upstream TLS Defaults](#upstream-tls-defaults) |
| `secrets` | object defaults | No default provider and an empty provider map |
| `log` | object defaults | See [Log Defaults](#log-defaults) |
| `performance` | object defaults | See [Performance Defaults](#performance-defaults) |
| `observability` | object defaults | See [Observability Defaults](#observability-defaults) |
| `resilience` | object defaults | See [Resilience Defaults](#resilience-defaults) |
| `security` | object defaults | See [Security Defaults](#security-defaults) |

## Listen Defaults

| Field | Default | Notes |
| --- | --- | --- |
| `listen.protocol` | `"http3"` | The only accepted value; validation rejects anything else with `protocol: expected 'http3'`. An `http3` listener serves HTTP/1.1 and HTTP/2 through Pingora and HTTP/3 on the same address and port |
| `listen.port` | `9889` | Default listener port |
| `listen.address` | `"0.0.0.0"` | Bind all IPv4 interfaces |
| `listen.tls.cert` | `""` | Legacy/default certificate path stays empty until set |
| `listen.tls.key` | `""` | Legacy/default key path stays empty until set |
| `listen.tls.certificates` | `[]` | Optional SNI certificate map |
| `listen.tls.client_auth.enabled` | `false` | Client certificate auth off by default |
| `listen.tls.client_auth.require_client_cert` | `false` | No client cert requirement by default |
| `listen.tls.client_auth.ca_file` | `null` | No client CA bundle by default |

## Upstream TLS Defaults

These defaults apply to the top-level `upstream_tls` block and to per-upstream `upstream.<name>.tls` when that nested block is present but fields are omitted.

| Field | Default | Notes |
| --- | --- | --- |
| `upstream_tls.verify_certificates` | `true` | HTTPS upstream verification stays enabled |
| `upstream_tls.strict_sni` | `true` | Upstream SNI stays strict by default |
| `upstream_tls.ca_file` | `null` | No custom CA file |
| `upstream_tls.ca_dir` | `null` | No custom CA directory |
| `upstream_tls.client_certificate` | `null` | No file-backed client certificate chain |
| `upstream_tls.client_certificate_ref` | `null` | No secret-backed client certificate chain |
| `upstream_tls.client_key` | `null` | No file-backed client private key |
| `upstream_tls.client_key_ref` | `null` | No secret-backed client private key |

## Upstream and Backend Defaults

### Upstream-Level Defaults

| Field | Default | Notes |
| --- | --- | --- |
| `upstream.<name>.load_balancing.type` | `"round-robin"` | Applied when the upstream omits `load_balancing` |
| `upstream.<name>.load_balancing.key` | `null` | No hash/sticky key source by default |
| `upstream.<name>.auth` | object defaults | No authentication or authorization policy unless configured |
| `upstream.<name>.host_policy.mode` | `pass_through` | Preserve downstream host by default |
| `upstream.<name>.host_policy.host` | `null` | No rewrite target |
| `upstream.<name>.forwarded_headers.mode` | `overwrite` | Impulse rewrites forwarded headers by default |
| `upstream.<name>.compression.enabled` | `false` | Compression is disabled by default |
| `upstream.<name>.compression.minimum_size_bytes` | `1024` | Minimum eligible response size when compression is enabled |
| `upstream.<name>.cache.enabled` | `false` | Response caching is disabled by default |
| `upstream.<name>.cache.max_bytes` | `67108864` | 64 MiB storage budget when cache is enabled |
| `upstream.<name>.cache.max_entries` | `10000` | Entry cap when cache is enabled |
| `upstream.<name>.cache.max_object_bytes` | `1048576` | 1 MiB object cap when cache is enabled |
| `upstream.<name>.cache.max_ttl_secs` | `300` | Maximum origin freshness when cache is enabled |
| `upstream.<name>.tls` | `null` | Uses global `upstream_tls` unless an override block is set |

The cache's `max_ttl_secs` is a local upper bound on the origin freshness
lifetime. **Unreleased:** freshness deducts the greater of the `Age` header and
the apparent age derived from `Date` before the cap is applied, so the cap does
not make an already stale origin response fresh. `Expires` is evaluated
relative to `Date` when present. Already-stale responses and malformed or
duplicate freshness headers used in these calculations are not cached. See
[Cache and Compression](/docs/configuration/reference#cache-and-compression).

### Route Defaults

| Field | Default | Notes |
| --- | --- | --- |
| `upstream.<name>.route.host` | `null` | No host matcher unless set |
| `upstream.<name>.route.path_prefix` | `null` | No default path matcher; validation requires either host or path |
| `upstream.<name>.route.method` | `null` | No method restriction |

### Backend Defaults

| Field | Default | Notes |
| --- | --- | --- |
| `upstream.<name>.backends[].protocol` | `auto` | TLS backends negotiate HTTP/2 or HTTP/1.1; cleartext HTTP uses HTTP/1.1. See [Routing and Upstreams](/docs/configuration/routing-and-upstreams#backends) |
| `upstream.<name>.backends[].weight` | `100` | Equal weight unless overridden |
| `upstream.<name>.backends[].health_check` | `null` | No active health check block unless configured |

### Health Check Defaults

These apply when a backend provides a `health_check` object and omits individual fields.

| Field | Default | Notes |
| --- | --- | --- |
| `upstream.<name>.backends[].health_check.path` | `"/health"` | Default probe path |
| `upstream.<name>.backends[].health_check.interval` | `5000` | Probe interval in ms |
| `upstream.<name>.backends[].health_check.timeout_ms` | `1000` | Probe timeout in ms |
| `upstream.<name>.backends[].health_check.failure_threshold` | `3` | Consecutive failures before unhealthy |
| `upstream.<name>.backends[].health_check.success_threshold` | `2` | Consecutive successes before healthy |
| `upstream.<name>.backends[].health_check.cooldown_ms` | `5000` | Cooldown after failure in ms |

## Log Defaults

| Field | Default | Notes |
| --- | --- | --- |
| `log.level` | `"info"` | Standard default log verbosity |
| `log.file.enabled` | `false` | Logs go to stderr unless file logging is enabled |
| `log.file.path` | `"/var/log/impulse/impulse.log"` | Used only when file logging is enabled |
| `log.format` | `plain` | Human-readable text output |
| `log.access.mode` | `errors_only` | Successful request access lines are off by default; errors still produce access records |
| `log.access.sample_ratio` | `0.01` | Fraction of successful requests logged when mode is `sampled`; range `0.0`–`1.0` |

:::note[Unreleased]

File logging is asynchronous: messages are enqueued without waiting for disk
I/O. Its bounded queue holds 1,024 messages; queue-full or disconnected-writer
conditions and messages larger than 64 KiB can be dropped. Monitor
`impulse_application_log_dropped_messages_total` and
`impulse_application_log_write_failures_total` on the metrics endpoint. Audit
records written to the application log use a separate synchronous handle.

Request access logs, QUIC request diagnostics, and request tracing fields
record the request path without its query string, so query credentials and
signed URL values are not emitted in those fields. Routing and forwarding still
use the complete request target.

:::

`log.access.mode` also accepts `sampled` and `full`. The sample ratio applies
only in `sampled` mode.

## Performance Defaults

| Field | Default | Notes |
| --- | --- | --- |
| `performance.worker_threads` | detected CPU count | One global data-plane budget shared across listener/protocol groups; range `1`–`1024`. See [Worker Budget](#worker-budget) |
| `performance.control_plane_threads` | `2` | Tokio control-plane worker count |
| `performance.packet_shards_per_worker` | `1` | Preserves single-loop packet processing by default |
| `performance.packet_shard_queue_capacity` | `2048` | Bounded queue depth per shard |
| `performance.packet_shard_queue_max_bytes` | `67108864` | 64 MiB queued-byte cap per shard |
| `performance.reuseport` | `true` | Multi-socket reuse is enabled by default |
| `performance.pin_http3_workers` | `false` | CPU pinning for data-plane workers is off; when enabled, Pingora and HTTP/3 workers are pinned. `pin_workers` remains an accepted YAML alias |
| `performance.global_inflight_limit` | `4096` | Global request concurrency cap |
| `performance.per_upstream_inflight_limit` | `1024` | Per-upstream concurrency cap |
| `performance.inflight_acquire_wait_ms` | `0` | No micro-wait before shedding |
| `performance.backend_timeout_ms` | `2000` | General backend timeout |
| `performance.backend_connect_timeout_ms` | `500` | Backend connect timeout |
| `performance.backend_body_idle_timeout_ms` | `2000` | Backend response-body idle timeout |
| `performance.backend_body_total_timeout_ms` | `30000` | Backend response-body total timeout |
| `performance.backend_total_request_timeout_ms` | `35000` | End-to-end backend request timeout |
| `performance.shutdown_drain_timeout_ms` | `5000` | Shutdown drain budget |
| `performance.udp_recv_buffer_bytes` | `8388608` | 8 MiB UDP receive buffer |
| `performance.udp_send_buffer_bytes` | `8388608` | 8 MiB UDP send buffer |
| `performance.h2_pool_max_idle_per_backend` | `256` | Idle upstream keep-alive slots per configured backend; sizes one process-wide Pingora pool. See [Upstream Keep-Alive Pool](#upstream-keep-alive-pool) |
| `performance.h2_pool_idle_timeout_ms` | `90000` | Idle HTTP/2 pool timeout |
| `performance.h2_stream_window_bytes` | `8388608` | HTTP/2 upstream stream flow-control window; range `1`–`2147483647` |
| `performance.h2_connection_window_bytes` | `8388608` | HTTP/2 upstream connection flow-control window; range `1`–`2147483647` |
| `performance.backend_dns_refresh_enabled` | `false` | Hostname backend refresh off by default |
| `performance.backend_dns_refresh_interval_ms` | `30000` | DNS refresh interval |
| `performance.per_backend_inflight_limit` | `64` | Per-backend concurrency cap |
| `performance.connection_rate_limit_enabled` | `true` | Compile a connection-rate plugin into the active generation when available |
| `performance.connection_rate_limit_exact_global` | `false` | New-connection rate limits (HTTP/3 connections and HTTP/1.1/HTTP/2 TCP accepts) use a global bucket per worker unless exact global sharing is enabled; per-source buckets are always per worker |
| `performance.new_connections_per_sec` | `2000` | Token-bucket steady refill rate |
| `performance.new_connections_burst` | `500` | Token-bucket burst size |
| `performance.max_active_connections` | `20000` | Active-connection cap for HTTP/1.1/HTTP/2 (Pingora) and HTTP/3 connections; runtime may lower it to fit the process file-descriptor budget. See [Active Connection Limit](#active-connection-limit) |
| `performance.quic_max_idle_timeout_ms` | `5000` | QUIC idle timeout |
| `performance.quic_initial_max_data` | `10000000` | QUIC connection flow-control window |
| `performance.quic_initial_max_stream_data` | `1000000` | QUIC stream flow-control window |
| `performance.quic_initial_max_streams_bidi` | `100` | Max bidi streams per connection |
| `performance.quic_initial_max_streams_uni` | `100` | Max uni streams per connection |
| `performance.max_response_body_bytes` | `104857600` | 100 MiB upstream response cap |
| `performance.max_request_body_bytes` | `1000000` | 1 MiB client request-body cap |
| `performance.request_buffer_global_cap_bytes` | `67108864` | 64 MiB worker request-buffer cap |
| `performance.unknown_length_response_prebuffer_bytes` | `2097152` | 2 MiB unknown-length prebuffer cap |
| `performance.client_body_idle_timeout_ms` | `10000` | Client upload idle timeout |

### Worker Budget

`performance.worker_threads` is one data-plane budget shared by every Pingora
worker and every HTTP/3 execution unit. An HTTP/3 worker costs one execution
unit with `packet_shards_per_worker: 1`, and one dispatcher plus one thread per
shard (`packet_shards_per_worker + 1`) with more shards. Each `http3` listener
forms one Pingora group and one HTTP/3 group, and the minimum budget is one
worker per Pingora group plus one HTTP/3 worker per HTTP/3 group:

- one listener with the one-shard default: the minimum is `2`, and a budget of
  `4` gives 2 Pingora workers and 2 HTTP/3 workers
- one listener with `packet_shards_per_worker: 2`: the minimum is `4`, and
  budgets of `4`, `5`, and `6` give 1, 2, and 3 Pingora workers next to one
  HTTP/3 worker

The budget is divided by the minimum and each group gets that many workers; a
remainder too small for another HTTP/3 worker goes to the Pingora groups.

When omitted, the budget is the detected CPU count: the lower of the CPU
affinity mask and the cgroup CPU quota. Explicit and automatic budgets are both
capped at half the soft file-descriptor limit. An explicit value below the
topology minimum fails at startup with an error naming
`performance.worker_threads`; a budget that the CPU count or descriptor limit
reduces below the minimum also fails at startup.

### Upstream Keep-Alive Pool

The Pingora upstream keep-alive capacity is `h2_pool_max_idle_per_backend`
multiplied by the number of configured backends. It is reduced to fit the soft
file-descriptor limit after reserving listener sockets, metrics and Control API
connections, a runtime reserve of 64, and active connections (this reserve is
capped at half the soft limit). The capacity is then divided evenly across
Pingora workers; when it is smaller than the worker count, some workers get no
idle slot. Startup logs the result in a `Pingora keepalive capacity` line, at
warning level when descriptors reduce it.

### Active Connection Limit

`max_active_connections` limits both ingress paths. Each Pingora listener
group (all its workers together) admits at most this many TCP connections, and
each HTTP/3 worker admits at most this many QUIC connections in its own
connection registry. Connections above the limit are refused and counted in
`impulse_connection_cap_rejects`. At startup
the limit is lowered to what the soft file-descriptor limit can serve: the
soft limit minus listener sockets, metrics and Control API connections, a
runtime reserve of 64, and the idle keep-alive pool, divided by two (one
downstream and one upstream descriptor per connection) and by the number of
listener groups.
For example, the default `20000` becomes `175` at `ulimit -n 1024`. Startup
logs a warning with the configured and effective values. An explicitly lower
value is never raised. See
[Sizing and Capacity](/docs/operations/sizing-and-capacity).

## Resilience Defaults

### Adaptive Admission

| Field | Default | Notes |
| --- | --- | --- |
| `resilience.adaptive_admission.enabled` | `true` | Adaptive admission control on by default |
| `resilience.adaptive_admission.min_limit` | `64` | Minimum inflight ceiling |
| `resilience.adaptive_admission.max_limit` | `null` | No explicit upper bound unless configured |
| `resilience.adaptive_admission.decrease_step` | `16` | Step down on overload |
| `resilience.adaptive_admission.increase_step` | `16` | Step up on recovery |
| `resilience.adaptive_admission.high_latency_ms` | `500` | Latency threshold for pressure signals |

### Route Queue

| Field | Default | Notes |
| --- | --- | --- |
| `resilience.route_queue.default_cap` | `512` | Default per-upstream concurrent permit cap |
| `resilience.route_queue.global_cap` | `2048` | Global concurrent permit cap |
| `resilience.route_queue.shed_retry_after_seconds` | `1` | Retry-After hint on shed responses |
| `resilience.route_queue.caps` | `{}` | No per-route overrides by default |

### Scoped Rate Limits

| Field | Default | Notes |
| --- | --- | --- |
| `resilience.scoped_rate_limits` | `[]` | No per-instance token-bucket rules |
| `resilience.scoped_rate_limits[].key` | `null` | Scope-specific validation or defaults apply |
| `resilience.scoped_rate_limits[].route_allowlist` | `[]` | Empty means every upstream pool |
| `resilience.scoped_rate_limits[].idle_ttl_secs` | `300` | Idle local bucket lifetime |
| `resilience.scoped_rate_limits[].missing_identity` | `legacy_fallback` | **Unreleased:** behavior when the selected identity is missing: `reject`, `skip`, `peer_ip`, or `legacy_fallback` (authority, then path, then method) |
| `resilience.scoped_rate_limits[].max_identities` | `1024` | **Unreleased:** identity buckets kept per rule; must be greater than `0` |
| `resilience.scoped_rate_limits[].overflow` | `reject` | **Unreleased:** behavior when the identity table is full after expiry cleanup: `reject` or `skip` |

### Protocol Policy

| Field | Default | Notes |
| --- | --- | --- |
| `resilience.protocol.allow_0rtt` | `false` | 0-RTT disabled by default |
| `resilience.protocol.allow_connect` | `false` | CONNECT disabled by default |
| `resilience.protocol.early_data_safe_methods` | `["GET", "HEAD"]` | Safe methods allowed if 0-RTT is enabled |
| `resilience.protocol.max_headers_count` | `128` | Header count cap |
| `resilience.protocol.max_headers_bytes` | `16384` | 16 KiB aggregate header budget |
| `resilience.protocol.enforce_authority_host_match` | `true` | `:authority` and `Host` must align |
| `resilience.protocol.allowed_methods` | `[]` | Empty means no explicit allowlist |
| `resilience.protocol.denied_path_prefixes` | `[]` | No denied prefixes by default |
| `resilience.protocol.connect_allowed_ports` | `[]` | No CONNECT allowlist entries |
| `resilience.protocol.connect_allowed_authorities` | `[]` | No CONNECT authority allowlist entries |

### Circuit Breaker

| Field | Default | Notes |
| --- | --- | --- |
| `resilience.circuit_breaker.enabled` | `true` | Circuit breaker on by default |
| `resilience.circuit_breaker.failure_threshold` | `3` | Consecutive failures to open |
| `resilience.circuit_breaker.open_ms` | `30000` | Open interval in ms |
| `resilience.circuit_breaker.half_open_max_probes` | `1` | Probe requests allowed while half-open |

### Retry Budget

| Field | Default | Notes |
| --- | --- | --- |
| `resilience.retry_budget.enabled` | `true` | Retry budget enforcement on by default |
| `resilience.retry_budget.ratio_percent` | `10` | Global retry budget ratio. **Unreleased:** evaluated in a shared fixed 10-second window instead of lifetime counts |
| `resilience.retry_budget.per_route_ratio_percent` | `{}` | No per-route overrides by default |

### Brownout

| Field | Default | Notes |
| --- | --- | --- |
| `resilience.brownout.enabled` | `true` | Brownout policy on by default |
| `resilience.brownout.trigger_inflight_percent` | `90` | Brownout enters near saturation |
| `resilience.brownout.recover_inflight_percent` | `60` | Brownout exits with headroom |
| `resilience.brownout.core_routes` | `[]` | No explicit core-route list by default |

### Distributed Quota

| Field | Default | Notes |
| --- | --- | --- |
| `resilience.quota.enabled` | `false` | Distributed quota is off by default |
| `resilience.quota.enforcement` | `enforce` | Enforced unless explicitly set to `shadow` |
| `resilience.quota.backend_failure_policy` | `fail_closed` | Backend failures deny by default when quota is enabled |
| `resilience.quota.backend.kind` | `in_memory` | Local in-memory backend is the default base backend |
| `resilience.quota.backend.key_prefix` | `"impulse:quota"` | Default counter key prefix |
| `resilience.quota.backend` in-memory bucket cap | `4096` | Internal safety cap for active in-memory quota buckets; requests exceeding the cap fail according to the quota backend failure policy |
| `resilience.quota.backend.connect_timeout_ms` | `250` | Redis only |
| `resilience.quota.backend.command_timeout_ms` | `100` | Redis only |
| `resilience.quota.backend.max_inflight` | `1024` | Redis only |
| `resilience.quota.local_fallback` | `null` | No degraded local fallback unless configured explicitly |
| `resilience.quota.local_fallback.key_prefix` | `"impulse:quota:fallback"` | Default fallback key prefix when fallback is enabled |
| `resilience.quota.local_fallback.max_entries` | no default | Required when local fallback is configured |
| `resilience.quota.policies` | `[]` | Quota stays inert until explicit policies are configured |

### Watchdog

| Field | Default | Notes |
| --- | --- | --- |
| `resilience.watchdog.enabled` | `false` | Watchdog off by default |
| `resilience.watchdog.check_interval_ms` | `1000` | Poll interval |
| `resilience.watchdog.poll_stall_timeout_ms` | `5000` | Stall threshold |
| `resilience.watchdog.timeout_error_rate_percent` | `60` | Timeout-rate unhealthy threshold |
| `resilience.watchdog.min_requests_per_window` | `20` | Minimum request volume before action |
| `resilience.watchdog.overload_inflight_percent` | `95` | Overload inflight threshold |
| `resilience.watchdog.unhealthy_consecutive_windows` | `3` | Required consecutive bad windows |
| `resilience.watchdog.drain_grace_ms` | `8000` | Drain grace before restart |
| `resilience.watchdog.restart_cooldown_ms` | `120000` | Restart cooldown |
| `resilience.watchdog.restart_command` | `[]` | No structured restart command by default |

## Observability Defaults

### Metrics Endpoint

| Field | Default | Notes |
| --- | --- | --- |
| `observability.metrics.enabled` | `false` | Metrics endpoint disabled by default |
| `observability.metrics.required` | `false` | Startup does not require the metrics endpoint |
| `observability.metrics.address` | `"127.0.0.1"` | Loopback-only by default |
| `observability.metrics.allow_non_loopback` | `false` | Remote metrics require explicit opt-in and control-plane mTLS |
| `observability.metrics.port` | `9901` | Default metrics port |
| `observability.metrics.path` | `"/metrics"` | Default scrape path |
| `observability.metrics.detailed_plugin_timing` | `false` | Detailed asynchronous plugin timing metrics are opt-in |
| `observability.metrics.max_connections` | `512` | Concurrent metrics connections cap |
| `observability.metrics.connection_timeout_ms` | `30000` | Metrics connection timeout |

### Control API

| Field | Default | Notes |
| --- | --- | --- |
| `observability.control_api.enabled` | `false` | Control API disabled by default |
| `observability.control_api.required` | `false` | Startup does not require the control API |
| `observability.control_api.address` | `"127.0.0.1"` | Loopback-only by default |
| `observability.control_api.port` | `9902` | Default control API port |
| `observability.control_api.health_path` | `"/health"` | Health endpoint path |
| `observability.control_api.ready_path` | `"/ready"` | Readiness endpoint path |
| `observability.control_api.runtime_path` | `"/admin/runtime"` | Runtime summary path |
| `observability.control_api.restart_path` | `"/admin/runtime/restart"` | Restart control path |
| `observability.control_api.reload_path` | `"/admin/runtime/reload"` | Full config hot-reload path |
| `observability.control_api.reload_certs_path` | `"/admin/runtime/reload-certs"` | Certificate reload path |
| `observability.control_api.auth_token` | `null` | One valid bearer credential or required mTLS is needed when the API is enabled |
| `observability.control_api.auth_token_ref` | `null` | No secret reference for the legacy bearer token |
| `observability.control_api.max_connections` | `256` | Concurrent control API connections cap |
| `observability.control_api.connection_timeout_ms` | `30000` | Control API connection timeout |
| `observability.control_api.tls.client_auth.mode` | `disabled` | Client certificates are not used for API authentication by default |
| `observability.control_api.tls.client_auth.ca_file` | `null` | No client certificate CA file |
| `observability.control_api.tls.client_auth.ca_dir` | `null` | No client certificate CA directory |
| `observability.control_api.auth.bearer_tokens` | `[]` | No role-bearing bearer tokens |
| `observability.control_api.auth.identity_source` | `null` | No external identity source |
| `observability.control_api.auth.bearer_tokens[].role` | `viewer` | Default role when a bearer token omits its role |
| `observability.control_api.auth.bearer_tokens[].actor_id` | `null` | No actor identifier unless configured |
| `observability.control_api.authorization.protect_health` | `false` | Health probe is not role-protected by default |
| `observability.control_api.authorization.protect_ready` | `false` | Readiness probe is not role-protected by default |
| `observability.control_api.authorization.runtime_read_role` | `viewer` | Minimum role for runtime reads |
| `observability.control_api.authorization.runtime_mutate_role` | `operator` | Minimum role for runtime mutations |
| `observability.control_api.authorization.restart_role` | `admin` | Minimum role for restart requests |
| `observability.control_api.ip_allowlist.cidrs` | `[]` | No source-IP CIDR allowlist |
| `observability.control_api.ip_allowlist.trusted_proxy_cidrs` | `[]` | No trusted proxy CIDRs |
| `observability.control_api.ip_allowlist.trust_proxy_headers` | `false` | Forwarded source-IP headers are not trusted |
| `observability.control_api.audit.enabled` | `false` | Administrative audit output is disabled by default |
| `observability.control_api.audit.format` | `json` | JSON audit records |
| `observability.control_api.audit.sink` | `log` | Audit records use the application log when enabled |
| `observability.control_api.audit.file_path` | `null` | No audit file path |

### Tracing

| Field | Default | Notes |
| --- | --- | --- |
| `observability.tracing.enabled` | `false` | Tracing disabled by default |
| `observability.tracing.service_name` | `"impulse"` | Default OTLP service name |
| `observability.tracing.otlp_endpoint` | `null` | No exporter endpoint by default |
| `observability.tracing.sample_ratio` | `1.0` | Full sampling if tracing is enabled |

### Routing Transparency

| Field | Default | Notes |
| --- | --- | --- |
| `observability.routing.enabled` | `false` | Route-decision reporting disabled by default |
| `observability.routing.include_reason` | `true` | Include decision reasons when routing transparency is enabled |
| `observability.routing.expose_header` | `false` | Response header exposure disabled by default |
| `observability.routing.header_name` | `"x-impulse-route-decision"` | Default transparency header name |

## Authentication Defaults

Upstream authentication blocks have their own defaults, listed with their
fields in [Authentication and Secrets](/docs/configuration/authentication-and-secrets):

- API keys: `header_name` defaults to `x-api-key`
  ([API Keys](/docs/configuration/authentication-and-secrets#application-programming-interface-api-keys))
- JWT: `allowed_algorithms` defaults to `[HS256]`, `clock_skew_secs` to `30`,
  and the JWKS refresh interval, request timeout, cache TTL, and stale window to
  `300` s, `2000` ms, `900` s, and `3600` s
  ([JWT Fields](/docs/configuration/authentication-and-secrets#jwt-fields))
- external authorization: `timeout_ms` defaults to `1000` and `failure_mode`
  to `fail_closed`
  ([External Authorization](/docs/configuration/authentication-and-secrets#external-authorization))

## Secrets Defaults

| Field | Default | Notes |
| --- | --- | --- |
| `secrets.default_provider` | `null` | No default secret provider |
| `secrets.providers` | `{}` | No providers configured |
| `secrets.providers.<name>.base_dir` | `null` | File providers have no base directory unless configured |

## Security Defaults

| Field | Default | Notes |
| --- | --- | --- |
| `security.privileges.enabled` | `true` | Privilege drop is enabled by default |
| `security.privileges.user` | `"nobody"` | Default drop-to user |
| `security.privileges.group` | `"nogroup"` | Default drop-to group |

## Related Pages

- [Configuration Reference](/docs/configuration/reference)
- [Production Checklist](/docs/deployment/production#production-checklist)
