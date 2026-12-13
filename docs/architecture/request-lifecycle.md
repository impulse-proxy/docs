# Request Lifecycle

This page describes the Pingora HTTP/1.1 and HTTP/2 proxy path and the separate
experimental HTTP/3 request path in Impulse 0.7.10. It focuses on decision
ownership and stage order rather than wire-level detail. Items marked
**Unreleased** are on the source `master` branch after the `v0.7.10` tag and
are not in the `0.7.10` release; see
[Version scope](/docs/reference/status-and-limitations#version-scope).

See [Architecture Overview](/docs/architecture/overview) for the canonical
crate and subsystem ownership map.

## Flow

The two ingress paths share route resolution, the compiled plugin plan, and
admission services, but they run the stages in a different order. Each stage
can end the request with a local response; a locally rejected request does not
reach backend dispatch.

### Pingora HTTP/1.1 and HTTP/2

```mermaid
flowchart TD
    validate["1. Request validation"] --> route["2. Route resolution"]
    route --> sync["3. Synchronous plugins: API key, JWT, scoped rate limits"]
    sync --> quota["4. Quota"]
    quota --> extauth["5. External auth (selects the backend first)"]
    extauth --> brownout["6. Brownout rejection"]
    brownout --> body["7. Declared body-size check"]
    body --> permits["8. Admission permits"]
    permits --> cache["9. Response cache lookup"]
    cache --> peer["10. Backend selection in upstream_peer"]
    peer --> exchange["11. Pingora H1/H2 exchange and retries"]
    exchange --> response["12. Response processing"]
    response --> outcome["13. Outcome and backend feedback"]
```

| Stage | Behavior | Local response |
| --- | --- | --- |
| 1. Request validation | Method, target, header count and size, and protocol policy checks | Validation status, such as `400` |
| 2. Route resolution | Matches method, path, and authority against the active generation's route index | `502` `no route` |
| 3. Synchronous plugins | Runs the route's request gate in fixed order: API key, JWT, scoped rate limits | Plugin rejection, such as `401` or `429` |
| 4. Quota | Evaluates distributed quota before external auth | `429` or `503` |
| 5. External auth | Runs only when the route has external authorization. Pingora selects the backend first so the backend address can be sent to the authorization service | Authorization decision, `503`, or `504` |
| 6. Brownout rejection | The brownout decision is computed with the plugins in stages 3 and 4, but its rejection is written only after external auth | `503` with `Retry-After` |
| 7. Declared body-size check | Compares `Content-Length` with `performance.max_request_body_bytes`; tunnels are exempt | `413` |
| 8. Admission permits | Acquires adaptive admission, route queue, global inflight, and per-upstream inflight permits, in that order | `503` with `Retry-After` |
| 9. Response cache lookup | Runs only when the route has a response cache policy; a hit is served without contacting a backend | None |
| 10. Backend selection | Pingora's `upstream_peer` selects a backend when none was selected in stage 5, and again for each retry | None |

Compression for a route with a response compression policy is configured on the
Pingora session at the end of stage 8 and applied while the response is
written.

### HTTP/3

```mermaid
flowchart TD
    validate["1. Header validation"] --> early["2. Early-data check"]
    early --> streams["3. Stream cap"]
    streams --> route["4. Route resolution and synchronous plugins"]
    route --> target["5. Backend selection"]
    target --> reject["6. Plugin and brownout rejection"]
    reject --> extauth["7. External auth (asynchronous)"]
    extauth --> quota["8. Quota (asynchronous)"]
    quota --> permits["9. Admission permits"]
    permits --> cache["10. Response cache lookup"]
    cache --> exchange["11. HTTP/3-side transport and retries"]
    exchange --> response["12. Response processing"]
    response --> outcome["13. Outcome and backend feedback"]
```

| Stage | Behavior | Local response |
| --- | --- | --- |
| 1. Header validation | Pseudo-headers, header count and size, and protocol policy checks | Validation status, such as `400` |
| 2. Early-data check | Runs before routing; see [Early Data](#early-data) | `425 Too Early` |
| 3. Stream cap | Rejects a request stream when the connection already holds `performance.quic_initial_max_streams_bidi` streams | `503` `too many concurrent streams` |
| 4. Route resolution and synchronous plugins | Same route service and request gate as Pingora: API key, JWT, scoped rate limits. Brownout is evaluated here | `502` when no route matches |
| 5. Backend selection | The shared selection service picks the backend before plugin rejections are applied | `503` `no healthy backends`, or `502` for other resolution failures |
| 6. Plugin and brownout rejection | Writes any rejection from stage 4 | Plugin rejection, or `503` for brownout |
| 7. External auth | Runs as an asynchronous task when the route has external authorization | Authorization decision, `503`, or `504` |
| 8. Quota | Runs as an asynchronous task after external auth | `429` or `503` |
| 9. Admission permits | Acquires adaptive admission, route queue, global inflight, and per-upstream inflight permits without waiting, then rechecks that the selected backend is still healthy | `503` |
| 10. Response cache lookup | Runs in the dispatch task when the route has a response cache policy | None |

The request body limit is enforced on HTTP/3 as body frames arrive, and an
oversized body is rejected with `413`.

### Asynchronous HTTP/3 Policy Work

Since 0.7.8, HTTP/3 external authorization and quota checks run as
asynchronous tasks, so a slow authorization service or quota backend does not
block the HTTP/3 packet worker. The worker is woken when the task completes.

Concurrent asynchronous policy tasks are bounded by one semaphore per runtime
generation, sized from `performance.global_inflight_limit`. There is no
separate setting. When no permit is available:

- external auth is treated as an authorization-service failure: with
  `failure_mode: fail_closed` the request receives `503`
  `external auth unavailable`; with `fail_open` it is admitted
- quota returns `503` `quota evaluation failed`, independent of the quota
  `backend_failure_policy`

The Pingora path runs external auth and quota inside its own asynchronous
request filter and does not use this semaphore.

## 1. Ingress Intake and Validation

The HTTP/3 ingress owns UDP, QUIC/TLS, HTTP/3 connection and stream state.
Pingora's proxy service owns TCP/TLS, HTTP/1.1 or HTTP/2 request intake, and
HTTP/1.1-specific upgrade detection.

Each ingress validates its wire contract and produces the HTTP semantics needed
by shared services. Connection, stream, and Pingora session objects remain
protocol-owned; they are not shared request-policy types.

### Early Data

Early data (0-RTT) applies only to the HTTP/3 ingress. When the QUIC
connection is still in early data, a request is accepted only when
`resilience.protocol.allow_0rtt` is true and the method is in
`early_data_safe_methods`. Any other request receives `425 Too Early` before
route resolution, so it never reaches plugins, admission, or a backend.

`impulse_early_data_accepted` counts admitted early-data requests.
`impulse_early_data_rejected` counts requests rejected by the method policy and
early-data requests that failed header validation.

## 2. Route Resolution and Backend Selection

The shared route service matches the validated method, path, and authority
against the active generation's route index. It returns the upstream identity
and match metadata.

Backend selection happens at different points on the two paths:

- Pingora selects lazily in `upstream_peer`, after admission permits and the
  cache lookup, so a rejected request or a cache hit never selects a backend.
  The exception is a route with external authorization, where the backend is
  selected before the authorization call.
- HTTP/3 selects through the shared selection service right after route
  resolution and before plugin rejections are applied. Any selection
  accounting is finalized by the outcome path.

Readiness and retry exclusions are applied before dispatch and attempt
accounting.

## 3. Request Plugins and Admission

The chosen upstream supplies the request policy and the compiled plugin plan.
The host fixes plugin order; configuration cannot reorder it:

- synchronous request gate: API key, JWT, scoped rate limits
- asynchronous request gate: external authorization and quota

Quota runs before external authorization on Pingora and after it on HTTP/3.
Brownout is evaluated with the request plugins on both paths. Route queue,
global inflight, per-upstream inflight, and adaptive admission are applied as
permits after the plugins.

Request plugins run once per request. Retries do not repeat authentication,
scoped rate limits, quota, or external authorization.

Admission services return typed decisions. Pingora's proxy service and the
HTTP/3 ingress retain protocol lifecycle duties; they should not invent
different policy semantics.

## 4. Upstream Request Preparation

After admission, request preparation applies:

- host-policy and forwarded-header application
- protocol-required request-header sanitization (Pingora's standard upstream
  policy for H1/H2; the HTTP/3 bridge applies its own translation rules)
- body-mode shaping
- HTTP/1.1 upgrade request shaping
- auth-approved header mutations directly to the Pingora request on H1/H2

## 5. Dispatch and Retry

Admission permits are acquired once per request and held until the request
completes. On Pingora, retries reuse the same adaptive, route-queue, global,
and per-upstream permits; a retry selects a backend again in `upstream_peer`
but does not acquire new permits. HTTP/3 retries also reuse the permits taken
before dispatch.

Per-attempt orchestration applies circuit state, the retry budget, alternate
selection, and request deadlines. H1/H2 attempts use Pingora's `ProxyHttp`
upstream peer and exchange path; HTTP/3 attempts use the HTTP/3-side transport
path.

The retry budget keeps a global counter pair and a counter pair for each
route. A retry is allowed only when both the global ratio
(`resilience.retry_budget.ratio_percent`) and the route's ratio
(`per_route_ratio_percent`, or the global ratio when the route has none)
allow it; each limit is the ratio of primary requests plus one retry.

**Unreleased:** the counters are kept for a fixed 10-second window shared by
all routes. The global and route counters reset together at the window
boundary, so traffic older than the window no longer adds retry credit. In
`0.7.10` the counters accumulate lifetime traffic.

Pingora callbacks or the HTTP/3 transport path produce a response or error.
Shared classification maps that result to retryability, health feedback, and
stable observability reasons.

## 6. Response and Streaming

Response processing runs in a fixed order on both paths:

1. normalization: `impulse-bridge::response` filters hop-by-hop headers and
   trailers and decides bodyless/no-content emission policy
2. response cache fill decision, when the route has a cache policy
3. response compression decision, when the route has a compression policy
4. route decision header

Shared connection guardrails enforce body size, prebuffer, idle, and
total-streaming limits.

### Route Decision Header

The route decision header behaves the same on HTTP/1.1, HTTP/2, and HTTP/3.
Impulse always removes a header with the configured
`observability.routing.header_name` from the upstream response, so an upstream
cannot supply its own value. When `observability.routing.enabled` and
`expose_header` are both true, Impulse then sets the header to
`upstream=<name>;path_len=<n>;host_specific=<bool>;reason=<reason>;lb=<strategy>`;
`reason` is `-` when `include_reason` is false.

Framing and hop-by-hop names (`content-length`, `connection`, `keep-alive`,
`proxy-connection`, `proxy-authenticate`, `proxy-authorization`, `te`,
`trailer`, `transfer-encoding`, `upgrade`, `host`, `http2-settings`) are
rejected at configuration load when `expose_header` is true and are never
removed or written at runtime. See
[Routing Transparency](/docs/configuration/observability-and-control#routing-transparency).

### Writeback

The paths diverge for protocol-specific request execution and writeback:

- HTTP/3 emits headers, chunks, trailers, and terminal state on the H3
  stream
- Pingora returns an HTTP/1.1 or HTTP/2 response and handles an accepted
  HTTP/1.1 upgrade tunnel where applicable

## 7. Outcome Recording

Every terminal path—success, upstream failure, timeout, local rejection,
overload, client disconnect, or response abort—must finalize through shared
outcome semantics. The outcome layer owns route/backend metrics, pool request
accounting, passive health feedback, retry telemetry, and canonical reason
mapping.

Passive health feedback counts backend-side, connect, and timeout failures.
Client-originated Pingora disconnects and local file-descriptor exhaustion do
not mark a backend unhealthy. A client disconnect still counts as a backend
failure when the backend request or body timeout had already elapsed.

Adapters provide protocol-specific facts but must not independently redefine
what the terminal result means.

## Invariants

- Equivalent Pingora and HTTP/3 requests receive the same route and policy
  decision unless the downstream protocol itself requires different behavior.
- A route resolves to an upstream before that upstream's policy is evaluated.
- Request plugins and admission permits are applied once per request, not once
  per retry attempt.
- Pingora owns H1/H2 backend selection and exchange; edge policy coordinates
  retries and terminal outcomes.
- The per-backend `protocol` field controls upstream HTTP version selection;
  the address scheme independently controls TLS.
- Every terminal path records an outcome once and releases its accounting and
  admission state.

## Related Pages

- [Architecture Overview](/docs/architecture/overview)
- [Transport and Backend Lifecycle](/docs/architecture/transport-and-backend-lifecycle)
- [Runtime Generation and Configuration Lifecycle](/docs/architecture/runtime-generation)
- [Routing and Upstreams](/docs/configuration/routing-and-upstreams)
- [Resilience, Rate Limits, and Quota](/docs/configuration/resilience)
