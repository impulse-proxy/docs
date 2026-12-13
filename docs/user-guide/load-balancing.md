# Load Balancing

Use this guide to choose an upstream load-balancing strategy. For exact route
matching, accepted strategy aliases, request-key extraction, backend fields,
and validation constraints, use
[Routing and Upstreams](/docs/configuration/routing-and-upstreams).

This guide describes Impulse 0.7.10. Items marked **Unreleased** are on the
source `master` branch after the `v0.7.10` tag and are not in the `0.7.10`
release; see [Version scope](/docs/reference/status-and-limitations#version-scope).

## Choose a Strategy

| Workload | Recommended strategy | Why |
| -------- | -------------------- | --- |
| General stateless service | `round-robin` | Predictable distribution and the default behavior. |
| Stateless service where random sampling is preferred | `random` | No affinity and weighted probabilistic selection. |
| Session or cache affinity based on request data | `consistent-hash` | Stable placement from a header, cookie, query parameter, or another request key. |
| Requests have widely different durations | `least-connections` | Chooses the backend with the fewest active requests. |
| Backend latency varies over time | `latency-aware` | Uses measured latency and active-request pressure. |
| Streams on one QUIC connection should stay together | `sticky-cid` | Uses the connection ID as the default hash key. |

Start with `round-robin` unless the workload has a specific affinity or
runtime-signal requirement.

## Operational Guidance

- All strategies select only healthy backends.
- `round-robin`, `random`, `consistent-hash`, and `sticky-cid` honor weights.
- `least-connections` and `latency-aware` reject any backend weight other than
  the default `100`.
- Consistent hashing preserves affinity while healthy membership is stable;
  backend health or membership changes can move keys.
- Choose a request key that is stable, present on the relevant requests, and
  sufficiently distributed. A low-cardinality key can create hotspots.
- Header key names are case-insensitive (they are normalized to lowercase).
  **Unreleased:** cookie and query key names match exactly, so `query:Tenant`
  does not match a `tenant` parameter. A key that relied on case-insensitive
  matching may now be missing, and selection then falls back to the default
  key (authority, then request target, then method), which changes placement.
  Check the spelling of cookie and query keys before upgrading.
- `sticky-cid` provides connection affinity, not user or application-session
  affinity. Use `consistent-hash` with an application key for that purpose.
- Latency-aware selection needs representative traffic before its measurements
  stabilize and deliberately sends bounded exploration traffic.

The complete request-key source list and weight matrix are in
[Routing and Upstreams](/docs/configuration/routing-and-upstreams).
Each backend also selects its upstream HTTP version with `protocol` (`auto`,
`http1`, or `http2`); this is independent of the downstream protocol and the
backend address's TLS scheme.

## Configuration Shape

Each upstream owns its strategy. Omitting `load_balancing` selects
`round-robin`; the top-level `load_balancing` field is not a 0.7.10 fallback.

```yaml
load_balancing:
  type: consistent-hash
  key: "cookie:session_id"
```

Add this block under the selected `upstream.<name>`. Use the single canonical
backend-pool example in
[Routing and Upstreams](/docs/configuration/routing-and-upstreams#canonical-example)
instead of copying separate backend lists for each strategy.

## Related Pages

- [Routing and Upstreams](/docs/configuration/routing-and-upstreams)
- [Configuration Reference](/docs/configuration/reference#load-balancing-discovery-and-health-checks)
- [Metrics Reference](/docs/reference/metrics-reference)
- [Transport and Backend Lifecycle](/docs/architecture/transport-and-backend-lifecycle)
