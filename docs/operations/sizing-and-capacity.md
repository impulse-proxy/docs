# Capacity Planning and Host Tuning

This guide explains how to size an Impulse node, tune its host, and prove that
the result has enough headroom. There is no universal core count, memory size,
socket-buffer value, or request-rate claim: capacity depends on the traffic,
policy, backend, kernel, network path, and failure modes being tested.

Use the [Configuration Defaults](/docs/configuration/defaults#performance-defaults)
for exact field defaults and constraints. Use the
[Metrics Reference](/docs/reference/metrics-reference) for metric types, units,
and labels.

## Start with a Workload Model

Record these inputs before changing limits:

- steady and burst request rates, connection-establishment rates, and packet
  rates
- concurrent Pingora and HTTP/3 connections
- concurrent streams and requests per connection
- request/response size distributions, including unknown-length and streaming
  bodies
- backend connect and response latency distributions, timeout rates, and pool
  size
- HTTP/3, HTTP/2, and HTTP/1.1 traffic proportions
- TLS handshake and mutual TLS (mTLS) volume
- auth, quota, retry, tracing, and log policy enabled for the test
- route/upstream/backend distribution and expected hot keys
- drain duration and long-lived tunnel behavior

Test the peak mix and plausible failure mixes—not only an average request on a
healthy backend. A limit protects a resource; it is not a throughput target.

## Resource and Evidence Map

| Decision | Primary configuration | Impulse evidence | Host or infrastructure evidence |
| --- | --- | --- | --- |
| File-descriptor limit | systemd `LimitNOFILE` or host service limit | No FD metric; the startup topology, keep-alive capacity, and connection-limit log lines show what the descriptor limit reduced | Process open-FD count and FD limit; socket counts by state |
| UDP socket buffers | `performance.udp_recv_buffer_bytes`, `performance.udp_send_buffer_bytes` | `impulse_ingress_packets_total`, `impulse_ingress_queue_bytes`, `impulse_ingress_queue_drops`, `impulse_ingress_queue_drop_bytes` | Effective socket sizes, kernel UDP receive/send errors, interface drops |
| Worker and shard count | `performance.worker_threads`, `performance.packet_shards_per_worker`, `performance.reuseport`, `performance.pin_http3_workers` | `impulse_worker_requests_total`, `impulse_worker_ingress_packets_total`, `impulse_worker_requests_failure`, `impulse_worker_ingress_queue_drops` | CPU utilization by thread/core, scheduler pressure, IRQ distribution |
| Connection capacity | `performance.max_active_connections`, `performance.new_connections_per_sec`, `performance.new_connections_burst` | `impulse_connection_cap_rejects`, `impulse_ingress_rate_limited_total`, `impulse_active_connections` (HTTP/3 only) | TCP connection count, QUIC client concurrency, FD count, CPU, memory |
| Stream and request concurrency | QUIC stream limits, global/upstream/backend inflight limits, route caps | `impulse_overload_shed_by_reason_total`, `impulse_inflight_wait_admit_total`, `impulse_upstream_request_latency_ms`, `impulse_backend_timeouts` | Backend saturation, CPU, memory, and test-client completion rates |
| Packet queues | `packet_shard_queue_capacity`, `packet_shard_queue_max_bytes` | `impulse_ingress_queue_bytes`, `impulse_ingress_queue_drops`, `impulse_worker_ingress_queue_drops` | Kernel/network drops and host memory |
| Body buffers | Request-buffer and response-prebuffer caps; body-size limits | `impulse_request_buffered_bytes`, `impulse_request_buffered_high_watermark_bytes`, `impulse_request_buffer_limit_rejects`, `impulse_response_prebuffer_limit_rejects` | RSS/cgroup memory, reclaim, swap, and OOM events |

Impulse does not emit process CPU, RSS, open-FD, kernel socket-buffer, or
interface-drop metrics. Collect them from the host, container runtime, or
orchestrator. Do not infer their values from request counters.

## File Descriptors

Descriptors are consumed by listener sockets, accepted Pingora connections,
backend TCP/TLS connections, files, audit/log outputs, and other runtime
resources. QUIC multiplexes connections over UDP sockets, so downstream QUIC
connection count is not a one-descriptor-per-connection calculation.
Pingora and backend connections do consume socket descriptors.

Set the service FD limit from measurement:

1. Run the representative steady workload and record open descriptors.
2. Exercise connection churn, slow backends, long-lived traffic, DNS/client
   rotation, logging, audit, and drain.
3. Record the peak and its relationship to the service hard limit.
4. Add an explicit safety margin derived from the rollout and failure model.
5. Alert before exhaustion and retest after topology or protocol-mix changes.

Validate both the configured systemd limit and the effective process limit.
An extremely high limit does not create memory or backend capacity and must not
be used to mask leaked or unexpectedly retained sockets.

## Socket Buffers and the Network Path

`performance.udp_recv_buffer_bytes` and
`performance.udp_send_buffer_bytes` request buffer sizes for each HTTP/3
UDP worker socket. The kernel may cap or adjust the effective sizes. Impulse
logs the requested and effective values at debug level when it can read them
back; also inspect the running socket and host limits.

Tune socket buffers only with the rest of the path:

- kernel receive/send ceilings and UDP error counters
- NIC and virtual-interface drop counters
- device backlog and IRQ placement
- MTU and fragmentation behavior on the real client path
- conntrack or firewall pressure where present
- UDP load-balancer behavior and idle policy

Increasing socket buffers may absorb short bursts but also reserves more kernel
memory per socket. It does not fix a worker that cannot drain packets quickly
enough. Correlate `impulse_ingress_packets_total`,
`impulse_ingress_queue_bytes`, `impulse_ingress_queue_drops`, and
`impulse_ingress_queue_drop_bytes` with kernel UDP errors and interface drops
before deciding which layer needs capacity.

## CPU, Workers, and Packet Shards

`performance.worker_threads` controls data-plane worker topology.
`performance.control_plane_threads` serves asynchronous control work.
`performance.packet_shards_per_worker` adds packet-processing shards behind
each UDP worker socket. More of any of these consumes threads and scheduling
capacity; none guarantees higher throughput.

### Worker budget

`worker_threads` is one global data-plane budget shared across every configured
listener. `listen.protocol` accepts only `http3`, so every listener has two
groups: a Pingora HTTP/1.1 and HTTP/2 group and an HTTP/3 group. Each execution
thread costs one slot of the budget:

- a Pingora worker costs 1 slot;
- an HTTP/3 worker costs 1 slot with the default `packet_shards_per_worker: 1`,
  and `packet_shards_per_worker + 1` slots (one dispatcher plus one thread per
  shard) with two or more shards.

The minimum budget is one Pingora worker plus one HTTP/3 worker per listener:
2 slots per listener with one shard, 4 slots per listener with two shards.

The budget comes from one of two sources:

- **Explicit:** `performance.worker_threads` (1 to 1024). A value below the
  topology minimum fails at startup with an error that names
  `performance.worker_threads` and the required minimum.
- **Automatic (unset):** the detected CPU count, which is the lower of the CPU
  affinity mask and the Linux cgroup CPU quota.

Either value is then capped at half the soft file-descriptor limit
(`RLIMIT_NOFILE`). If the CPU count or that cap leaves fewer slots than the
minimum, startup fails with an error that says which limit allows how many
workers. On a host with one available CPU, the automatic budget is below the
minimum of 2, so set `worker_threads` explicitly.

Allocation divides the budget by the minimum and gives each group that many
workers. The remainder goes, in listener order, one extra worker to each group
whose cost still fits; anything left after that goes to the Pingora groups.
For one listener:

| `packet_shards_per_worker` | Budget | Pingora workers | HTTP/3 workers |
| --- | --- | --- | --- |
| 1 (default) | 2 | 1 | 1 |
| 1 (default) | 4 | 2 | 2 |
| 2 | 4 | 1 | 1 (3 threads) |
| 2 | 5 | 2 | 1 (3 threads) |
| 2 | 6 | 3 | 1 (3 threads) |

Pingora worker count is therefore not `worker_threads`. Confirm the result in
the [startup log lines](#confirm-the-effective-topology-at-startup).

`performance.reuseport` must be `true` whenever `worker_threads` is greater
than 1. Because every listener needs at least two slots, every configuration
that starts has `reuseport: true`.

`performance.pin_http3_workers` defaults to `false`. When enabled, it pins both
HTTP/3 and Pingora data-plane workers to their assigned CPUs; the older
`pin_workers` name remains an accepted configuration alias.

### Upstream keep-alive pool

The Pingora upstream keep-alive pool has one global capacity:
`performance.h2_pool_max_idle_per_backend` (default 256) multiplied by the
number of configured backends across all upstreams. Impulse lowers that
capacity to fit the soft descriptor limit after reserving:

- one descriptor per listener socket (one per Pingora worker and one per
  HTTP/3 worker);
- active connections: the lower of `max_active_connections` and
  `soft limit / connection groups / 2`, for each connection group (each
  listener counts as two groups, Pingora and HTTP/3);
- `max_connections + 1` for each of the metrics and Control API endpoints that
  is enabled;
- 64 descriptors for the runtime.

Because the active-connection reserve is capped at half the soft limit, a
single-backend pool keeps its 256 slots at soft limits of 1024, 4096, and
65535. When descriptors reduce the capacity, startup logs a warning.

The capacity is then divided evenly across all Pingora workers. If it is
smaller than the total Pingora worker count, only the listener with the fewest
Pingora workers that still fit gets one idle slot per worker, and every other
Pingora worker gets none. Each Pingora listener group fixes its per-worker pool
size when the group starts.

Account for both downstream and upstream TCP/TLS sockets when sizing
`LimitNOFILE`.

### Choosing and changing the topology

Choose a baseline that leaves CPU for the kernel, control plane, TLS, metrics,
logging/tracing, and co-located agents. Do not assume one worker per logical CPU
is optimal. Then vary one topology setting at a time.

Use:

- `impulse_worker_requests_total` and
  `impulse_worker_ingress_packets_total` to identify distribution imbalance
- worker failure and ingress-queue-drop counters to locate a pressured worker
- route p95/p99 and `impulse_upstream_request_latency_ms` to detect latency
  regressions
- host CPU by thread/core, run-queue pressure, context switches, and throttling
  to distinguish compute saturation from backend delay

Enable CPU pinning only when the target host and IRQ topology show a repeatable
benefit.

Of the topology settings, only `performance.control_plane_threads` is
restart-required; activation rejects a change to it. Changes to
`worker_threads`, `packet_shards_per_worker`, `packet_shard_queue_capacity`,
`packet_shard_queue_max_bytes`, `pin_http3_workers`, `reuseport`, and the UDP
buffer sizes are accepted by activation. After the new generation commits,
Impulse starts a replacement listener group on the same address and drains the
old one; until the replacement is running, the old topology keeps serving. See
[Listener group replacement](/docs/operations/reload-and-drain#listener-group-replacement).
The CPU count and descriptor limit are detected once per process, so raising
`LimitNOFILE` or the CPU quota takes effect only after a restart.

## Connection, Stream, and Admission Limits

These controls protect different scopes and should be sized together:

| Boundary | Fields | Interpretation |
| --- | --- | --- |
| New connection rate | `performance.new_connections_per_sec`, `performance.new_connections_burst` | Token buckets per data-plane worker, charged for every Pingora TCP accept and every HTTP/3 Initial packet that does not match an existing connection |
| Active connections | `performance.max_active_connections` | Cap on Pingora TCP connections per listener group and on HTTP/3 connections; the runtime may lower it to fit the file-descriptor budget |
| QUIC flow control | `performance.quic_initial_max_data`, `performance.quic_initial_max_stream_data` | Advertised connection and stream byte windows |
| QUIC stream count | `performance.quic_initial_max_streams_bidi`, `performance.quic_initial_max_streams_uni` | Advertised stream concurrency; bidirectional value also bounds the request-stream map |
| Request concurrency | `performance.global_inflight_limit`, `performance.per_upstream_inflight_limit`, `performance.per_backend_inflight_limit` | Admission and transport protection at successively narrower scopes |
| Route/upstream caps | `resilience.route_queue.global_cap`, `default_cap`, and `caps` | Additional concurrent admission boundaries |

### Active connection limit

`performance.max_active_connections` (default 20000) applies to both ingress
paths:

- **Pingora:** one counter per listener group, shared by the group's workers
  and checked on every accepted TCP connection. A rejected connection
  increments `impulse_connection_cap_rejects` only.
- **HTTP/3:** checked for each new connection after the connection-rate check.
  Each HTTP/3 worker, or each packet shard when `packet_shards_per_worker` is
  above 1, counts its own connections, so the HTTP/3 total for a listener can
  exceed the value. A rejected connection increments
  `impulse_connection_cap_rejects` and
  `impulse_overload_shed_by_reason_total{reason="connection_cap"}`.

Impulse lowers the configured value to fit the soft descriptor limit, budgeting
one downstream and one upstream descriptor per connection:

```text
(soft limit - listener sockets - metrics and Control API reserves - 64 - effective keep-alive pool) / 2 / connection groups
```

The reserves are the same as for the
[keep-alive pool](#upstream-keep-alive-pool), and each listener counts as two
connection groups. The effective limit is the lower of this value and the
configured one, so an explicitly lower value is never raised. For example,
with one listener, four listener sockets, a 256-slot pool, and the metrics and
Control API endpoints disabled, the default 20000 becomes 175 at a soft limit
of 1024. When the limit is reduced, Impulse logs a warning with the configured
limit, the reduced limit, and the soft limit. Raise `LimitNOFILE` to allow more
concurrent connections.

`impulse_active_connections` counts HTTP/3 connections only; Pingora TCP
connections are never included. Each HTTP/3 worker or shard writes its own
connection count to the gauge, so with more than one it shows the most recent
update rather than a total. Use host socket counts for Pingora connections and
for an exact HTTP/3 total.

### Connection rate limit

The connection-rate plan (`performance.connection_rate_limit_enabled`, default
`true`, in builds with the `connection-rate-limit` feature) runs for every
Pingora TCP accept and for every HTTP/3 Initial packet that does not match an
existing connection. Its buckets are kept per data-plane worker slot: each
Pingora worker and each HTTP/3 worker or shard has its own. With `N` slots, the
aggregate rate and burst can reach `N` times the configured values. Set
`performance.connection_rate_limit_exact_global: true` to replace the
per-worker global bucket with one shared bucket; the per-source-address bucket,
with the same rate and burst, stays per worker. A rejected connection
increments `impulse_ingress_rate_limited_total`. Scoped request-rate rules are
separate and keep their shared per-rule budgets.

### Request admission

Request overload admission applies to HTTP/3 and, since 0.7.9, to Pingora
HTTP/1.1 and HTTP/2. A Pingora request takes the adaptive-admission slot, the
route queue slot (global and per-route caps), the global in-flight permit, and
the per-upstream in-flight permit once, after routing, authentication, and the
body-size check. It holds them until the request completes, including across
retries to another backend. A request that cannot get a permit receives `503`
with a `Retry-After` header (`resilience.route_queue.shed_retry_after_seconds`,
default 1) and the reason in the body. With the defaults
(`global_inflight_limit` 4096, `per_upstream_inflight_limit` 1024), more
concurrent HTTP/1.1 and HTTP/2 requests than a limit allows are shed; raise the
limits before relying on higher concurrency.

`performance.per_backend_inflight_limit` is not a Pingora admission permit. It
is multiplied by `performance.worker_threads`; on Pingora the product sets the
HTTP/2 stream limit of each backend peer, and on HTTP/3 it sizes a per-backend
semaphore for upstream exchanges.

Use `impulse_connection_cap_rejects`,
`impulse_ingress_rate_limited_total`, and
`impulse_overload_shed_by_reason_total` to learn which boundary is active.
`reason` distinguishes connection cap, global/upstream/backend inflight, route,
adaptive-admission, brownout, circuit, and buffer pressure; the `connection_cap`
value comes only from HTTP/3, because Pingora connection-cap rejections
increment only `impulse_connection_cap_rejects`. Pingora request sheds are
included in the overload counters. A rising 503 rate alone is not evidence that
a particular limit should be raised.

Before increasing concurrency, verify that CPU and memory retain headroom,
backend latency does not collapse, timeouts and passive health failures stay
acceptable, and the node recovers promptly after overload. Before lowering a
limit, verify that deliberate shedding still meets the service objective.

## Confirm the Effective Topology at Startup

Since 0.7.7, Impulse logs the values it actually uses. Check these lines first
when confirming the worker split, the keep-alive pool, and the effective
`max_active_connections`.

Once at startup, after every listener group has started (`info`):

```text
Impulse listener topology listeners=<n> configured_worker_threads=<n> worker_threads_explicit=<bool> automatic_worker_budget=<n> file_descriptor_worker_capacity=<Some(n)|None> effective_worker_budget=<n> packet_shards_per_worker=<n> reuseport=<bool> pin_http3_workers=<bool>
Listener <address>:<port> effective http3_workers=<n> pingora_workers=<n> packet_shards_per_worker=<n>
```

The second line repeats for each listener group. `file_descriptor_worker_capacity`
is half the soft descriptor limit, or `None` when the limit is unlimited or
unreadable.

When a Pingora listener group starts, at startup or as a
[replacement](/docs/operations/reload-and-drain#listener-group-replacement):

```text
Pingora keepalive capacity scope=global total_workers=<n> configured_capacity=<n> fd_limited_capacity=<n> total_capacity=<n>
Pingora keepalive capacity scope=listener listener=<address>:<port> listener_workers=<n> total_capacity=<n> per_worker_capacity=<n>
```

The `scope=global` line is logged once, for the first listener with Pingora
workers. When the descriptor limit reduces the pool, it is logged at `warn` as
`Pingora keepalive capacity limited by file descriptor budget scope=global ...`
with the same fields.

Each time Impulse builds a runtime generation (at startup and when staging a
candidate configuration):

```text
Runtime performance inflight_limits global_inflight_limit=<n> per_upstream_inflight_limit=<n> per_backend_inflight_limit=<n> max_active_connections=<effective>
```

When the descriptor limit lowers `max_active_connections`, the same build also
logs at `warn`:

```text
Active connection limit reduced by file descriptor budget scope=per_listener_group configured_limit=<n> fd_limited_limit=<n> soft_limit=<Some(n)|None>
```

## Queue and Memory Limits

Packet and body queues have both performance and memory consequences:

- `performance.packet_shard_queue_capacity` bounds queued datagram count per shard.
- `performance.packet_shard_queue_max_bytes` bounds queued datagram bytes per shard.
- `performance.request_buffer_global_cap_bytes` bounds request backpressure buffering
  across a worker.
- `performance.unknown_length_response_prebuffer_bytes` bounds an upstream
  response before downstream headers are committed.
- request and response body-size limits bound individual streams but are not a
  promise that every concurrent stream can reach its maximum simultaneously.
- inflight and route caps bound the number of requests that can hold state or
  wait on backends.

Watch:

- `impulse_ingress_queue_bytes` and ingress queue drop counters
- `impulse_request_buffered_bytes` and
  `impulse_request_buffered_high_watermark_bytes`
- `impulse_request_buffer_limit_rejects` and
  `impulse_response_prebuffer_limit_rejects`
- overload reasons `request_buffer_cap` and `response_prebuffer_cap`
- host RSS/cgroup working set, memory pressure/reclaim, swap, and OOM events

A queue that is continuously occupied is not healthy merely because it has not
dropped traffic yet. Evaluate queue residence through its effect on request
latency, and keep memory headroom for connections, transport pools, TLS, policy
state, observability, and the operating system.

## Capacity-Test Methodology

Use the same process for every host class and meaningful configuration change:

1. **Define acceptance criteria.** Set request success, p95/p99 latency,
   overload/drop, backend health, CPU, memory, FD, and recovery thresholds.
2. **Capture a baseline.** Record the binary, complete config, host/kernel,
   network path, backend behavior, test-client limits, and all metrics.
3. **Reproduce the traffic mix.** Include protocol proportions, connection
   churn, multiplexing, bodies, streaming, auth/quota, retries, and tracing.
4. **Increase load in steps.** Hold each step long enough to reach stable
   connection, pool, queue, and memory behavior.
5. **Exercise failure cases.** Add slow/unavailable backends, packet loss or
   constrained network paths, DNS changes, quota degradation, and drain.
6. **Find the first violated criterion.** Identify the responsible layer from
   Impulse and host evidence; do not label every failure “CPU capacity.”
7. **Change one variable.** Repeat the same workload and compare the full
   signal set, including recovery after the peak.
8. **Soak below the boundary.** Validate memory, descriptors, connection pools,
   certificate/DNS background work, and tail latency over the required period.
9. **Set production limits below the demonstrated boundary.** Reserve capacity
   for failover, traffic skew, telemetry, and deployment overlap.

The load generator and backends must have independent headroom; otherwise the
test measures them instead of Impulse. Run from the real network topology when
validating UDP, MTU, load balancers, conntrack, or cross-zone behavior.

## Decision Checklist

- [ ] Workload and failure models match expected production traffic.
- [ ] Effective FD limits and open-FD peaks were measured.
- [ ] Requested and effective UDP buffers plus kernel/NIC drops were checked.
- [ ] Worker/shard decisions are supported by per-worker and host CPU evidence.
- [ ] Connection, stream, inflight, and route caps were tested together.
- [ ] Queue high-water marks, rejects, latency, RSS, and OOM risk were reviewed.
- [ ] Backends and the load generator had headroom throughout the test.
- [ ] Overload recovery, drain, and failover behavior met acceptance criteria.
- [ ] Production limits retain an explicit safety margin below the tested
      boundary.

## Related Pages

- [Production Deployment](/docs/deployment/production)
- [Performance Defaults](/docs/configuration/defaults#performance-defaults)
- [Resilience Configuration](/docs/configuration/resilience)
- [Metrics Reference](/docs/reference/metrics-reference)
- [Observability Operations](/docs/operations/observability)
- [Operations Runbook](/docs/operations/runbook)
