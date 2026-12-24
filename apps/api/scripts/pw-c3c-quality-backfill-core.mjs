// Reviewable, explicit factory copy of legacy-global quality specifications.
// No source row or historical InspectionRound reference is ever rewritten.
import { createHash } from 'node:crypto';

export function sourceDigest(spec) {
  const metrics = [...spec.metrics].sort((a, b) =>
    a.displayOrder - b.displayOrder || a.code.localeCompare(b.code));
  const canonical = { tenantId: spec.tenantId, productId: spec.productId,
    version: spec.version, metrics: metrics.map((m) => ({ code: m.code,
      name: m.name, unit: m.unit, displayOrder: m.displayOrder,
      target: m.target.toString(), min: m.min.toString(), max: m.max.toString() })) };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export async function inventory(db, tenantId) {
  const specs = await db.productMeasurementSpecification.findMany({ where: {
    tenantId, factoryId: null }, include: { metrics: true }, orderBy: [
      { productId: 'asc' }, { version: 'asc' }, { id: 'asc' }],
  });
  const rows = [];
  for (const spec of specs) {
    const [rounds, runs, copies] = await Promise.all([
      db.inspectionRound.findMany({ where: { tenantId, specificationId: spec.id },
        select: { factoryId: true }, distinct: ['factoryId'] }),
      db.productionRun.findMany({ where: { tenantId,
        productVariant: { productId: spec.productId } },
        select: { factoryId: true }, distinct: ['factoryId'] }),
      db.productMeasurementSpecification.findMany({ where: { tenantId,
        sourceSpecificationId: spec.id, factoryId: { not: null } },
        select: { id: true, factoryId: true, sourceMetricDigest: true, status: true } }),
    ]);
    const referencedFactories = [...new Set(rounds.map((r) => r.factoryId))].sort();
    const productUseFactories = [...new Set(runs.map((r) => r.factoryId))].sort();
    const digest = sourceDigest(spec);
    rows.push({ sourceSpecificationId: spec.id, tenantId, productId: spec.productId,
      version: spec.version, metricCount: spec.metrics.length, sourceMetricDigest: digest,
      referencedFactories, productUseFactories,
      disposition: referencedFactories.length === 1 ? 'CANDIDATE' : 'REQUIRES_RECONCILIATION',
      copies: copies.map((copy) => ({ id: copy.id, factoryId: copy.factoryId,
        status: copy.status, sourceDrift: copy.sourceMetricDigest !== digest })),
    });
  }
  return rows;
}

export async function applyMapping(db, mapping, platformAdminId) {
  if (!platformAdminId || typeof platformAdminId !== 'string')
    throw new Error('An active platform operator ID is required.');
  const operator = await db.platformAdmin.findFirst({ where: {
    id: platformAdminId, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
  if (!operator) throw new Error('Platform operator is not active.');
  if (!Array.isArray(mapping) || !mapping.length) throw new Error('Explicit mapping array is required.');
  const ordered = [...mapping].sort((a, b) =>
    `${a.tenantId}/${a.factoryId}/${a.sourceSpecificationId}`.localeCompare(
      `${b.tenantId}/${b.factoryId}/${b.sourceSpecificationId}`));
  const seen = new Set();
  const results = [];
  for (const row of ordered) {
    if (!row.tenantId || !row.factoryId || !row.sourceSpecificationId ||
      !/^[a-f0-9]{64}$/.test(row.sourceMetricDigest ?? '') ||
      typeof row.reason !== 'string' || row.reason.trim().length < 10)
      throw new Error('Mapping requires exact IDs, source digest and review reason.');
    const key = `${row.tenantId}/${row.factoryId}/${row.sourceSpecificationId}`;
    if (seen.has(key)) throw new Error('Duplicate mapping entry.');
    seen.add(key);
    const result = await db.$transaction(async (tx) => {
      const factory = await tx.$queryRaw`
        SELECT "id" FROM "Factory" WHERE "id" = ${row.factoryId}
          AND "tenantId" = ${row.tenantId} AND "deletedAt" IS NULL FOR UPDATE`;
      if (factory.length !== 1) throw new Error('Mapping factory does not exist.');
      const source = await tx.productMeasurementSpecification.findFirst({ where: {
        id: row.sourceSpecificationId, tenantId: row.tenantId, factoryId: null,
      }, include: { metrics: true } });
      if (!source || !source.metrics.length) throw new Error('Global source is missing or empty.');
      const digest = sourceDigest(source);
      if (digest !== row.sourceMetricDigest) throw new Error('Source drift: review a new inventory.');
      const references = await tx.inspectionRound.findMany({ where: {
        tenantId: row.tenantId, specificationId: source.id },
        select: { factoryId: true }, distinct: ['factoryId'] });
      const referencedFactories = [...new Set(references.map((r) => r.factoryId))].sort();
      if ((referencedFactories.length !== 1 || referencedFactories[0] !== row.factoryId) &&
        row.reconciled !== true)
        throw new Error('Ambiguous factory mapping requires explicit reconciliation.');
      const existing = await tx.productMeasurementSpecification.findFirst({ where: {
        tenantId: row.tenantId, factoryId: row.factoryId,
        sourceSpecificationId: source.id }, select: {
          id: true, sourceMetricDigest: true, status: true } });
      if (existing) {
        if (existing.sourceMetricDigest !== digest) throw new Error('Existing copy has source drift.');
        return { status: 'EXISTS', specificationId: existing.id };
      }
      const product = await tx.$queryRaw`
        SELECT "id" FROM "Product" WHERE "id" = ${source.productId}
          AND "tenantId" = ${row.tenantId} AND "deletedAt" IS NULL FOR UPDATE`;
      if (product.length !== 1) throw new Error('Source product is unavailable.');
      const latest = await tx.productMeasurementSpecification.aggregate({ where: {
        tenantId: row.tenantId, productId: source.productId }, _max: { version: true } });
      const copy = await tx.productMeasurementSpecification.create({ data: {
        tenantId: row.tenantId, factoryId: row.factoryId, productId: source.productId,
        version: (latest._max.version ?? 0) + 1, createdByUserId: source.createdByUserId,
        sourceSpecificationId: source.id, sourceMetricDigest: digest,
        metrics: { create: source.metrics.map((m) => ({ code: m.code,
          name: m.name, unit: m.unit, target: m.target, min: m.min,
          max: m.max, displayOrder: m.displayOrder })) },
      } });
      await tx.platformAuditLog.create({ data: { platformAdminId,
        tenantId: row.tenantId, factoryId: row.factoryId,
        action: 'QUALITY_SPECIFICATION_FACTORY_COPY',
        entityType: 'ProductMeasurementSpecification', entityId: copy.id,
        after: { sourceSpecificationId: source.id, sourceMetricDigest: digest,
          productId: source.productId, version: copy.version, status: 'DRAFT' },
        metadata: { reason: row.reason.trim(), referencedFactories,
          reconciled: row.reconciled === true },
      } });
      return { status: 'CREATED_DRAFT', specificationId: copy.id };
    }, { isolationLevel: 'Serializable' });
    results.push({ tenantId: row.tenantId, factoryId: row.factoryId,
      sourceSpecificationId: row.sourceSpecificationId, ...result });
  }
  return results;
}
