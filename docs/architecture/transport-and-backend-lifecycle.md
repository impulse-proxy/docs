# Transport and Backend Lifecycle

This page joins two adjacent but separate concerns: how a selected backend is
used for one request, and how that backend's resolution, health, membership,
and clients evolve over time.

See [Architecture Overview](/docs/architecture/overview) for subsystem
ownership. This page defines transport and backend lifecycle behavior.

## Backend Protocol Behavior

`impulse-config` normalizes each backend address into an endpoint and transport
kind:

| Configured address and protocol | Upstream behavior |
| --- | --- |
| `http://host[:port]`, `protocol: auto` (default) | Cleartext HTTP/1.1; default port `80` |
| `https://host[:port]`, `protocol: auto` (default) | TLS with HTTP/2 or HTTP/1.1 negotiated through ALPN; default port `443` |
| `host:port` or schemeless hostname, `protocol: auto` | HTTPS by default, with HTTP/2 or HTTP/1.1 negotiated through ALPN |
| Any accepted address with `protocol: http1` or `protocol: http2` | Selects the named HTTP version; TLS remains determined by the address scheme |

Backend addresses cannot contain a path, query, or fragment. HTTPS certificate
verification is enabled by default and may use configured trust roots and an
upstream client identity. Impulse does not forward to backends over HTTP/3.

The per-backend `protocol` setting chooses the upstream HTTP version;
`address` independently determines whether the connection uses TLS. Selection
returns a backend, and transport consumes its normalized endpoint and protocol.

## Transport Boundary

`UpstreamTransportPool` is the canonical façade. Edge supplies a backend
identity and canonical request; the pool dispatches internally to its H1 or H2
client pool.

Transport owns:

- protocol-specific connection creation and reuse
- per-backend inflight and idle-client behavior configured for transport
- connect and execution timeouts
- DNS-aware connection establishment
- backend-client rotation after effective address changes
- mapping protocol/pool failures into transport-facing errors
- HTTP/1.1 upgrade execution for a compatible Pingora tunnel

Edge retains request deadlines, admission, circuit and retry decisions,
alternate backend selection, body streaming guardrails, downstream writeback,
and terminal outcome meaning.

## Execution Flow

```mermaid
flowchart LR
    route["Resolved upstream"] --> select["LB selects backend"]
    select --> build["Bridge builds H1 or H2 request"]
    build --> pool["UpstreamTransportPool"]
    pool --> h1["H1 pool"]
    pool --> h2["H2 pool with TLS"]
    h1 --> result["Canonical response or error"]
    h2 --> result
    result --> feedback["Outcome and lifecycle feedback"]
```

H1 and H2 are intentionally not identical internally. Their connection and
pool differences remain behind the façade so Pingora and HTTP/3 forwarding
do not branch on protocol mechanics.

## Backend Lifecycle Model

The lifecycle coordinator maintains one operator-visible model assembled from:

| State | Meaning |
| --- | --- |
| Identity | Stable backend key based on the configured backend address string |
| Resolution | Authority host/port, address kind, resolved socket addresses, last successful refresh, and refresh generation |
| Health | Unknown, healthy, or unhealthy with a canonical reason |
| Membership | Active, suppressed, or removed placement state |
| Placement | Upstream pools that contain the backend and their pool-local state |

Pool-local eligibility and accounting remain separate from typed lifecycle
events, transitions, inventory, and operator snapshots.

## DNS Refresh and Client Rotation

Hostname backends use the shared DNS resolver and lifecycle store:

1. A refresh resolves the configured authority.
2. Lifecycle classifies the result as changed, unchanged, empty, or failed.
3. Successful changed addresses update resolution state and request transport
   client rotation.
4. Empty or failed refreshes preserve the last usable address set rather than
   erasing it.
5. Rotation success or failure is recorded independently from DNS success.

The resolver/cache is process-scoped and survives generation activation;
candidate backend definitions, transport pools, and lifecycle views are rebuilt
for the active generation.

## Health and Request Feedback

Active checks and passive request outcomes enter lifecycle as typed
observations. Lifecycle decides the transition and keeps pool health and the
canonical snapshot aligned.

Request completion carries backend identity, elapsed time, optional status,
and a success/neutral/failure classification. Outcome recording applies pool
accounting once and forwards health-relevant feedback. Transport reports what
happened on the wire; it does not directly own durable health transitions.

Health, resolution, and membership are distinct. A backend may retain resolved
addresses while unhealthy, or remain known while suppressed/removed from a
pool. Operator views must not infer one state from another.

## Runtime Generation Interaction

A generation owns upstream definitions, endpoint maps, health-check
definitions, pools, and the transport/lifecycle topology built from them.
Activation publishes those pieces coherently. Process-scoped DNS cache and
other deliberately carried services survive the swap.

Old requests may finish with the old generation they already hold. New requests
use the new generation's route, pool, transport, and lifecycle view. See
[Runtime Generation and Configuration Lifecycle](/docs/architecture/runtime-generation)
for the swap contract.

## Invariants

- `protocol: auto` negotiates HTTP/2 or HTTP/1.1 for TLS backends and uses
  HTTP/1.1 for cleartext HTTP backends.
- The backend `protocol` setting and address scheme control the HTTP version
  and TLS independently.
- Routing selects an upstream; load balancing selects a backend; transport
  realizes that backend's normalized protocol.
- DNS failure does not discard the last usable address set.
- Client rotation and DNS refresh have separate outcomes.
- Request paths emit feedback; lifecycle owns durable backend-state changes.
- Control API views consume canonical lifecycle snapshots rather than joining
  listener-local stores ad hoc.

## Related Pages

- [Architecture Overview](/docs/architecture/overview)
- [Request Lifecycle](/docs/architecture/request-lifecycle)
- [Routing and Upstreams](/docs/configuration/routing-and-upstreams)
- [TLS Configuration](/docs/configuration/tls)
- [Control API Reference](/docs/reference/control-api-reference)
