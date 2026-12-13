# Architecture Overview

Impulse uses Pingora's proxy contract for production HTTP/1.1 and HTTP/2
ingress and upstream forwarding. HTTP/3 ingress remains a separate experimental
path. Both pin one runtime generation and share policy and request services;
the duplicate ingress translation adapter was removed for Pingora.

## System Shape

```mermaid
flowchart LR
    config["Validated configuration"] --> prepare["Runtime preparation"]
    prepare --> generation["Immutable runtime generation"]

    h12["H1/H2 clients"] --> pingora["Pingora ProxyHttp"]
    h3["H3 clients"] --> http3["HTTP/3 ingress adapter"]
    generation -.-> pingora
    generation -.-> http3

    pingora --> edge["Shared edge request service"]
    http3 --> edge
    edge --> plugins["Compiled plugin plan"]
    edge --> policy["Shared policy and request services"]
    policy --> pingora
    pingora --> backends["Pingora backends and selectors"]
    edge --> bridge["HTTP/3 request translation"]
    bridge --> transport["HTTP/3 upstream execution"]
    transport --> backends

    operations["Control API, metrics, watchdog"] --> views["Runtime and observability views"]
    generation -.-> views
    edge --> observations["Bounded observations"]
    observations --> views
```

The request path reads prepared state. It does not parse configuration, build
policies, start services, or reconstruct the active generation.

## Ownership

| Owner | Responsibility |
| --- | --- |
| `impulse` | Configuration source, process startup, signals, privilege dropping, and exit status |
| `impulse-config` | YAML schema, validation, secret resolution, and normalized runtime inputs |
| `impulse-runtime` | Generation identity and lifecycle state contracts |
| `impulse-edge` | Runtime supervision, shared routing, request execution, retry coordination, response processing, and exactly-once completion |
| `impulse-pingora-ingress` | Pingora listener service and connection admission |
| `impulse-http3-ingress` | QUIC workers and HTTP/3 downstream translation |
| `impulse-contracts` | Dependency-light identities, decisions, outcomes, and plugin views |
| `impulse-plugins` | Compiled phase plans and plugin execution |
| `impulse-policy` | Protocol-neutral policy evaluation and policy-owned state |
| `impulse-lb` | Integration for Pingora-owned backends, discovery, and selectors |
| `impulse-bridge` | HTTP/3 request translation, application header policy, and response normalization |
| `impulse-transport` | Backend peer construction, HTTP/3 upstream execution, timeout and identity handling |
| `impulse-operations` | Control API, metrics endpoint, administrative security, and watchdog services |
| `impulse-observability` | Bounded labels, metrics, snapshots, rendering, and recording APIs |

The HTTP/3 ingress translates its wire protocol into shared request services.
Pingora's proxy contract handles HTTP/1.1 and HTTP/2 proxying directly; no
separate H1/H2 request adapter or exchange bridge sits between edge and
Pingora. No operations service owns mutable request-path state.

## Ingress Adapters

| Boundary | Pingora | HTTP/3 |
| --- | --- | --- |
| Status | Production H1/H2 | Experimental H3 |
| Network I/O | TCP, TLS, ALPN, Pingora sessions | UDP, QUIC, TLS, H3 streams |
| Proxy work | `ProxyHttp` request lifecycle, standard upstream request sanitization, backend selection, H1/H2 exchange, response handling | Packet workers, stream parsing, response framing, downstream tunnels |
| Shared work | Route, plugins, admission, policy, outcomes, and runtime generation | Same, with HTTP/3-specific bridge and transport execution |

HTTP/3 exposes borrowed request views and translates typed edge decisions back
to its wire protocol. Pingora request header mutations are applied directly to
Pingora's request. Bodies, sockets, sessions, and connection-close permits
remain protocol-owned.

### HTTP/3 Packet Workers

Each HTTP/3 worker owns a UDP socket. With the default
`packet_shards_per_worker: 1`, the worker waits on the socket and on a wake
signal together. Asynchronous work that completes off the worker thread
(backend responses, external authorization, quota, cache, and response body
frames) sends the wake signal, so the worker writes the result immediately
instead of waiting for the next datagram or a 50 ms read timeout (0.7.10).
The wait uses a short timeout as an idle tick: 1 ms while requests are in
flight and 50 ms otherwise.

With more than one packet shard, a dispatcher thread reads the socket and
queues datagrams to shard threads by peer address. Every completion path wakes
the owning shard thread directly (0.7.9 for quota, 0.7.10 for the remaining
paths), so responses are not held for the shard idle interval.

The readiness and wake-signal loop is used on Unix targets. Non-Unix targets
keep the earlier loop, which calls the worker's blocking socket read
repeatedly.

The HTTP/3 connection registry, which maps connection IDs and peer addresses to
connections, is owned by one component per packet worker (0.7.9). Lookup,
route updates, and cleanup all go through it.

## Shared Request Service

For each request, edge:

1. pins the active generation and validates normalized request metadata
2. resolves the route and its generation-owned policy plan
3. executes request plugins once, before retry attempts
4. applies brownout and the mandatory overload admission permits
5. selects an eligible backend: Pingora selects lazily in `upstream_peer`
   after admission and the cache lookup; HTTP/3 selects through the shared
   selection service right after route resolution
6. executes the H1/H2 exchange through Pingora; HTTP/3 uses its bridge and
   transport path
7. applies shared response policy while the host retains body I/O
8. records one terminal outcome and releases accounting

The exact stage order differs between the two ingress paths; see
[Request Lifecycle](/docs/architecture/request-lifecycle#flow).

Retries can select another backend and repeat an upstream attempt. They do not
repeat client-request authentication, rate-limit, or quota plugins, and they
reuse the admission permits taken for the request.

## Compiled Plugin Runtime

During generation preparation, validated configuration is converted into
plugin-owned inputs and compiled into fixed, phase-specific enums. The host
sets security-sensitive ordering; configuration cannot reorder plugins.

Each generation owns immutable connection, synchronous request, asynchronous
request, cache, and response plans. Empty phases have a direct fast path.
Plugins return decisions, validated header mutations, and bounded observations;
they do not own bodies, retries, downstream writes, or request completion.

Cargo features determine which plugin kinds exist in a binary. Startup and
reload reject configuration that requires an unavailable kind before the
candidate generation is published. See
[Plugin Build Profiles](/docs/configuration/plugin-builds) for exact features,
build commands, and runtime status fields.

## Runtime Generations

A generation groups the route index, compiled plugin plans, backend views,
load balancers, transport pools, cache namespace, TLS material, and owned
background tasks needed by its requests.

Startup prepares the first complete generation before listeners serve traffic.
Activation prepares a candidate before atomically publishing it; failure leaves
the active generation unchanged. Requests retain their pinned generation until
completion. Retirement drains generation-owned tasks, while rollback prepares
and publishes a new generation from retained state.

Process-owned services are carried across generations only when continuity is
required. Startup-owned changes are rejected during live activation.

## Load Balancing and Transport

Pingora backends own H1/H2 selection and readiness filtering. Impulse publishes
discovered membership and records bounded selector observations, while shared
edge policy coordinates retries and request outcomes. Pingora owns H1/H2 peer
selection, connection pools, sessions, and HTTP exchange. The transport crate
constructs Pingora peers and handles HTTP/3 upstream exchanges and identities.

## Operations and Observability

The runtime supervisor starts, activates, drains, and stops listener and
operational services. `impulse-operations` exposes the Control API and metrics
endpoint through narrow runtime and observability views; administrative
authentication is separate from traffic authentication.

Request, policy, ingress, and runtime layers emit observations through bounded
recording APIs. `impulse-observability` owns label vocabularies and rendering,
so traffic-derived credentials, authorities, subjects, and arbitrary plugin
instance names do not become metric labels.

## Architectural Rules

- HTTP/1.1 and HTTP/2 proxy mechanics stay in Pingora's proxy contract.
- Shared request meaning stays in edge.
- Plugin plans and runtime resources never mix generations.
- Pingora selects and proxies H1/H2; the transport crate constructs its peers
  and executes HTTP/3 exchanges.
- Bodies and connection-close ownership remain with the host that can observe them.
- Plugins cannot retry, complete, log, or finalize requests independently.
- Operational services consume views rather than ingress or transport internals.

## Focused Pages

- [Request Lifecycle](/docs/architecture/request-lifecycle)
- [Runtime Generation and Configuration Lifecycle](/docs/architecture/runtime-generation)
- [Transport and Backend Lifecycle](/docs/architecture/transport-and-backend-lifecycle)
- [Protocol Support](/docs/protocols/support)
- [Control Plane](/docs/operations/control-plane)
