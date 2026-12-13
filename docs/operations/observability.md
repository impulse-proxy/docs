# Observability Operations

This page explains what to watch and how to correlate a traffic symptom with
current runtime state. It describes Impulse 0.7.10. Items marked
**Unreleased** are on the source `master` branch after the `v0.7.10` tag and
are not in the `0.7.10` release; see
[Version scope](/docs/reference/status-and-limitations#version-scope).

For the exact emitted metric families, types, labels, units, and meanings, use
the [Metrics Reference](/docs/reference/metrics-reference). Configuration belongs
in [Observability and Control Configuration](/docs/configuration/observability-and-control),
and endpoint behavior belongs in the
[Control API Reference](/docs/reference/control-api-reference).

## Operator Surfaces

Use each surface for the job it answers best:

| Surface | Use it for |
| --- | --- |
| Metrics | Rates, ratios, latency distributions, capacity trends, alerts, and service-level objective (SLO) reporting |
| Structured logs | Event-level diagnosis and request or backend lifecycle detail |
| OTLP traces | Timing and causal sequencing within one request or administrative action |
| Control API | Current runtime generation, backend state, quota state, watchdog state, and retained runtime history |
| Audit output | Actor, action, target, authorization result, generation movement, and administrative change history |

These surfaces use the same operational identities and stable reason
vocabulary. Do not translate a canonical reason into a new dashboard-specific
term. If a value is unavailable, omit it rather than fabricating a placeholder.

## Golden Signals

Start with four questions, then narrow the investigation by subsystem.

| Signal | What to watch | How to interpret it | Metric catalog |
| --- | --- | --- | --- |
| Traffic | Request rate by upstream, status class, and outcome | A fleet-wide change suggests ingress or shared policy; concentration identifies an upstream or backend | [Request results](/docs/reference/metrics-reference#upstream-and-backend-request-results) |
| Errors | Server failures, timeouts, overload shedding, rate limiting, auth denial, and quota decisions | Keep transport failure, self-protection, and contract enforcement separate | [Request totals and authentication](/docs/reference/metrics-reference#request-totals-and-authentication), [overload](/docs/reference/metrics-reference#overload-and-admission), and [quota](/docs/reference/metrics-reference#quota) |
| Latency | Service percentiles, per-upstream latency, and route samples | Read tail growth with timeout, retry, and backend pressure; low error rate does not make rising tails healthy | [Latency histogram and outcomes](/docs/reference/metrics-reference#upstream-and-backend-request-results) and [route metrics](/docs/reference/metrics-reference#route-metrics) |
| Saturation | Active QUIC connections, ingress queues, buffering, inflight admission, and connection caps | Queue growth without drops is an early warning; drops and cap rejects show active saturation. `impulse_active_connections` counts HTTP/3 (QUIC) connections only; Pingora TCP connections are not in it, but Pingora refusals at `max_active_connections` are counted in `impulse_connection_cap_rejects` | [Connections and ingress](/docs/reference/metrics-reference#connections-and-ingress) and [buffer pressure](/docs/reference/metrics-reference#buffer-and-body-pressure) |

Always add supporting views for:

- backend health, DNS last-success and resolved-address gauges, and runtime
  backend inventory; use logs for DNS refresh and client-rotation failures
- retries, including denied attempts
- downstream and upstream TLS, certificate expiry, and reload outcomes
- runtime activation, rollback, watchdog, audit, and Control API pressure

The [Metrics Reference](/docs/reference/metrics-reference) is authoritative for
series names and label values. Build deployment-specific dashboards and alerts
from those emitted metrics.

Asynchronous plugin duration series are emitted only when
`observability.metrics.detailed_plugin_timing` is enabled; it defaults to
`false`. Plugin execution counts and active compiled-plugin counts remain
available without detailed timing.

There are known stale observability artifacts in the source checkout: the
runtime snapshot still advertises a `retries_hedges` dashboard, and the shipped
retry/hedge Grafana dashboard plus Prometheus recording and alert rules still
reference removed hedge series. The control-plane Grafana dashboard also
references a removed watchdog restart-hook series. These artifacts are not
current metric support; use this reference and the live `/metrics` registry
when building queries.

## Ingress, Worker, and Policy Coverage

Read these series with the ingress path in mind. Unless a bullet says
otherwise, they cover both Pingora (HTTP/1.1 and HTTP/2) and HTTP/3:

- `impulse_requests_total` counts HTTP/1.1 and HTTP/2 requests on Pingora as
  well as HTTP/3 requests (since 0.7.7).
- `impulse_worker_*` families carry `worker`, `listener`, and `protocol`
  labels. `protocol` is `http3` for HTTP/3 workers and `http1+http2` for
  Pingora workers; each Pingora worker has its own series. `listener` has the
  form `listener-<index>@<address>:<port>`. Pingora workers are named
  `worker-<n>`; HTTP/3 packet threads are named `worker-<n>-shard-<m>`, with
  an additional `worker-<n>-dispatcher` when `packet_shards_per_worker` is
  above 1. The series whose `worker`, `listener`, and `protocol` are all
  `control` is a reserved slot, not a data-plane worker. Queries that match
  or aggregate only by `worker` must account for the `listener` and
  `protocol` labels.
- Overload shedding on HTTP/1.1 and HTTP/2 (since 0.7.9) answers `503` with a
  `Retry-After` header and is counted in the same shed and overload counters
  as HTTP/3, such as `impulse_overload_shed` and
  `impulse_overload_shed_by_reason_total`. Dashboards built before 0.7.9 show
  a step change when Pingora traffic starts to shed.
- `impulse_early_data_accepted` and `impulse_early_data_rejected` count HTTP/3
  requests that arrive in QUIC early data. A request is accepted only when
  `resilience.protocol.allow_0rtt` is true and its method is in
  `early_data_safe_methods`; otherwise it receives `425 Too Early`. The
  rejected counter also counts early-data requests that failed header
  validation. The early-data policy applies only to HTTP/3.
- **Unreleased:** `impulse_scoped_rate_limit_outcomes_total{outcome}` records
  each scoped rate-limit evaluation with one of seven fixed outcomes:
  `allowed`, `bucket_exhausted`, `identity_capacity_exhausted`,
  `overflow_skipped`, `internal_failure`, `missing_identity`, and
  `invalid_identity`. Client identities and request values are never labels.
  Use it with `impulse_request_rate_limited`, which counts scoped rate-limit
  and quota denials together, to tell an exhausted bucket from a full identity
  table or a missing or invalid identity.

:::note[Unreleased]

Application file logging writes on a dedicated thread behind a queue of 1,024
messages, so logging does not wait on disk writes. A message is dropped when
the queue is full, when the writer has disconnected, or when the formatted
message exceeds 64 KiB. A failed write counts as both a write failure and a
dropped message. Alert on `impulse_application_log_dropped_messages_total`
and `impulse_application_log_write_failures_total`. Security audit records
sent to the application log bypass the queue through a separate synchronous
file handle, so queue pressure does not drop them.

Normal shutdown and fatal exits close the file logger and wait up to two
seconds for queued writes and the final flush. If the drain does not finish,
Impulse prints this line to stderr:
`Application log writer did not finish draining within the shutdown deadline`.
Queued records are not guaranteed to survive a forced termination.

:::

Control API audit events written to a file sink are not dropped when the
sink's buffer is full: since 0.7.8 the request that emits the event waits for
space, so a stalled audit file can slow Control API requests. Events are
dropped only when the sink or its writer is unavailable, and those drops are
counted in `impulse_control_api_audit_event_drops`; open and write failures
are counted in `impulse_control_api_audit_write_failures`. See
[Observability and Control Configuration](/docs/configuration/observability-and-control).

## Label Cardinality

Stable dashboard and alert dimensions include:

- `upstream`, `backend`, `listener`, and `route`
- `status_class`, `outcome`, `reason`, and `failure_class`
- `policy`, `decision`, `backend_mode`, and `component`
- active or recently retained `generation` values

Do not add traffic-derived values as default metric labels or dashboard
variables. Raw paths, query strings, user or tenant IDs, tokens, client IPs,
certificate fingerprints, request IDs, trace IDs, and arbitrary headers grow
with traffic. Keep them off metrics; use logs, traces, audit events, or
focused Control API views for request-level detail.

In 0.7.10, request access logs, QUIC request diagnostics, and request trace
fields record the full request target, including the query string. Treat
those logs and traces as sensitive when clients send credentials or signed
URL values in query parameters.

**Unreleased:** request access logs, QUIC request diagnostics, and request
tracing fields omit the query string and record only the path, so query
credentials and signed URL values are not emitted there. The complete request
target is still used for routing and forwarding. Do not plan an investigation
that depends on reading query parameters from these logs or traces.

Prefer the labeled upstream and backend request families over coarse
process-wide compatibility counters when localization matters. Preserve source
labels while filtering; do not create a new label vocabulary in recording
rules.

## Correlate Metrics with Runtime State

Metrics describe trend. The Control API describes the state that produced the
trend, and audit output describes who changed it.

Use this sequence:

1. Record the alert window and its bounded labels: listener, route, upstream,
   backend, policy, reason, decision, and backend mode.
2. Inspect the matching metrics and decide whether the symptom is traffic,
   admission, backend, TLS, or control-plane scoped.
3. Read `GET /admin/runtime` for the active generation, backend inventory,
   quota backend state, watchdog state, listener TLS inventory, and recent
   administrative activity.
4. Read `GET /admin/runtime/history` or
   `GET /admin/runtime/history/{generation}` when timing aligns with an
   activation or rollback.
5. Use audit output for actor, action, target, authorization, result, and
   generation attribution.
6. Use logs or traces for request-level detail, carrying forward the same
   canonical identities and reason value.

For Impulse 0.7.10, the runtime snapshot reports observability contract version
`v1` and audit schema version `v1`. Treat a version change as a compatibility
event for metrics consumers, runbooks, and audit consumers.

Useful cross-surface fields are `request_id`, `trace_id`, `span_id`,
`event_id`, `generation`, `listener`, `route`, `upstream`, `backend`, `policy`,
`component`, `reason`, and `failure_class`. Only bounded fields belong on
metrics; request- and event-specific IDs are diagnostic fields.

## Incident Interpretation

### Rising 5xx or Latency

1. Check whether the change is fleet-wide or concentrated by upstream or
   backend.
2. Separate upstream responses from timeout, transport, overload, and policy
   outcomes.
3. If timeouts dominate, inspect backend health, DNS lifecycle, retries, and
   retries together.
4. If self-protection dominates, inspect the exact overload reason and current
   admission state before adding capacity or changing policy.
5. Check runtime history for a generation change at the start of the event.

### 429, Denial, or 503 Growth

Do not combine scoped rate limiting, quota denial, authentication denial,
circuit-open rejection, and overload shedding into one error bucket. They have
different owners and remediation:

- rate-limit and quota decisions enforce configured contracts
- authentication denial is an identity or authorization result
- auth or quota dependency failure is a dependency-health problem
- overload shedding and brownout protect capacity
- circuit-open rejection protects against an unhealthy backend path

Confirm the policy, decision, reason, and backend mode in metrics and current
runtime state before changing limits. `impulse_request_rate_limited` counts
scoped rate-limit and quota denials together; separate them with
`impulse_quota_policy_outcomes_total` and, on builds with the **Unreleased**
metric, `impulse_scoped_rate_limit_outcomes_total`.

### Backend or DNS Instability

Compare active health checks with passive request failures. Healthy probes with
rising request timeouts can indicate workload-specific latency or saturation.
For DNS state, inspect the backend inventory and per-backend last-success and
resolved-address gauges, then compare them with DNS answers from the same host
or network namespace. DNS refresh outcome and client-rotation metrics are not
currently emitted; use service logs to investigate refresh failures.

### Retry Growth

Retry activity is not success by itself. Read it with latency, timeouts,
backend errors, and saturation. Sustained retry growth means additional
upstream attempts may be increasing backend pressure even if some requests
still complete successfully.

### TLS or Certificate Incident

Separate downstream client-to-Impulse handshakes from upstream
Impulse-to-backend TLS. Check listener, phase, reason, certificate lifetime,
and recent reload outcomes. After rotation, confirm both the metric trend and
the runtime listener or upstream identity before expanding the rollout.

### Runtime or Control API Incident

Correlate activation, rollback, rejection, watchdog, panic, connection-limit,
and audit-delivery signals with the active generation. Runtime history explains
generation movement; audit output establishes the action sequence and actor.
An unavailable Control API does not by itself prove data-plane failure, but it
does remove a critical incident-response surface.

## Related Pages

- [Metrics Reference](/docs/reference/metrics-reference)
- [Observability and Control Configuration](/docs/configuration/observability-and-control)
- [Control API Reference](/docs/reference/control-api-reference)
- [Control Plane Operations](/docs/operations/control-plane)
- [Distributed Quota](/docs/operations/distributed-quota)
- [Runbook](/docs/operations/runbook)
