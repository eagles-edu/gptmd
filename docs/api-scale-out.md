# API scale-out contract

## Intended topology

Run stateless Express API replicas behind a trusted HTTP ingress. The ingress
may route consecutive requests for one learner to different replicas; session
affinity is not required. Replicas must use the same PostgreSQL database and
the same Redis deployment and logical database. PostgreSQL owns durable
sessions, memberships, entitlements, outcomes, and usage. Redis owns active
session projections, per-session coordination, event handoff, request limits,
and the provider-capacity leases. Keep the separate event worker and its
PostgreSQL transaction boundary.

Each replica keeps its existing bounded local queues, while an atomic Redis
lease set enforces provider-account admission across replicas. The default
shared ceiling is four provider operations at once, with at most two setup
operations; two slots remain available to interactive learner turns. The
lease expires after six minutes so a process crash cannot strand capacity
forever. Redis server time sets lease deadlines. Replicas whose global capacity
or lease settings differ fail closed, and provider generation fails closed
when Redis admission cannot be reached. The Lua keys share a Redis Cluster hash
tag, so the admission check and update remain atomic on a clustered Redis
deployment.

The shared provider ceiling covers scenario setup, learner turns, patient-speech
synthesis through completion of its audio stream, and realtime transcription
grant/call initialization. Speech quota charging and transcription grants occur
only after shared admission succeeds, so a capacity rejection does not consume
either allowance. Long-lived realtime sessions release the admission lease once
the provider call is initialized; their duration is governed by separate
transcription usage and session limits.

The lease duration must remain longer than the maximum bounded provider-work
duration. When provider timeouts or retry behavior change, update this bound
and keep lease settings identical across replicas. A lost release can reserve a
slot until lease expiry; it cannot grant extra capacity.

## Acceptance gates

The disposable phase-two verifier must prove that independent API instances
sharing Redis cannot exceed the shared ceiling, that setup cannot consume the
interactive reservation, that incompatible replica settings fail closed, that
released leases become reusable, and that abandoned leases expire. This is
local cross-instance evidence only.

Keep scale-out incomplete until the deployed topology has a trusted ingress,
at least two separate API processes, shared production PostgreSQL and Redis,
and an acceptance/load run that exercises session creation, setup, turns,
replica switching, saturation, Redis loss, and process restart. Record measured
provider concurrency and turn latency before marking q11 complete. Do not claim
deployment-scale availability or latency from the disposable verifier.

## Test-host activation path

Scale-out is opt-in and is not part of ordinary deployment. First, ensure the
reviewed scale-out code is in the deployment checkout and run
`npm run deploy:live`. Confirm that the current release now contains the
Redis-backed provider admission implementation and that the primary API on
`127.0.0.1:4100` is ready. This release step applies any pending migrations and
restarts the currently installed services. Then, after the owner approves a
test-host maintenance window, run `npm run configure:live-scaleout`. The
attended host script installs and enables `gptmd-live-api-replica.service` on
`127.0.0.1:4101`, waits for its `/readyz`, then installs the two-backend Nginx
upstream and switches `/api/` to it. It validates Nginx before reload and
probes the loopback HTTPS ingress until it has observed both backend ports. If
setup fails, it restores the prior Nginx files and stops only a replica it
started itself. The diagnostic `X-GPTMD-API-Upstream` header and
`/__gptmd/scaleout/readyz` endpoint are available to loopback callers only;
public responses do not disclose the backend address.

Future `npm run deploy:live` releases restart the primary and replica
sequentially, wait for each API readiness endpoint, then restart web and worker
services. This leaves one API process serving while the other restarts. The
restricted system operator reports and controls the replica only while that
unit is installed.
The API replica uses the same release, private environment, PostgreSQL, Redis,
service account, and log namespace as the primary process. The setup script
does not migrate the database or run learner traffic. Its local ingress probe
confirms routing only; q11 still requires the separate synthetic/load
acceptance covering session setup and turns across replicas, shared saturation,
Redis loss, and restart on the approved test host.
