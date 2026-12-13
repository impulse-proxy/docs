# Request Lifecycle

This page describes the Pingora HTTP/1.1 and HTTP/2 proxy path and the separate
experimental HTTP/3 request path. It focuses on decision ownership rather than
wire-level detail.

See [Architecture Overview](/docs/architecture/overview) for the canonical
crate and subsystem ownership map.

## Flow

```mermaid
flowchart LR
    intake["Ingress intake and validation"] --> route["Route resolution"]
    route --> select["Backend selection"]
    select --> preauth["Selected policy and pre-auth admission"]
    preauth --> auth["External auth when configured"]
    auth --> postauth["Post-auth admission"]
    postauth --> build["Protocol-specific upstream request"]
    build --> execute["Pingora proxy or HTTP/3 transport and retry"]
    execute --> normalize["Response normalization and guardrails"]
    normalize --> writeback["Protocol-specific writeback"]
    writeback --> outcome["Outcome and backend feedback"]
```

Route and backend resolution happen before route-scoped policy evaluation so
Impulse knows which upstream policy, pool, and bounded observability identity
apply. A locally rejected request does not proceed to backend dispatch; any
selection accounting is finalized by the outcome path.

## 1. Ingress Intake and Validation

The HTTP/3 ingress owns UDP, QUIC/TLS, HTTP/3 connection and stream state.
Pingora's proxy service owns TCP/TLS, HTTP/1.1 or HTTP/2 request intake, and
HTTP/1.1-specific upgrade detection.

Each ingress validates its wire contract and produces the HTTP semantics needed
by shared services. Connection, stream, and Pingora session objects remain
protocol-owned; they are not shared request-policy types.

## 2. Route Resolution and Backend Selection

The shared route service matches the validated method, path, and authority
against the active generation's route index. It returns the upstream identity
and match metadata. Pingora's selector chooses an eligible backend for H1/H2;
the HTTP/3 forwarding path uses the shared selection service. Readiness and
retry exclusions are applied before dispatch and attempt accounting.

## 3. Selected Policy and Admission

The chosen upstream supplies the request policy. Pre-auth admission evaluates
local API-key and JSON Web Token (JWT) policy, brownout, and scoped rate
limiting. External
authorization runs next when configured. Post-auth admission applies quota,
route/global/upstream/backend inflight protection, queueing, circuit state, and
adaptive admission as applicable.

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

Per-attempt orchestration applies inflight permits, circuit state, retry
budget, alternate selection, and request deadlines. H1/H2 attempts use
Pingora's `ProxyHttp` upstream peer and exchange path; HTTP/3 attempts use the
HTTP/3-side transport path.

Pingora callbacks or the HTTP/3 transport path produce a response or error.
Shared classification maps that result to retryability, health feedback, and
stable observability reasons.

## 6. Response and Streaming

`impulse-bridge::response` filters hop-by-hop headers and trailers and decides
bodyless/no-content emission policy. Shared connection guardrails enforce body
size, prebuffer, idle, and total-streaming limits.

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
