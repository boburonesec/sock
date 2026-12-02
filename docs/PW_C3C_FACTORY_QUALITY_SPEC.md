# PW-C3c Q09/Q13: factory quality specifications

## Decision and boundary

`Product` and its variants remain tenant-global. Before this change,
`ProductMeasurementSpecification` belonged to a tenant/product, with a global
version and one legacy active selection. `InspectionRound.specificationId`
referenced that row; completed measurements also retained their limits. A
factory-scoped grant could not safely create or activate a global rule.

The target path now creates specifications with an explicit `factoryId`. Each
factory selects its own active version for a product. Existing rows keep
`factoryId = NULL`, their IDs, metrics and historical references. The legacy
creation/activation and `myRounds` path select only NULL-factory rows. The
internal target round preparation selects only the authenticated factory's
ACTIVE row; missing configuration returns a conflict. No global fallback or
implicit grant exists. A `ProductionRun` has no specification FK; the round
created for its run snapshots the exact chosen specification ID.

## Storage and migration

Migration `20261102000000_factory_quality_specification` adds nullable factory
ownership, source lineage and source metric digest. Composite tenant/factory
and tenant/source FKs, a lineage check and trigger, immutable identity trigger,
round-factory trigger and metric history trigger protect ownership and history.
A partial unique index permits at most one active factory-owned specification
per tenant/factory/product. Existing tenant/product/version uniqueness remains,
so version allocation is serialized by locking the tenant-global product.
This causes cross-factory contention during *creation*, but activation locks
only the factory. The current schema has no additional specification dimension
beyond product, version and metric set.

The migration is additive: it does not reparent or update existing rows. It was
applied only to a disposable PostgreSQL database. It is not a release approval.

## Backfill procedure

`apps/api/scripts/pw-c3c-quality-backfill.mjs --tenant <tenant-id>` is read-only
by default. Its inventory lists each global source, metric digest, distinct
factories found in historical rounds, factories with product runs, existing
factory copies and digest drift. Zero or multiple historical factory references
are `REQUIRES_RECONCILIATION`.

`--apply --mapping <file>` requires `DATABASE_URL` to equal
`SPEC_BACKFILL_TEST_DATABASE_URL`, a localhost disposable `paypoq_a3_*`
database, and `SPEC_BACKFILL_OPERATOR_ID` for an active platform admin. Each
mapping entry supplies exact `tenantId`, `factoryId`, `sourceSpecificationId`,
the inventory's `sourceMetricDigest`, a review reason of at least ten characters,
and `reconciled: true` when the references do not identify exactly that factory.
Each copy is an independent DRAFT with source lineage and a platform audit row
in the same serializable transaction. A repeated identical mapping returns
`EXISTS`; a changed source digest fails. Backfill never activates a copy,
changes grants or rewrites historical references. Apply mode is intentionally
restricted to disposable databases; production execution needs a separately
reviewed release procedure and operator decision.

## Target transaction and authorization

Q09 and Q13 enter via the existing Nest controller and internal quality port.
`A3PwService.authorizedTransaction` reloads current grants and locks the tenant
authorization revision. Both require `quality.configuration.manage` with
`FACTORY_ALL` for the server-resolved active factory. Q09 locks that factory,
validates a tenant-owned product, locks the product for version allocation,
creates the factory DRAFT and audits in the same transaction. Q13 locks the
factory, resolves an exact tenant/factory DRAFT with metrics, archives the
active spec of that factory/product, activates the draft and audits atomically.
The v2 acknowledgement contains only IDs, version and status. Client supplied
factory IDs and target-mode headers do not affect this boundary.

Factory lock ordering plus the partial unique index protect concurrent
activation. The target round-preparation method takes a shared factory lock,
selects the exact active factory spec and inserts rounds in one transaction;
an activation waits for that in-flight selection. Historical rounds keep their
original spec ID and measurement limits when a later version activates.

## Compatibility and release limits

The target provider is intentionally absent from production `AppModule`.
Public LEGACY/SHADOW still use v1 response and legacy data. SHADOW examines
bounded Q09/Q13 objects without business writes; positive mutable state or a
legacy-global source is marked unsupported, never a false match. ENFORCED
remains blocked. Web and Native continue to consume v1 until PW-C4 cutover;
the internal target acknowledgement has not been exposed to either client.

**Old binary limit:** an old API binary without the `factoryId: null` filter in
its global activation query could archive a factory-owned ACTIVE row. The
migration is additive for reads, but rollback to that binary after target
activation is unsafe. A release must keep the updated API binary, or block
old-binary specification activation during rollback. No production migration
or target activation was performed here.

## Evidence and remaining work

The dedicated migrated disposable PostgreSQL/Nest suite exercises 33 checks:
factory isolation, independent activation, historical references, ambiguous
backfill, drift, DB constraints, public legacy responses, shadow no-write,
grant revocation, injected audit rollback and deterministic parallel barriers.
The existing 19-route C3c suite and all predecessor gates must also pass before
release. Q09/Q13 ownership is resolved internally; the other 17 mutations'
SHADOW/concurrency/failure-injection closure remains separate. Public target
round preparation, Web/Native v2 consumption, hosted CI, production smoke and
physical device acceptance are not claimed by these tests.
