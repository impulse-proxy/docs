# Contributor Guide

## How to Contribute

Impulse accepts community contributions through
[GitHub issues](https://github.com/impulse-proxy/impulse/issues). External pull
requests are not accepted. This policy comes from the
[Impulse `CONTRIBUTING.md`](https://github.com/impulse-proxy/impulse/blob/master/CONTRIBUTING.md),
which is authoritative if it changes.

**Bug reports.** Search existing issues first, then include:

- the Impulse version or commit and your operating system
- the protocol in use (HTTP/1.1, HTTP/2, or HTTP/3)
- a minimal configuration with secrets and private values removed
- steps to reproduce, the behavior you expected, and what happened instead
- relevant logs or error messages

**Feature requests.** Describe the problem you want to solve, the expected
behavior, and any relevant configuration or operational requirements. For a
proposed code change, open an issue to discuss the approach; do not submit a
pull request.

The rest of this page is for the internal contributors who change the code:
the toolchain, the commands CI runs, ownership boundaries, invariants, test
expectations, and benchmark policy.

## Repository Boundary

The code and documentation are maintained in separate repositories:

| Repository | Owns |
| --- | --- |
| [`impulse-proxy/impulse`](https://github.com/impulse-proxy/impulse) | Rust workspace, tests, benchmarks, packaging, CI, and the contribution policy |
| [`impulse-proxy/docs`](https://github.com/impulse-proxy/docs) | Docusaurus product documentation and documentation-site configuration |

Every source, test, benchmark, and packaging path below is relative to an
**Impulse repository checkout**, not this documentation repository. Run Rust
commands there. Make product-documentation changes here and coordinate code and
documentation changes when a feature changes public behavior.

The current code and `.github/workflows/ci.yml` are authoritative when a
command or path differs from this page.

## Toolchain and Build

The workspace uses Rust edition 2024 and `let` chains, so it needs Rust 1.88 or
newer. The repository does not pin a toolchain (no `rust-toolchain` file or
`rust-version` field); CI uses the current stable release. Install the native
build dependencies listed in
[Installation](/docs/getting-started/installation#build-and-install-from-source).

The `impulse` binary crate has these Cargo features:

| Feature | Contents |
| --- | --- |
| `plugins-full` (default) | All eight plugin features below |
| `plugins-minimal` | `connection-rate-limit` only |
| `connection-rate-limit`, `api-key-auth`, `jwt-auth`, `external-auth`, `scoped-rate-limit`, `quota`, `response-cache`, `response-compression` | One plugin each |

`impulse-edge` has the same plugin features plus `bench-support`, which only
the `hot_path` benchmarks need. See
[Plugin Build Profiles](/docs/configuration/plugin-builds) for what each
plugin does.

Make targets in the repository root:

| Target | Command |
| --- | --- |
| `make build` | `cargo build --release` |
| `make build-minimal` | `cargo build -p impulse --bin impulse --release --no-default-features --features plugins-minimal` |
| `make build-full` | The same with `--features plugins-full` |
| `make build-custom PLUGIN_FEATURES="<list>"` | The same with your feature list |
| `make test` | `cargo test --workspace` |
| `make test-edge` | `cargo test -p impulse-edge` |
| `make test-transport` | `cargo test -p impulse-transport` |
| `make certs-selfsigned` | Self-signed development certificate in `certs/` |
| `make run` | Release build, then run with `config/config.development.yaml` |

`make test-edge` does not set `RUST_TEST_THREADS=1`, so it runs the edge tests
in parallel, unlike CI. To run them the way CI does:

```bash
RUST_TEST_THREADS=1 CARGO_BUILD_JOBS=2 cargo test -p impulse-edge
```

## CI Checks

`.github/workflows/ci.yml` runs on pushes to `master`, on pull requests, weekly
(Monday 06:00 UTC), and on manual dispatch. The lint and test jobs are gated
by a path filter on Rust sources, Cargo manifests and configuration,
`config/`, `ci/`, the `Makefile`, and the workflow itself.
Run the same commands locally before pushing:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --lib --bins -- -D warnings -D clippy::unwrap_used -D clippy::expect_used
cargo test --workspace --exclude impulse-edge
RUST_TEST_THREADS=1 CARGO_BUILD_JOBS=2 cargo test -p impulse-edge
```

- The test job runs `cargo test --workspace --exclude impulse-edge` when the
  whole workspace is in scope. For changes confined to some crates,
  `ci/affected-packages.sh` selects the affected packages and the job runs
  `cargo test -p <package> ...` for them instead.
- The edge tests run in a separate job with `RUST_TEST_THREADS: 1` and
  `CARGO_BUILD_JOBS: 2`, when `impulse-edge` is affected (always the case when
  the whole workspace is in scope).
- `cargo audit` runs on the weekly schedule, on manual dispatch, on `master`,
  and when a `Cargo.toml` or `Cargo.lock` changes.

### Feature Build Matrix

Two scripts check that plugin feature combinations build and that the workspace
tests pass with both profiles. They are not run by CI:

| Script | Builds |
| --- | --- |
| `scripts/test-build-matrix-minimal.sh` | Each plugin alone, every pair, and all eight together (37 builds; `plugins-minimal` is the same set as `connection-rate-limit` alone) |
| `scripts/test-build-matrix-full.sh` | All 256 combinations of the eight plugin features, including none |

Both then run
`cargo test --locked --workspace --no-default-features --features "impulse/<profile>"`
for `plugins-full` and `plugins-minimal`, and write logs under
`target/build-matrix-minimal/` or `target/build-matrix-full/` (override with
`BUILD_MATRIX_LOG_DIR`).

## Architecture

Use the [Architecture Overview](/docs/architecture/overview) as the single
crate and subsystem ownership map. Inspect the current crate façade and its
callers before changing a boundary.

## Core Invariants

### Routing and Request Policy

- Route selection is deterministic: longer path prefix wins first, followed by
  host-specific over host-agnostic, exact host over wildcard, longer wildcard
  suffix, method-specific over any-method, and finally upstream name.
- Ambiguous routes after normalization are rejected instead of depending on
  declaration or hash-map order.
- Pingora and HTTP/3 ingress use the same active request policy,
  routing, backend selection, transport, and outcome semantics.
- Transport executes the already-selected backend protocol; it does not own
  routing, admission, retry policy, or durable health state.

### Runtime and Resource Ownership

- Activation publishes one completely prepared runtime generation or leaves
  the previous generation active; request workers must not observe a partial
  swap.
- Listener-local state is not an alternate source of truth for active runtime
  configuration.
- Every terminal stream path releases inflight, buffering, queue, and other
  resource reservations exactly once.
- Connection IDs and aliases resolve to one primary connection, and teardown
  removes aliases without orphaning connection state.
- Drain stops new work while allowing admitted work to finish until the
  configured boundary; forced teardown must remain bounded.

### Backends, Control, and Secrets

- HTTP health classification treats 2xx/3xx as success, 4xx as neutral, and
  5xx as failure; timeout and transport failures are also unhealthy signals
  subject to configured thresholds and cooldowns.
- The per-backend `protocol` field (`auto`, `http1`, or `http2`) selects the
  upstream HTTP version; the address scheme independently controls TLS.
  `auto` negotiates HTTP/2 or HTTP/1.1 for TLS backends and uses HTTP/1.1 for
  cleartext HTTP. The downstream protocol does not select the backend
  protocol.
- Listener certificate reload is not configuration activation, and upstream
  TLS material remains generation-owned.
- Control-plane services observe the canonical runtime and must not become
  alternate owners of request-path state.
- Runtime views, metrics, logs, traces, and audit records must not expose raw
  secret values or private-key material.

When an implementation requires breaking an invariant, treat that as an
architecture change: update the relevant architecture/reference contract and
make the compatibility and migration impact explicit.

## Testing Expectations

Run the [CI checks](#ci-checks) above. The expected coverage shape is:

- Add unit tests beside local parsing, validation, data-structure, selection,
  classification, and rendering logic.
- Add crate integration tests for behavior visible across a public crate
  boundary.
- Add `crates/edge/tests/` coverage for end-to-end request behavior, including
  Pingora/HTTP3 parity when both ingress paths are affected.
- Cover rejection and cleanup paths, not only success: malformed input,
  timeouts, resets, drains, activation failure, and resource release.
- Add configuration tests for accepted syntax, defaults, normalization,
  invalid combinations, and runtime lowering when the schema changes.
- Assert metrics, runtime views, logs/audit classification, or other operator
  signals when observable behavior changes.
- Add regression coverage for every fixed externally visible defect.

Long-running soak, chaos, interoperability, fuzzing, or capacity work may live
outside the ordinary unit/integration loop, but it must be identified in the
change description when it is necessary to justify safety or performance.

## Benchmarking Policy

Microbenchmarks are focused local investigation tools:

| Benchmark | Command from the Impulse repository | Scope |
| --- | --- | --- |
| `crates/edge/benches/route_index.rs` | `cargo bench -p impulse-edge --bench route_index` | Route-index construction and lookup |
| `crates/lb/benches/load_balancing.rs` | `cargo bench -p impulse-lb --bench load_balancing` | Pool construction and backend selection |
| `crates/edge/benches/hot_path.rs` | `cargo bench -p impulse-edge --bench hot_path --features bench-support` | Criterion timings for request validation, response-cache keys, compression decisions, and load-balancing key extraction |
| `crates/edge/benches/hot_path_allocations.rs` | `cargo bench -p impulse-edge --bench hot_path_allocations --features bench-support` | Not Criterion: prints allocation counts and requested bytes for the same hot-path operations through a counting allocator |

The two `hot_path` benchmarks declare `required-features = ["bench-support"]`,
so Cargo skips them without that feature. The Make targets
`bench-route-index` and `bench-load-balancing` cover only the first two. Benchmarks are opt-in and are not CI gates. Keep fixture
construction outside timed loops, compare before/after results on equivalent
hardware and toolchains, record the environment and variance, and use results
to explain a focused change. Do not turn one local microbenchmark into a
universal throughput or latency claim.

Add or extend a benchmark only when a change materially affects a hot path and
the benchmark measures that path without setup noise. Production capacity
claims require representative end-to-end testing, not microbenchmarks alone.

## Feature-Addition Checklist

- [ ] Identify the owning crate and keep the change behind its narrowest existing façade.
- [ ] Define externally visible behavior, failure semantics, compatibility, and rollout impact before implementation.
- [ ] If configurable, update the raw schema, defaults, validation, normalized runtime projection, and generation-change classification together.
- [ ] Preserve the invariants above across both native and Pingora ingress where applicable.
- [ ] Add unit, integration, parity, regression, and observable-signal assertions in proportion to the change.
- [ ] Benchmark material hot-path changes under the policy above; otherwise do not add ceremonial benchmarks.
- [ ] Update the canonical configuration, Control API, metrics, or status-and-limitations reference affected by the change.
- [ ] Keep public crate visibility deliberate; do not widen a façade only to avoid placing code in its owner.
- [ ] Pass the formatting, Clippy, and test commands in [CI Checks](#ci-checks); run a build-matrix script when feature gating changes.

## Related Pages

- [Impulse `CONTRIBUTING.md`](https://github.com/impulse-proxy/impulse/blob/master/CONTRIBUTING.md)
- [Architecture Overview](/docs/architecture/overview)
- [Request Lifecycle](/docs/architecture/request-lifecycle)
- [Runtime Generation and Configuration Lifecycle](/docs/architecture/runtime-generation)
- [Transport and Backend Lifecycle](/docs/architecture/transport-and-backend-lifecycle)
