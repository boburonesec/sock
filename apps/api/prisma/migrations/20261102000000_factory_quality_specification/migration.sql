-- Additive target ownership. Existing NULL-factory rows, IDs, metrics and
-- InspectionRound references remain untouched for LEGACY/SHADOW compatibility.
ALTER TABLE "ProductMeasurementSpecification"
  ADD COLUMN "factoryId" TEXT,
  ADD COLUMN "sourceSpecificationId" TEXT,
  ADD COLUMN "sourceMetricDigest" TEXT;

ALTER TABLE "ProductMeasurementSpecification"
  ADD CONSTRAINT "ProductMeasurementSpecification_factoryId_tenantId_fkey"
    FOREIGN KEY ("factoryId", "tenantId") REFERENCES "Factory"("id", "tenantId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ProductMeasurementSpecification_sourceSpec_tenantId_fkey"
    FOREIGN KEY ("sourceSpecificationId", "tenantId")
    REFERENCES "ProductMeasurementSpecification"("id", "tenantId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ProductMeasurementSpecification_lineage_check"
    CHECK (("sourceSpecificationId" IS NULL AND "sourceMetricDigest" IS NULL)
      OR ("factoryId" IS NOT NULL AND "sourceSpecificationId" IS NOT NULL
        AND "sourceMetricDigest" ~ '^[a-f0-9]{64}$'
        AND "sourceSpecificationId" <> "id"));

CREATE UNIQUE INDEX "QualitySpec_factory_source_key"
  ON "ProductMeasurementSpecification"("tenantId", "factoryId", "sourceSpecificationId");
CREATE INDEX "QualitySpec_factory_lookup_idx"
  ON "ProductMeasurementSpecification"("tenantId", "factoryId", "productId", "status", "effectiveFrom");
CREATE UNIQUE INDEX "QualitySpec_one_factory_active_key"
  ON "ProductMeasurementSpecification"("tenantId", "factoryId", "productId")
  WHERE "factoryId" IS NOT NULL AND "status" = 'ACTIVE';

CREATE FUNCTION "check_quality_spec_lineage"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE source_factory TEXT; source_product TEXT;
BEGIN
  IF NEW."sourceSpecificationId" IS NOT NULL THEN
    SELECT "factoryId", "productId" INTO source_factory, source_product
      FROM "ProductMeasurementSpecification"
      WHERE "id" = NEW."sourceSpecificationId" AND "tenantId" = NEW."tenantId";
    IF NOT FOUND OR source_factory IS NOT NULL
      OR source_product IS DISTINCT FROM NEW."productId" THEN
      RAISE EXCEPTION 'Quality specification lineage source mismatch'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QualitySpecification_lineage_check"
  BEFORE INSERT ON "ProductMeasurementSpecification" FOR EACH ROW
  EXECUTE FUNCTION "check_quality_spec_lineage"();

-- A factory-owned spec may only be attached to a round from that factory.
-- NULL-factory legacy specifications remain valid historical references.
CREATE FUNCTION "check_inspection_round_spec_factory"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE owner_factory TEXT;
BEGIN
  SELECT "factoryId" INTO owner_factory
    FROM "ProductMeasurementSpecification"
    WHERE "id" = NEW."specificationId" AND "tenantId" = NEW."tenantId";
  IF owner_factory IS NOT NULL AND owner_factory <> NEW."factoryId" THEN
    RAISE EXCEPTION 'InspectionRound specification factory mismatch'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "InspectionRound_spec_factory_check"
  BEFORE INSERT OR UPDATE OF "specificationId", "factoryId", "tenantId"
  ON "InspectionRound" FOR EACH ROW
  EXECUTE FUNCTION "check_inspection_round_spec_factory"();

-- Ownership and product identity cannot be reparented after creation.
CREATE FUNCTION "protect_quality_spec_identity"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
    OR NEW."factoryId" IS DISTINCT FROM OLD."factoryId"
    OR NEW."productId" IS DISTINCT FROM OLD."productId"
    OR NEW."version" IS DISTINCT FROM OLD."version"
    OR NEW."sourceSpecificationId" IS DISTINCT FROM OLD."sourceSpecificationId"
    OR NEW."sourceMetricDigest" IS DISTINCT FROM OLD."sourceMetricDigest" THEN
    RAISE EXCEPTION 'Quality specification identity is immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QualitySpecification_identity_check"
  BEFORE UPDATE ON "ProductMeasurementSpecification" FOR EACH ROW
  EXECUTE FUNCTION "protect_quality_spec_identity"();

-- A completed measurement carries its own limits; prevent its source metric
-- from being rewritten, and freeze factory-owned rules once activated.
CREATE FUNCTION "protect_quality_metric_history"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE owned_factory TEXT; spec_status "MeasurementSpecificationStatus";
  spec_id TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN spec_id := NEW."specificationId";
  ELSE spec_id := OLD."specificationId"; END IF;
  SELECT "factoryId", "status" INTO owned_factory, spec_status
    FROM "ProductMeasurementSpecification"
    WHERE "id" = spec_id;
  IF TG_OP = 'INSERT' THEN
    IF owned_factory IS NOT NULL AND spec_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Active factory specification metrics are immutable'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
      OR NEW."specificationId" IS DISTINCT FROM OLD."specificationId" THEN
      RAISE EXCEPTION 'Quality metric identity is immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM "InspectionMeasurement" WHERE "metricId" = OLD."id")
    OR (owned_factory IS NOT NULL AND spec_status <> 'DRAFT') THEN
    RAISE EXCEPTION 'Historical quality metric is immutable'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QualityMetric_history_check"
  BEFORE INSERT OR UPDATE OR DELETE ON "ProductMeasurementMetric"
  FOR EACH ROW EXECUTE FUNCTION "protect_quality_metric_history"();
