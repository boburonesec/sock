-- Run only against an isolated, fully migrated A2 disposable database.
-- Every fixture and attempted mutation is rolled back, including on rerun.
BEGIN;
INSERT INTO "Tenant" ("id", "name", "updatedAt") VALUES
  ('a2-pg-tenant-a', 'A2 PG A', now()), ('a2-pg-tenant-b', 'A2 PG B', now());
INSERT INTO "Factory" ("id", "tenantId", "name", "updatedAt") VALUES
  ('a2-pg-factory-a', 'a2-pg-tenant-a', 'A', now()),
  ('a2-pg-factory-b', 'a2-pg-tenant-a', 'B', now()),
  ('a2-pg-factory-other', 'a2-pg-tenant-b', 'Other', now());
INSERT INTO "User" ("id", "tenantId", "name", "email", "updatedAt") VALUES
  ('a2-pg-user-a', 'a2-pg-tenant-a', 'A2', 'a2@example.test', now());
INSERT INTO "Role" ("id", "tenantId", "name", "updatedAt") VALUES
  ('a2-pg-role-a', 'a2-pg-tenant-a', 'Manager', now()),
  ('a2-pg-role-owner', 'a2-pg-tenant-a', 'Owner', now()),
  ('a2-pg-role-other', 'a2-pg-tenant-b', 'Manager', now());
INSERT INTO "Permission" ("id", "key", "name", "updatedAt") VALUES
  ('a2-pg-permission', 'a2.pg.view', 'A2 PG', now());
INSERT INTO "RolePermission" ("id", "tenantId", "roleId", "permissionId", "updatedAt") VALUES
  ('a2-pg-grant', 'a2-pg-tenant-a', 'a2-pg-role-a', 'a2-pg-permission', now());
INSERT INTO "UserFactoryAccess" ("id", "tenantId", "userId", "factoryId", "updatedAt") VALUES
  ('a2-pg-access', 'a2-pg-tenant-a', 'a2-pg-user-a', 'a2-pg-factory-a', now());
INSERT INTO "UserRole" ("id", "tenantId", "userId", "roleId", "scopeKind", "factoryId", "updatedAt") VALUES
  ('a2-pg-binding', 'a2-pg-tenant-a', 'a2-pg-user-a', 'a2-pg-role-a', 'FACTORY', 'a2-pg-factory-a', now());
INSERT INTO "Warehouse" ("id", "tenantId", "factoryId", "name", "updatedAt") VALUES
  ('a2-pg-warehouse-b', 'a2-pg-tenant-a', 'a2-pg-factory-b', 'B', now());
INSERT INTO "ProductionStage" ("id", "tenantId", "factoryId", "name", "sortOrder", "updatedAt") VALUES
  ('a2-pg-stage-b', 'a2-pg-tenant-a', 'a2-pg-factory-b', 'B', 1, now());

DO $$ DECLARE old_a bigint; old_b bigint; BEGIN
  IF EXISTS (SELECT 1 FROM "Role" WHERE "id"='a2-pg-role-owner' AND "systemKey" IS NOT NULL) THEN
    RAISE EXCEPTION 'A2-06 Owner display name acquired protected identity';
  END IF;
  IF EXISTS (SELECT 1 FROM "RolePermission" WHERE "id"='a2-pg-grant' AND "scopeMode" IS NOT NULL) THEN
    RAISE EXCEPTION 'A2-05 NULL grant scope changed during expand';
  END IF;
  IF EXISTS (SELECT 1 FROM "UserRole" WHERE "id"='a2-pg-binding' AND "scopeKind" <> 'FACTORY') THEN
    RAISE EXCEPTION 'A2-01 binding changed during expand';
  END IF;

  BEGIN
    INSERT INTO "UserRole" ("id", "tenantId", "userId", "roleId", "scopeKind", "factoryId", "updatedAt")
      VALUES ('a2-pg-foreign', 'a2-pg-tenant-a', 'a2-pg-user-a', 'a2-pg-role-other', 'FACTORY', 'a2-pg-factory-a', now());
    RAISE EXCEPTION 'A2-04 cross-tenant role was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  BEGIN
    INSERT INTO "RoleBindingWarehouseScope" ("id", "tenantId", "factoryId", "bindingId", "warehouseId")
      VALUES ('a2-pg-scope-w', 'a2-pg-tenant-a', 'a2-pg-factory-a', 'a2-pg-binding', 'a2-pg-warehouse-b');
    RAISE EXCEPTION 'A2-04 cross-factory warehouse scope was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  BEGIN
    INSERT INTO "RoleBindingStageScope" ("id", "tenantId", "factoryId", "bindingId", "stageId")
      VALUES ('a2-pg-scope-s', 'a2-pg-tenant-a', 'a2-pg-factory-a', 'a2-pg-binding', 'a2-pg-stage-b');
    RAISE EXCEPTION 'A2-04 cross-factory stage scope was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  BEGIN
    UPDATE "UserRole" SET "scopeKind"='FACTORY', "factoryId"=NULL WHERE "id"='a2-pg-binding';
    RAISE EXCEPTION 'A2-05 invalid null factory accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO "UserRole" ("id", "tenantId", "userId", "roleId", "scopeKind", "updatedAt")
      VALUES ('a2-pg-admin-1', 'a2-pg-tenant-a', 'a2-pg-user-a', 'a2-pg-role-owner', 'TENANT_ADMIN', now());
    INSERT INTO "UserRole" ("id", "tenantId", "userId", "roleId", "scopeKind", "updatedAt")
      VALUES ('a2-pg-admin-2', 'a2-pg-tenant-a', 'a2-pg-user-a', 'a2-pg-role-a', 'TENANT_ADMIN', now());
    RAISE EXCEPTION 'A2-04 duplicate tenant admin accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  BEGIN
    UPDATE "Tenant" SET "authorizationMode"='SHADOW' WHERE "id"='a2-pg-tenant-a';
    RAISE EXCEPTION 'A2-13 unverified shadow accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    UPDATE "Tenant" SET "authorizationMode"='ENFORCED' WHERE "id"='a2-pg-tenant-a';
    RAISE EXCEPTION 'A2-13 enforced mode accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;

  SELECT "authorizationRevision" INTO old_a FROM "Tenant" WHERE "id"='a2-pg-tenant-a';
  SELECT "authorizationRevision" INTO old_b FROM "Tenant" WHERE "id"='a2-pg-tenant-b';
  UPDATE "Role" SET "tenantId"='a2-pg-tenant-a', "name"='Moved' WHERE "id"='a2-pg-role-other';
  IF (SELECT "authorizationRevision" FROM "Tenant" WHERE "id"='a2-pg-tenant-a') <> old_a + 1
     OR (SELECT "authorizationRevision" FROM "Tenant" WHERE "id"='a2-pg-tenant-b') <> old_b + 1 THEN
    RAISE EXCEPTION 'A2 source move did not invalidate both tenants';
  END IF;
END $$;
SELECT 'A2 PostgreSQL constraints PASS' AS result;
ROLLBACK;
