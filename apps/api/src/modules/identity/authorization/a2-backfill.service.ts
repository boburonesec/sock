import { createHash } from 'crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PERMISSION_DEFINITIONS } from '../../../common/role-permissions';
import { PrismaService } from '../../../prisma/prisma.service';

type Tx = Prisma.TransactionClient;
const knownKeys = new Set<string>(PERMISSION_DEFINITIONS);
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Operator-only A2 migration. Never called by login, API startup or a route. */
@Injectable()
export class A2BackfillService {
  constructor(private readonly prisma: PrismaService) {}

  private async lockTenant(tx: Tx, tenantId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
    if (rows.length !== 1) throw new NotFoundException('Tenant not found.');
    return tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  }

  private async source(tx: Tx, tenantId: string) {
    const [roles, grants, bindings, memberships, users] = await Promise.all([
      tx.role.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, name: true, deletedAt: true } }),
      tx.rolePermission.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, roleId: true, permissionId: true, permission: { select: { key: true } } } }),
      tx.userRole.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, userId: true, roleId: true } }),
      tx.userFactoryAccess.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, userId: true, factoryId: true } }),
      tx.user.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, status: true, deletedAt: true, credential: { select: { id: true } } } }),
    ]);
    const rows = { roles, grants, bindings, memberships, users };
    return { rows, hash: digest(rows) };
  }

  private async mapping(tx: Tx, tenantId: string) {
    const [roles, grants, bindings, stages, warehouses] = await Promise.all([
      tx.role.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, systemKey: true } }),
      tx.rolePermission.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, scopeMode: true } }),
      tx.userRole.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, scopeKind: true, factoryId: true } }),
      tx.roleBindingStageScope.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, bindingId: true, stageId: true, factoryId: true } }),
      tx.roleBindingWarehouseScope.findMany({ where: { tenantId }, orderBy: { id: 'asc' },
        select: { id: true, bindingId: true, warehouseId: true, factoryId: true } }),
    ]);
    return digest({ roles, grants, bindings, stages, warehouses });
  }

  private async audit(tx: Tx, tenantId: string, operatorId: string, action: string, metadata: Prisma.InputJsonObject) {
    await tx.platformAuditLog.create({ data: {
      platformAdminId: operatorId, tenantId, action, entityType: 'Tenant', entityId: tenantId, metadata,
    } });
  }

  private async assertOperator(tx: Tx, operatorId: string) {
    const operator = await tx.platformAdmin.findUnique({ where: { id: operatorId },
      select: { status: true, deletedAt: true } });
    if (!operator || operator.deletedAt || operator.status !== 'ACTIVE') {
      throw new ConflictException('Active platform operator required.');
    }
  }

  async inventory(tenantId: string) {
    return this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: {
        id: true, authorizationMode: true, authorizationRevision: true, authorizationBackfillStatus: true,
      } });
      if (!tenant) throw new NotFoundException('Tenant not found.');
      const source = await this.source(tx, tenantId);
      return { tenantId, mode: tenant.authorizationMode, revision: tenant.authorizationRevision.toString(),
        status: tenant.authorizationBackfillStatus, sourceDigest: source.hash,
        counts: { roles: source.rows.roles.length, grants: source.rows.grants.length,
          bindings: source.rows.bindings.length, memberships: source.rows.memberships.length } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  /** One committed chunk per transaction; maxChunks is an interruption test hook. */
  async backfill(tenantId: string, operatorId: string, reviewedSourceDigest: string,
    batchSize = 50, maxChunks = Number.POSITIVE_INFINITY) {
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 200) {
      throw new ConflictException('Invalid A2 batch size.');
    }
    if (!/^[a-f0-9]{64}$/.test(reviewedSourceDigest)) {
      throw new ConflictException('Reviewed A2 source digest required.');
    }
    let chunks = 0;
    while (chunks < maxChunks) {
      const result = await this.prisma.$transaction(async (tx) => {
        const tenant = await this.lockTenant(tx, tenantId);
        await this.assertOperator(tx, operatorId);
        if (tenant.authorizationMode === 'ENFORCED') throw new ConflictException('Unsupported authorization mode.');
        const source = await this.source(tx, tenantId);
        if (source.hash !== reviewedSourceDigest) {
          throw new ConflictException('Reviewed authorization source changed.');
        }
        if (tenant.authorizationBackfillStatus === 'VERIFIED' ||
            tenant.authorizationBackfillStatus === 'COMPLETE' ||
            tenant.authorizationBackfillStatus === 'REQUIRES_RECONCILIATION') {
          return { done: true, status: tenant.authorizationBackfillStatus };
        }
        if (tenant.authorizationBackfillStatus === 'STALE') {
          throw new ConflictException('Authorization source changed; reviewed reconciliation required.');
        }
        if (tenant.authorizationBackfillStatus === 'IN_PROGRESS' &&
            (tenant.authorizationBackfillSourceDigest !== source.hash ||
             tenant.authorizationBackfillSourceRevision !== tenant.authorizationRevision)) {
          await tx.tenant.update({ where: { id: tenantId }, data: { authorizationBackfillStatus: 'STALE' } });
          await this.audit(tx, tenantId, operatorId, 'AUTH_A2_BACKFILL_STALE',
            { sourceRevision: tenant.authorizationRevision.toString() });
          return { done: true, status: 'STALE' as const };
        }
        if (tenant.authorizationBackfillStatus === 'NOT_STARTED') {
          await tx.tenant.update({ where: { id: tenantId }, data: {
            authorizationBackfillStatus: 'IN_PROGRESS', authorizationBackfillCursor: null,
            authorizationBackfillSourceDigest: source.hash,
            authorizationBackfillSourceRevision: tenant.authorizationRevision,
            authorizationMappingDigest: null, authorizationVerifiedDigest: null,
            authorizationVerifiedRevision: null,
          } });
          await this.audit(tx, tenantId, operatorId, 'AUTH_A2_BACKFILL_STARTED',
            { sourceDigest: source.hash, sourceRevision: tenant.authorizationRevision.toString(),
              bindings: source.rows.bindings.length, grants: source.rows.grants.length });
        }

        // Existing rows are the source of truth. A2 maps only current known
        // keys to a transitional shadow scope; it never creates new grants.
        const unmappedGrants = await tx.rolePermission.findMany({ where: { tenantId, scopeMode: null },
          select: { id: true, permission: { select: { key: true } } } });
        for (const grant of unmappedGrants) {
          await tx.rolePermission.update({ where: { id: grant.id }, data: {
            scopeMode: knownKeys.has(grant.permission.key) ? 'FACTORY_ALL' : 'UNKNOWN',
          } });
        }

        const batch = await tx.userRole.findMany({
          where: { tenantId, ...(tenant.authorizationBackfillCursor ? { id: { gt: tenant.authorizationBackfillCursor } } : {}) },
          orderBy: { id: 'asc' }, take: batchSize + 1,
          select: { id: true, userId: true, scopeKind: true,
            role: { select: { name: true, deletedAt: true, systemKey: true } },
            user: { select: { status: true, deletedAt: true, credential: { select: { id: true } } } },
          },
        });
        const selected = batch.slice(0, batchSize);
        for (const binding of selected) {
          if (binding.scopeKind !== null) continue; // preserve explicit reconciliation
          const access = source.rows.memberships.filter((row) => row.userId === binding.userId);
          let scopeKind: 'UNKNOWN' | 'TENANT_ADMIN' | 'FACTORY' | 'LEGACY_FACTORIES' = 'UNKNOWN';
          let factoryId: string | null = null;
          if (binding.role.systemKey === 'OWNER' && binding.user.credential &&
              binding.user.status === 'ACTIVE' && !binding.user.deletedAt && !binding.role.deletedAt) {
            scopeKind = 'TENANT_ADMIN';
          } else if (binding.role.name !== 'Owner' && !binding.role.deletedAt && access.length === 1) {
            scopeKind = 'FACTORY'; factoryId = access[0].factoryId;
          } else if (binding.role.name !== 'Owner' && !binding.role.deletedAt && access.length > 1) {
            scopeKind = 'LEGACY_FACTORIES';
          }
          await tx.userRole.update({ where: { id: binding.id }, data: { scopeKind, factoryId } });
        }
        const cursor = selected.at(-1)?.id ?? tenant.authorizationBackfillCursor;
        const done = batch.length <= batchSize;
        // Scope writes now advance the same tenant revision as other policy
        // sources. Keep this chunk's checkpoint at the revision actually
        // committed by its trigger writes; concurrent source writers still
        // serialize on the Tenant row and invalidate it after this commit.
        const checkpoint = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId },
          select: { authorizationRevision: true } });
        await tx.tenant.update({ where: { id: tenantId }, data: {
          authorizationBackfillCursor: cursor,
          authorizationBackfillStatus: done ? 'COMPLETE' : 'IN_PROGRESS',
          authorizationBackfillSourceRevision: checkpoint.authorizationRevision,
        } });
        await this.audit(tx, tenantId, operatorId, 'AUTH_A2_BACKFILL_CHUNK', {
          cursor: cursor ?? '', rows: selected.length, complete: done,
          sourceDigest: source.hash, sourceRevision: checkpoint.authorizationRevision.toString(),
        });
        return { done, status: done ? 'COMPLETE' as const : 'IN_PROGRESS' as const };
      }, { timeout: 30_000 });
      chunks++;
      if (result.done) return { ...result, chunks };
    }
    return { done: false, status: 'IN_PROGRESS' as const, chunks };
  }

  async verify(tenantId: string, operatorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const tenant = await this.lockTenant(tx, tenantId);
      await this.assertOperator(tx, operatorId);
      if (!['COMPLETE', 'VERIFIED', 'REQUIRES_RECONCILIATION'].includes(tenant.authorizationBackfillStatus)) {
        throw new ConflictException('A2 backfill is not complete.');
      }
      const source = await this.source(tx, tenantId);
      if (source.hash !== tenant.authorizationBackfillSourceDigest ||
          tenant.authorizationBackfillSourceRevision !== tenant.authorizationRevision) {
        await tx.tenant.update({ where: { id: tenantId }, data: {
          authorizationBackfillStatus: 'STALE', authorizationVerifiedDigest: null, authorizationVerifiedRevision: null,
        } });
        return { status: 'STALE' as const, unknown: -1 };
      }
      const [bindings, grants, roles, memberships] = await Promise.all([
        tx.userRole.findMany({ where: { tenantId }, select: { scopeKind: true, factoryId: true, userId: true,
          role: { select: { systemKey: true } }, user: { select: { credential: { select: { id: true } }, status: true, deletedAt: true } } } }),
        tx.rolePermission.findMany({ where: { tenantId }, select: { scopeMode: true } }),
        tx.role.findMany({ where: { tenantId, name: 'Owner', deletedAt: null }, select: { systemKey: true } }),
        tx.userFactoryAccess.findMany({ where: { tenantId }, select: { userId: true, factoryId: true } }),
      ]);
      const membershipSet = new Set(memberships.map((row) => `${row.userId}:${row.factoryId}`));
      let unknown = grants.filter((row) => row.scopeMode === null || row.scopeMode === 'UNKNOWN').length;
      unknown += roles.filter((row) => row.systemKey !== 'OWNER').length;
      for (const row of bindings) {
        if (!row.scopeKind || row.scopeKind === 'UNKNOWN') unknown++;
        else if (row.scopeKind === 'FACTORY' && (!row.factoryId || !membershipSet.has(`${row.userId}:${row.factoryId}`))) unknown++;
        else if (row.scopeKind === 'LEGACY_FACTORIES' && !memberships.some((access) => access.userId === row.userId)) unknown++;
        else if (row.scopeKind === 'TENANT_ADMIN' && (row.role.systemKey !== 'OWNER' ||
          !row.user.credential || row.user.status !== 'ACTIVE' || row.user.deletedAt)) unknown++;
      }
      const mappingHash = await this.mapping(tx, tenantId);
      const verifiedHash = unknown === 0
        ? digest({ version: 2, source: source.hash, mapping: mappingHash, revision: tenant.authorizationRevision.toString() })
        : null;
      await tx.tenant.update({ where: { id: tenantId }, data: {
        authorizationMappingDigest: mappingHash,
        authorizationVerifiedDigest: verifiedHash,
        authorizationVerifiedRevision: verifiedHash ? tenant.authorizationRevision : null,
        authorizationBackfillStatus: verifiedHash ? 'VERIFIED' : 'REQUIRES_RECONCILIATION',
      } });
      await this.audit(tx, tenantId, operatorId, 'AUTH_A2_BACKFILL_VERIFIED', {
        sourceDigest: source.hash, mappingDigest: mappingHash, verifiedDigest: verifiedHash ?? '',
        unknown, bindings: bindings.length, grants: grants.length,
      });
      return { status: verifiedHash ? 'VERIFIED' as const : 'REQUIRES_RECONCILIATION' as const,
        unknown, sourceDigest: source.hash, mappingDigest: mappingHash, verifiedDigest: verifiedHash };
    }, { timeout: 30_000 });
  }

  /** Explicit, reviewed recovery of a historical Owner identity. A role name
   * alone, or a stale source digest, can never mint the protected system key. */
  async reconcileOwner(tenantId: string, roleId: string, reviewedSourceDigest: string, operatorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const tenant = await this.lockTenant(tx, tenantId);
      await this.assertOperator(tx, operatorId);
      if (tenant.authorizationMode !== 'LEGACY') throw new ConflictException('Owner reconciliation requires LEGACY mode.');
      const source = await this.source(tx, tenantId);
      if (source.hash !== reviewedSourceDigest) throw new ConflictException('Reviewed source snapshot changed.');
      const role = await tx.role.findFirst({ where: { id: roleId, tenantId, name: 'Owner', deletedAt: null },
        select: { id: true, systemKey: true } });
      if (!role) throw new ConflictException('Reviewed Owner role is unavailable.');
      const assignments = await tx.userRole.findMany({ where: { tenantId, roleId },
        select: { id: true, userId: true, scopeKind: true,
          user: { select: { status: true, deletedAt: true, credential: { select: { id: true } } } } } });
      const audited = await tx.platformAuditLog.findMany({ where: {
        tenantId, action: { in: ['TENANT_OWNER_CREATED', 'USER_ROLE_ASSIGNED'] },
        entityId: { in: assignments.map((row) => row.userId) },
      }, select: { action: true, entityId: true, platformAdminId: true, entityType: true,
        factoryId: true, metadata: true } });
      const evidenced = assignments.filter((row) => row.user.status === 'ACTIVE' && !row.user.deletedAt &&
        !!row.user.credential &&
        audited.some((created) => created.entityId === row.userId && created.platformAdminId &&
          created.entityType === 'User' && created.action === 'TENANT_OWNER_CREATED' &&
          audited.some((assigned) => assigned.entityId === row.userId &&
            assigned.platformAdminId === created.platformAdminId &&
            assigned.factoryId === created.factoryId &&
            assigned.entityType === 'UserRole' && assigned.action === 'USER_ROLE_ASSIGNED' &&
            typeof assigned.metadata === 'object' && assigned.metadata !== null &&
            !Array.isArray(assigned.metadata) && assigned.metadata.role === 'Owner')));
      if (evidenced.length === 0 || assignments.some((row) => row.scopeKind && !['UNKNOWN', 'TENANT_ADMIN'].includes(row.scopeKind))) {
        throw new ConflictException('Owner identity needs separate reconciliation evidence.');
      }
      const another = await tx.role.findFirst({ where: { tenantId, systemKey: 'OWNER', id: { not: roleId } } });
      if (another) throw new ConflictException('Protected Owner identity already exists.');
      if (!role.systemKey) await tx.role.update({ where: { id: roleId }, data: { systemKey: 'OWNER' } });
      for (const assignment of evidenced) {
        if (assignment.scopeKind !== 'TENANT_ADMIN') {
          await tx.userRole.update({ where: { id: assignment.id }, data: { scopeKind: 'TENANT_ADMIN', factoryId: null } });
        }
      }
      await tx.tenant.update({ where: { id: tenantId }, data: {
        authorizationBackfillStatus: 'NOT_STARTED', authorizationBackfillCursor: null,
        authorizationBackfillSourceDigest: null, authorizationBackfillSourceRevision: null,
        authorizationMappingDigest: null, authorizationVerifiedDigest: null, authorizationVerifiedRevision: null,
      } });
      await this.audit(tx, tenantId, operatorId, 'AUTH_A2_OWNER_RECONCILED', {
        roleId, sourceDigest: source.hash, evidencedAssignments: evidenced.length,
      });
      return { roleId, evidencedAssignments: evidenced.length };
    }, { timeout: 30_000 });
  }

  async activateShadow(tenantId: string, operatorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const tenant = await this.lockTenant(tx, tenantId);
      await this.assertOperator(tx, operatorId);
      if (!['LEGACY', 'SHADOW'].includes(tenant.authorizationMode) ||
          tenant.authorizationBackfillStatus !== 'VERIFIED' ||
          !tenant.authorizationVerifiedDigest || tenant.authorizationVerifiedRevision !== tenant.authorizationRevision) {
        throw new ConflictException('A2 mapping is not verified at the current revision.');
      }
      const source = await this.source(tx, tenantId);
      const mappingHash = await this.mapping(tx, tenantId);
      const expected = digest({ version: 2, source: source.hash, mapping: mappingHash,
        revision: tenant.authorizationRevision.toString() });
      if (expected !== tenant.authorizationVerifiedDigest) throw new ConflictException('A2 verification digest changed.');
      if (tenant.authorizationMode === 'SHADOW') return { mode: 'SHADOW' as const, changed: false };
      await tx.$queryRaw`SELECT set_config('paypoq.a2_mode_change', 'reviewed', true)`;
      await this.audit(tx, tenantId, operatorId, 'AUTH_A2_SHADOW_ACTIVATED', {
        verifiedDigest: expected, revision: tenant.authorizationRevision.toString(),
      });
      await tx.tenant.update({ where: { id: tenantId }, data: { authorizationMode: 'SHADOW' } });
      return { mode: 'SHADOW' as const, changed: true };
    }, { timeout: 30_000 });
  }

  /** Recovery is explicit and audited. SHADOW never owns the live decision. */
  async deactivateShadow(tenantId: string, operatorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const tenant = await this.lockTenant(tx, tenantId);
      await this.assertOperator(tx, operatorId);
      if (tenant.authorizationMode === 'LEGACY') return { mode: 'LEGACY' as const, changed: false };
      if (tenant.authorizationMode !== 'SHADOW') throw new ConflictException('Unsupported authorization mode.');
      await tx.tenant.update({ where: { id: tenantId }, data: { authorizationMode: 'LEGACY' } });
      await this.audit(tx, tenantId, operatorId, 'AUTH_A2_SHADOW_DEACTIVATED', {
        previousRevision: tenant.authorizationRevision.toString(),
        previousStatus: tenant.authorizationBackfillStatus,
      });
      return { mode: 'LEGACY' as const, changed: true };
    }, { timeout: 30_000 });
  }

  /** A changed legacy authority snapshot cannot resume an old cursor. Reset
   * only the checkpoint; explicit mappings are retained for review. */
  async restartStale(tenantId: string, operatorId: string, reviewedSourceDigest: string) {
    return this.prisma.$transaction(async (tx) => {
      const tenant = await this.lockTenant(tx, tenantId);
      await this.assertOperator(tx, operatorId);
      if (tenant.authorizationMode !== 'LEGACY' || tenant.authorizationBackfillStatus !== 'STALE') {
        throw new ConflictException('Only a stale LEGACY backfill may restart.');
      }
      const source = await this.source(tx, tenantId);
      if (source.hash !== reviewedSourceDigest) throw new ConflictException('Reviewed authorization source changed.');
      await tx.tenant.update({ where: { id: tenantId }, data: {
        authorizationBackfillStatus: 'NOT_STARTED', authorizationBackfillCursor: null,
        authorizationBackfillSourceDigest: null, authorizationBackfillSourceRevision: null,
        authorizationMappingDigest: null, authorizationVerifiedDigest: null, authorizationVerifiedRevision: null,
      } });
      await this.audit(tx, tenantId, operatorId, 'AUTH_A2_BACKFILL_RESTARTED', {
        sourceDigest: source.hash, revision: tenant.authorizationRevision.toString(),
      });
      return { status: 'NOT_STARTED' as const, sourceDigest: source.hash };
    }, { timeout: 30_000 });
  }
}
