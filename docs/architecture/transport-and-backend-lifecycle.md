# Transport and Backend Lifecycle

This page joins two adjacent but separate concerns: how a selected backend is
used for one request, and how that backend's resolution, health, and membership
evolve over time.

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
`address` independently determines whether the connection uses TLS. Pingora
uses its selected backend peer for H1/H2; the HTTP/3 path consumes the
generation's normalized endpoint and protocol.

## Transport Boundary

For HTTP/1.1 and HTTP/2, edge implements Pingora's `ProxyHttp` contract and
hands Pingora the selected backend peer. Pingora owns connection creation,
keep-alive pooling, HTTP/2 multiplexing, and the upstream exchange. For HTTP/3,
the separate transport path retains its own connection and exchange handling.
Shared edge policy owns admission, circuit and retry decisions, deadlines,
body guardrails, and terminal outcome meaning.

### Pingora Keep-Alive Pool

The Pingora upstream keep-alive pool has one process-wide idle capacity, not
a separate pool size per worker. Startup computes it as
`performance.h2_pool_max_idle_per_backend` multiplied by the number of
configured backends, lowers it when needed to fit the process file-descriptor
budget, and divides the result evenly across all Pingora workers of all
listeners. When the capacity is smaller than the number of Pingora workers, at
most one listener's workers receive one idle slot each, and every other worker
keeps no idle upstream connections.

Startup logs the result as `Pingora keepalive capacity scope=global` and, for
each listener, `scope=listener` with the per-worker capacity. The global line
is a warning when the descriptor budget reduced the capacity. Sizing guidance
is in [Capacity Planning](/docs/operations/sizing-and-capacity).

## Execution Flow

```mermaid
flowchart LR
    route["Resolved upstream"] --> select["Pingora selector or HTTP/3 selector"]
    select --> build["Protocol request preparation"]
    build --> pingora["Pingora ProxyHttp H1/H2 exchange"]
    build --> h3["HTTP/3-side transport"]
    pingora --> result["Response or error"]
    h3 --> result
    result --> feedback["Outcome and lifecycle feedback"]
```

H1 and H2 connection handling is owned by Pingora. The HTTP/3 path remains
separate and does not use Pingora's H1/H2 upstream pool.

## Backend Lifecycle Model

For H1/H2, Pingora backends and selectors own the active membership and
readiness state used for selection. Impulse publishes DNS-derived membership
and exposes bounded snapshots for operations. The HTTP/3 path uses its
generation-owned lifecycle view.

The operator-visible backend model includes:

| State | Meaning |
| --- | --- |
| Identity | Stable backend key based on the configured backend address string |
| Resolution | Authority host/port, address kind, resolved socket addresses, last successful refresh, and refresh generation |
| Health | Unknown, healthy, or unhealthy with a canonical reason |
| Membership | Current backend membership published to Pingora discovery |
| Placement | Selectors/upstreams that contain the backend |

Pingora's selector applies readiness and exclusion filtering for H1/H2.
Inventory and readiness views are derived from the same backend state used for
selection.

## DNS Refresh and Discovery Membership

Hostname backends use the shared DNS resolver and lifecycle store:

1. A refresh resolves the configured authority.
2. Lifecycle classifies the result as changed, unchanged, empty, or failed.
3. Successful changed addresses update resolution state and publish refreshed
   Pingora discovery membership.
4. Empty or failed refreshes preserve the last usable address set rather than
   erasing it.
5. Discovery publication success or failure is tracked independently from DNS
   resolution success.

The resolver/cache is process-scoped and survives generation activation;
candidate backend definitions, Pingora selectors, and lifecycle views are
prepared for the active generation.

## Health and Request Feedback

Active checks and passive request outcomes update the readiness state used by
Pingora selectors and the canonical runtime inventory.

Request completion carries backend identity, elapsed time, optional status,
and a success/neutral/failure classification. Outcome recording applies
accounting once and forwards health-relevant feedback. The proxy path reports
what happened on the wire; it does not independently own durable health state.

Passive health counts backend-side, connect, and timeout failures. On the
Pingora path it ignores errors that originate on the downstream (client) side
of the proxy and local file-descriptor exhaustion (`EMFILE` or `ENFILE`), so a
client disconnect or a descriptor shortage on the Impulse host does not mark a
healthy backend unhealthy. A downstream error still counts when the backend
request or body timeout had already elapsed.

Health, resolution, and membership are distinct. A backend may retain resolved
addresses while unhealthy, or remain known while absent from active selector
membership. Operator views must not infer one state from another.

## Runtime Generation Interaction

A generation owns upstream definitions, endpoint maps, health-check
definitions, Pingora backend/selector state, and the HTTP/3 lifecycle topology.
Activation publishes those pieces coherently. Process-scoped DNS cache and
other deliberately carried services survive the swap.

Old requests may finish with the old generation they already hold. New requests
use the new generation's route, selector, and lifecycle view. See
[Runtime Generation and Configuration Lifecycle](/docs/architecture/runtime-generation)
for the swap contract.

## Invariants

- `protocol: auto` negotiates HTTP/2 or HTTP/1.1 for TLS backends and uses
  HTTP/1.1 for cleartext HTTP backends.
- The backend `protocol` setting and address scheme control the HTTP version
  and TLS independently.
- Routing selects an upstream; Pingora selects an H1/H2 backend and performs
  the exchange; HTTP/3 uses its separate transport path.
- DNS failure does not discard the last usable address set.
- DNS resolution and Pingora discovery publication have separate outcomes.
- Request paths emit feedback; lifecycle owns durable backend-state changes.
- Control API views consume canonical lifecycle snapshots rather than joining
  listener-local stores ad hoc.

## Related Pages

- [Architecture Overview](/docs/architecture/overview)
- [Request Lifecycle](/docs/architecture/request-lifecycle)
- [Routing and Upstreams](/docs/configuration/routing-and-upstreams)
- [TLS Configuration](/docs/configuration/tls)
- [Control API Reference](/docs/reference/control-api-reference)
