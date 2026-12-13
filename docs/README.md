---
id: index
title: Impulse Documentation
slug: /
sidebar_position: 1
---

Impulse is a Beta edge runtime for controlled production rollout. This guide
describes the `0.7.10` release. Behavior merged to the source `master` branch
after the `v0.7.10` tag is marked **Unreleased** and is not in `0.7.10`; see
[Version scope](/docs/reference/status-and-limitations#version-scope).
Pingora serves production HTTP/1.1 and HTTP/2 traffic, while HTTP/3 remains
experimental. The ingress paths share routing, policy, runtime generations, and
observability, with protocol-specific backend selection and exchange paths.

| Ingress | Status | Runtime |
| --- | --- | --- |
| HTTP/1.1 and HTTP/2 | Production | Pingora |
| HTTP/3 | Experimental | QUIC/HTTP/3 ingress |

Impulse is not yet generally available. Validate the exact protocols,
policies, backends, reloads, and failure modes used by your deployment before
expanding traffic.

## Choose Your Path

| Audience or task | Start here |
| --- | --- |
| Evaluate Impulse and proxy a first request | [Quickstart](/docs/getting-started/quickstart) |
| Configure listeners, routes, backends, and policy | [Configuration Reference](/docs/configuration/reference) |
| Deploy, operate, and troubleshoot | [Production Deployment](/docs/deployment/production) and [Operations Runbook](/docs/operations/runbook) |
| Understand the runtime or contribute changes | [Architecture Overview](/docs/architecture/overview) and [Contributor Guide](/docs/development/contributing) |
| Check support boundaries or product vocabulary | [Feature and Limitation Matrix](/docs/reference/status-and-limitations) and [Terminology](/docs/reference/terminology) |

The [Feature and Limitation Matrix](/docs/reference/status-and-limitations) is the
canonical support boundary for this source snapshot.
