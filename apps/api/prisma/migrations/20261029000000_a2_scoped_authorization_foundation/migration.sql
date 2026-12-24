-- CreateEnum
CREATE TYPE "AuthorizationMode" AS ENUM ('LEGACY', 'SHADOW', 'ENFORCED');

-- CreateEnum
CREATE TYPE "AuthorizationBackfillStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETE', 'VERIFIED', 'STALE', 'REQUIRES_RECONCILIATION');

-- CreateEnum
CREATE TYPE "BindingScopeKind" AS ENUM ('UNKNOWN', 'LEGACY_FACTORIES', 'FACTORY', 'TENANT_ADMIN');

-- CreateEnum
CREATE TYPE "GrantScopeMode" AS ENUM ('UNKNOWN', 'FACTORY_ALL', 'STAGE_SELECTED', 'WAREHOUSE_SELECTED', 'SELF', 'ASSIGNED', 'TENANT_ADMIN');

-- CreateEnum
CREATE TYPE "RoleSystemKey" AS ENUM ('OWNER');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "authorizationBackfillCursor" TEXT,
ADD COLUMN     "authorizationBackfillSourceDigest" TEXT,
ADD COLUMN     "authorizationBackfillSourceRevision" BIGINT,
ADD COLUMN     "authorizationBackfillStatus" "AuthorizationBackfillStatus" NOT NULL DEFAULT 'NOT_STARTED',
ADD COLUMN     "authorizationMappingDigest" TEXT,
ADD COLUMN     "authorizationMode" "AuthorizationMode" NOT NULL DEFAULT 'LEGACY',
ADD COLUMN     "authorizationRevision" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "authorizationVerifiedDigest" TEXT,
ADD COLUMN     "authorizationVerifiedRevision" BIGINT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Role" ADD COLUMN     "delegable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "revision" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "systemKey" "RoleSystemKey";

-- AlterTable
ALTER TABLE "RolePermission" ADD COLUMN     "scopeMode" "GrantScopeMode";

-- AlterTable
ALTER TABLE "UserRole" ADD COLUMN     "factoryId" TEXT,
ADD COLUMN     "revision" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "scopeKind" "BindingScopeKind";

-- CreateTable
CREATE TABLE "RoleBindingStageScope" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "factoryId" TEXT NOT NULL,
    "bindingId" TEXT NOT NULL,
    "stageId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoleBindingStageScope_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoleBindingWarehouseScope" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "factoryId" TEXT NOT NULL,
    "bindingId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoleBindingWarehouseScope_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RoleBindingStageScope_tenantId_factoryId_bindingId_idx" ON "RoleBindingStageScope"("tenantId", "factoryId", "bindingId");

-- CreateIndex
CREATE UNIQUE INDEX "RoleBindingStageScope_bindingId_stageId_key" ON "RoleBindingStageScope"("bindingId", "stageId");

-- CreateIndex
CREATE INDEX "RoleBindingWarehouseScope_tenantId_factoryId_bindingId_idx" ON "RoleBindingWarehouseScope"("tenantId", "factoryId", "bindingId");

-- CreateIndex
CREATE UNIQUE INDEX "RoleBindingWarehouseScope_bindingId_warehouseId_key" ON "RoleBindingWarehouseScope"("bindingId", "warehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "Role_tenantId_systemKey_key" ON "Role"("tenantId", "systemKey");

-- CreateIndex
CREATE INDEX "UserRole_tenantId_factoryId_userId_idx" ON "UserRole"("tenantId", "factoryId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "UserRole_id_tenantId_factoryId_key" ON "UserRole"("id", "tenantId", "factoryId");

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_factoryId_tenantId_fkey" FOREIGN KEY ("factoryId", "tenantId") REFERENCES "Factory"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoleBindingStageScope" ADD CONSTRAINT "RoleBindingStageScope_bindingId_tenantId_factoryId_fkey" FOREIGN KEY ("bindingId", "tenantId", "factoryId") REFERENCES "UserRole"("id", "tenantId", "factoryId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoleBindingStageScope" ADD CONSTRAINT "RoleBindingStageScope_stageId_tenantId_factoryId_fkey" FOREIGN KEY ("stageId", "tenantId", "factoryId") REFERENCES "ProductionStage"("id", "tenantId", "factoryId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoleBindingWarehouseScope" ADD CONSTRAINT "RoleBindingWarehouseScope_bindingId_tenantId_factoryId_fkey" FOREIGN KEY ("bindingId", "tenantId", "factoryId") REFERENCES "UserRole"("id", "tenantId", "factoryId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoleBindingWarehouseScope" ADD CONSTRAINT "RoleBindingWarehouseScope_warehouseId_tenantId_factoryId_fkey" FOREIGN KEY ("warehouseId", "tenantId", "factoryId") REFERENCES "Warehouse"("id", "tenantId", "factoryId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A2 is an expand migration. The old UserRole identity and unique key remain;
-- NULL means unmapped, never factory-wide authority. Only a later reviewed
-- migration may make scoped fields mandatory or relax the legacy unique key.
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_a2_scope_shape_check" CHECK (
  ("scopeKind" IS NULL AND "factoryId" IS NULL)
  OR ("scopeKind" IN ('UNKNOWN', 'LEGACY_FACTORIES', 'TENANT_ADMIN') AND "factoryId" IS NULL)
  OR ("scopeKind" = 'FACTORY' AND "factoryId" IS NOT NULL)
);

CREATE UNIQUE INDEX "UserRole_a2_one_tenant_admin_per_user"
  ON "UserRole" ("tenantId", "userId") WHERE "scopeKind" = 'TENANT_ADMIN';

ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_a2_no_enforced_mode" CHECK ("authorizationMode" <> 'ENFORCED');
ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_a2_revision_nonnegative" CHECK ("authorizationRevision" >= 0);

-- Every legacy authority-source mutation increments the tenant revision and
-- invalidates a completed/active verification. Mapping-only A2 column updates
-- deliberately do not fire these triggers. Backfill takes Tenant FOR UPDATE
-- first and never locks source rows, so an in-flight legacy writer either
-- precedes the snapshot or invalidates it immediately after the checkpoint.
CREATE FUNCTION "auth_a2_source_changed"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_tenant text;
BEGIN
  IF TG_OP = 'DELETE' THEN source_tenant := OLD."tenantId";
  ELSE source_tenant := NEW."tenantId";
  END IF;

  UPDATE "Tenant"
  SET "authorizationRevision" = "authorizationRevision" + 1,
      "authorizationVerifiedDigest" = NULL,
      "authorizationVerifiedRevision" = NULL,
      "authorizationBackfillStatus" = CASE
        WHEN "authorizationBackfillStatus" IN ('IN_PROGRESS', 'COMPLETE', 'VERIFIED')
          THEN 'STALE'::"AuthorizationBackfillStatus"
        ELSE "authorizationBackfillStatus"
      END
  WHERE "id" = source_tenant;
  IF TG_OP = 'UPDATE' AND OLD."tenantId" IS DISTINCT FROM NEW."tenantId" THEN
    UPDATE "Tenant"
    SET "authorizationRevision" = "authorizationRevision" + 1,
        "authorizationVerifiedDigest" = NULL,
        "authorizationVerifiedRevision" = NULL,
        "authorizationBackfillStatus" = CASE
          WHEN "authorizationBackfillStatus" IN ('IN_PROGRESS', 'COMPLETE', 'VERIFIED')
            THEN 'STALE'::"AuthorizationBackfillStatus"
          ELSE "authorizationBackfillStatus"
        END
    WHERE "id" = OLD."tenantId";
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "auth_a2_role_source" AFTER INSERT OR DELETE OR UPDATE OF "tenantId", "name", "deletedAt"
  ON "Role" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
CREATE TRIGGER "auth_a2_grant_source" AFTER INSERT OR DELETE OR UPDATE OF "tenantId", "roleId", "permissionId"
  ON "RolePermission" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
CREATE TRIGGER "auth_a2_binding_source" AFTER INSERT OR DELETE OR UPDATE OF "tenantId", "userId", "roleId"
  ON "UserRole" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
CREATE TRIGGER "auth_a2_membership_source" AFTER INSERT OR DELETE OR UPDATE OF "tenantId", "userId", "factoryId"
  ON "UserFactoryAccess" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
CREATE TRIGGER "auth_a2_user_status_source" AFTER UPDATE OF "tenantId", "status", "deletedAt"
  ON "User" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
CREATE TRIGGER "auth_a2_credential_source" AFTER INSERT OR DELETE OR UPDATE OF "tenantId", "userId"
  ON "UserCredential" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();

-- SHADOW activation is operator-only and requires a verified mapping at the
-- current authority revision. ENFORCED remains blocked by the CHECK above.
CREATE FUNCTION "auth_a2_guard_mode_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."authorizationMode" = 'SHADOW' AND OLD."authorizationMode" IS DISTINCT FROM NEW."authorizationMode" THEN
    IF current_setting('paypoq.a2_mode_change', true) IS DISTINCT FROM 'reviewed'
       OR NEW."authorizationBackfillStatus" <> 'VERIFIED'
       OR NEW."authorizationVerifiedDigest" IS NULL
       OR NEW."authorizationVerifiedRevision" IS DISTINCT FROM NEW."authorizationRevision" THEN
      RAISE EXCEPTION 'A2 shadow activation requires reviewed, current verification'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "auth_a2_mode_guard" BEFORE UPDATE OF "authorizationMode"
  ON "Tenant" FOR EACH ROW EXECUTE FUNCTION "auth_a2_guard_mode_change"();

-- Bounded aggregate telemetry: no user IDs, salaries, prices or request
-- payloads are stored. One row per tenant, static operation and classification.
CREATE TYPE "ShadowClassification" AS ENUM (
  'MATCH_ALLOWED', 'MATCH_DENIED', 'TARGET_BROADER', 'TARGET_STRICTER',
  'UNKNOWN_MAPPING', 'UNSUPPORTED_OPERATION', 'SHADOW_ERROR'
);
CREATE TABLE "AuthorizationShadowStat" (
  "tenantId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "classification" "ShadowClassification" NOT NULL,
  "observations" BIGINT NOT NULL DEFAULT 0,
  "totalLatencyMs" BIGINT NOT NULL DEFAULT 0,
  "totalQueryCount" BIGINT NOT NULL DEFAULT 0,
  "lastErrorClass" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AuthorizationShadowStat_pkey" PRIMARY KEY ("tenantId", "operationId", "classification")
);
CREATE INDEX "AuthorizationShadowStat_tenantId_classification_idx" ON "AuthorizationShadowStat"("tenantId", "classification");
ALTER TABLE "AuthorizationShadowStat" ADD CONSTRAINT "AuthorizationShadowStat_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
