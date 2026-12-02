-- G0: one revision event per changed authorization row. The original A2
-- triggers covered legacy columns only; target scope columns and selections
-- could otherwise commit without invalidating a verified policy.
CREATE OR REPLACE FUNCTION "auth_a2_source_changed"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_tenant text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    CASE TG_TABLE_NAME
      WHEN 'Role' THEN
        IF OLD."tenantId" IS NOT DISTINCT FROM NEW."tenantId" AND
           OLD."name" IS NOT DISTINCT FROM NEW."name" AND
           OLD."deletedAt" IS NOT DISTINCT FROM NEW."deletedAt" AND
           OLD."systemKey" IS NOT DISTINCT FROM NEW."systemKey" AND
           OLD."delegable" IS NOT DISTINCT FROM NEW."delegable" THEN RETURN NULL; END IF;
      WHEN 'RolePermission' THEN
        IF OLD."tenantId" IS NOT DISTINCT FROM NEW."tenantId" AND
           OLD."roleId" IS NOT DISTINCT FROM NEW."roleId" AND
           OLD."permissionId" IS NOT DISTINCT FROM NEW."permissionId" AND
           OLD."scopeMode" IS NOT DISTINCT FROM NEW."scopeMode" THEN RETURN NULL; END IF;
      WHEN 'UserRole' THEN
        IF OLD."tenantId" IS NOT DISTINCT FROM NEW."tenantId" AND
           OLD."userId" IS NOT DISTINCT FROM NEW."userId" AND
           OLD."roleId" IS NOT DISTINCT FROM NEW."roleId" AND
           OLD."scopeKind" IS NOT DISTINCT FROM NEW."scopeKind" AND
           OLD."factoryId" IS NOT DISTINCT FROM NEW."factoryId" THEN RETURN NULL; END IF;
      WHEN 'RoleBindingStageScope' THEN
        IF OLD."tenantId" IS NOT DISTINCT FROM NEW."tenantId" AND
           OLD."factoryId" IS NOT DISTINCT FROM NEW."factoryId" AND
           OLD."bindingId" IS NOT DISTINCT FROM NEW."bindingId" AND
           OLD."stageId" IS NOT DISTINCT FROM NEW."stageId" THEN RETURN NULL; END IF;
      WHEN 'RoleBindingWarehouseScope' THEN
        IF OLD."tenantId" IS NOT DISTINCT FROM NEW."tenantId" AND
           OLD."factoryId" IS NOT DISTINCT FROM NEW."factoryId" AND
           OLD."bindingId" IS NOT DISTINCT FROM NEW."bindingId" AND
           OLD."warehouseId" IS NOT DISTINCT FROM NEW."warehouseId" THEN RETURN NULL; END IF;
      WHEN 'UserFactoryAccess' THEN
        IF OLD."tenantId" IS NOT DISTINCT FROM NEW."tenantId" AND
           OLD."userId" IS NOT DISTINCT FROM NEW."userId" AND
           OLD."factoryId" IS NOT DISTINCT FROM NEW."factoryId" THEN RETURN NULL; END IF;
      WHEN 'User' THEN
        IF OLD."tenantId" IS NOT DISTINCT FROM NEW."tenantId" AND
           OLD."status" IS NOT DISTINCT FROM NEW."status" AND
           OLD."deletedAt" IS NOT DISTINCT FROM NEW."deletedAt" AND
           OLD."employeeId" IS NOT DISTINCT FROM NEW."employeeId" THEN RETURN NULL; END IF;
      WHEN 'UserCredential' THEN
        IF OLD."tenantId" IS NOT DISTINCT FROM NEW."tenantId" AND
           OLD."userId" IS NOT DISTINCT FROM NEW."userId" THEN RETURN NULL; END IF;
      WHEN 'Factory' THEN
        IF OLD."tenantId" IS NOT DISTINCT FROM NEW."tenantId" AND
           OLD."deletedAt" IS NOT DISTINCT FROM NEW."deletedAt" THEN RETURN NULL; END IF;
    END CASE;
  END IF;

  IF TG_OP = 'DELETE' THEN source_tenant := OLD."tenantId";
  ELSE source_tenant := NEW."tenantId";
  END IF;

  UPDATE "Tenant"
  SET "authorizationRevision" = "authorizationRevision" + 1,
      "authorizationMappingDigest" = NULL,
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
        "authorizationMappingDigest" = NULL,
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

-- Replace, rather than add to, each original trigger. A single UPDATE that
-- changes both the old action and new scope must increment only once.
DROP TRIGGER "auth_a2_role_source" ON "Role";
CREATE TRIGGER "auth_a2_role_source" AFTER INSERT OR DELETE OR UPDATE OF
  "tenantId", "name", "deletedAt", "systemKey", "delegable"
  ON "Role" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
DROP TRIGGER "auth_a2_grant_source" ON "RolePermission";
CREATE TRIGGER "auth_a2_grant_source" AFTER INSERT OR DELETE OR UPDATE OF
  "tenantId", "roleId", "permissionId", "scopeMode"
  ON "RolePermission" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
DROP TRIGGER "auth_a2_binding_source" ON "UserRole";
CREATE TRIGGER "auth_a2_binding_source" AFTER INSERT OR DELETE OR UPDATE OF
  "tenantId", "userId", "roleId", "scopeKind", "factoryId"
  ON "UserRole" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
DROP TRIGGER "auth_a2_membership_source" ON "UserFactoryAccess";
CREATE TRIGGER "auth_a2_membership_source" AFTER INSERT OR DELETE OR UPDATE OF
  "tenantId", "userId", "factoryId"
  ON "UserFactoryAccess" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
DROP TRIGGER "auth_a2_user_status_source" ON "User";
CREATE TRIGGER "auth_a2_user_status_source" AFTER UPDATE OF
  "tenantId", "status", "deletedAt", "employeeId"
  ON "User" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();

CREATE TRIGGER "auth_g0_stage_scope_source" AFTER INSERT OR DELETE OR UPDATE OF
  "tenantId", "factoryId", "bindingId", "stageId"
  ON "RoleBindingStageScope" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
CREATE TRIGGER "auth_g0_warehouse_scope_source" AFTER INSERT OR DELETE OR UPDATE OF
  "tenantId", "factoryId", "bindingId", "warehouseId"
  ON "RoleBindingWarehouseScope" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();
CREATE TRIGGER "auth_g0_factory_lifecycle_source" AFTER UPDATE OF "tenantId", "deletedAt"
  ON "Factory" FOR EACH ROW EXECUTE FUNCTION "auth_a2_source_changed"();

-- Permission keys are an additive global catalogue. Renaming a key would
-- silently change every tenant's effective actions without a tenant source row.
CREATE FUNCTION "auth_g0_permission_key_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."key" IS DISTINCT FROM NEW."key" THEN
    RAISE EXCEPTION 'Permission keys are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "auth_g0_permission_key_immutable" BEFORE UPDATE OF "key"
  ON "Permission" FOR EACH ROW EXECUTE FUNCTION "auth_g0_permission_key_immutable"();

-- PostgreSQL TRUNCATE skips row triggers. A standalone source-table TRUNCATE
-- must not leave a surviving tenant with a current verification. Full local
-- demo resets also truncate Tenant, in which case this update reaches no rows.
CREATE FUNCTION "auth_g0_source_truncated"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Tenant"
  SET "authorizationRevision" = "authorizationRevision" + 1,
      "authorizationMappingDigest" = NULL,
      "authorizationVerifiedDigest" = NULL,
      "authorizationVerifiedRevision" = NULL,
      "authorizationBackfillStatus" = CASE
        WHEN "authorizationBackfillStatus" IN ('IN_PROGRESS', 'COMPLETE', 'VERIFIED')
          THEN 'STALE'::"AuthorizationBackfillStatus"
        ELSE "authorizationBackfillStatus"
      END;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "auth_g0_role_truncated" AFTER TRUNCATE ON "Role"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
CREATE TRIGGER "auth_g0_grant_truncated" AFTER TRUNCATE ON "RolePermission"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
CREATE TRIGGER "auth_g0_binding_truncated" AFTER TRUNCATE ON "UserRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
CREATE TRIGGER "auth_g0_membership_truncated" AFTER TRUNCATE ON "UserFactoryAccess"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
CREATE TRIGGER "auth_g0_stage_scope_truncated" AFTER TRUNCATE ON "RoleBindingStageScope"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
CREATE TRIGGER "auth_g0_warehouse_scope_truncated" AFTER TRUNCATE ON "RoleBindingWarehouseScope"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
CREATE TRIGGER "auth_g0_user_truncated" AFTER TRUNCATE ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
CREATE TRIGGER "auth_g0_credential_truncated" AFTER TRUNCATE ON "UserCredential"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
CREATE TRIGGER "auth_g0_factory_truncated" AFTER TRUNCATE ON "Factory"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
CREATE TRIGGER "auth_g0_catalog_truncated" AFTER TRUNCATE ON "Permission"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_g0_source_truncated"();
