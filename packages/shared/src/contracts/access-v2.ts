/**
 * Additive A3 UX hints. The server emits accessV2; clients use its revision for
 * cache invalidation. Scoped authorization remains nonauthoritative until A4.
 */
declare const revisionBrand: unique symbol;
/** Canonical unsigned decimal string, never a JS Number/BigInt JSON field. */
export type AuthorizationRevision = string & { readonly [revisionBrand]: true };

export type ContractEvidenceStatus =
  | "CURRENT"
  | "TARGET"
  | "INTENTIONAL_CHANGE"
  | "UNKNOWN"
  | "REQUIRES_DB_EVIDENCE";

export type EndpointAuthorizationBoundary =
  | "TENANT_PERMISSION"
  | "TENANT_SERVICE"
  | "SESSION_SELF"
  | "OWNER"
  | "PRIVILEGED_TENANT"
  | "PLATFORM"
  | "BOT"
  | "TV"
  | "AUTHENTICATION"
  | "PUBLIC_HEALTH";

export type TargetResourceScope =
  | { kind: "FACTORY_ALL"; factoryId: string }
  | { kind: "SELECTED_STAGES"; factoryId: string; stageIds: readonly string[] }
  | { kind: "SELECTED_WAREHOUSES"; factoryId: string; warehouseIds: readonly string[] }
  | { kind: "SELF"; factoryId: string }
  | { kind: "ASSIGNED"; factoryId: string }
  | { kind: "TENANT_ADMIN" };

/** Scope remains attached to its grant; capabilities alone are UX hints. */
export interface TargetEffectiveGrant {
  bindingId: string;
  roleId: string;
  capability: string;
  scope: TargetResourceScope;
}

export interface TargetEffectiveScopeSummary {
  partial: boolean;
  kinds: readonly TargetResourceScope["kind"][];
}

export interface AccessV2Response {
  schemaVersion: 2;
  authorizationRevision: AuthorizationRevision;
  mode: "LEGACY" | "SHADOW" | "ENFORCED";
  activeFactoryId: string | null;
  roles: readonly { id: string; name: string }[];
  capabilities: readonly string[];
  scopeSummary: TargetEffectiveScopeSummary;
  minimumClientContract: 2;
}

/** A hidden group has no payload; 0/null is not a redaction substitute. */
export type SensitiveFieldGroup<T> =
  | { visibility: "hidden"; value?: never }
  | { visibility: "visible"; value: T };

export interface TargetWorkerCompensation {
  baseSalaryRateAmount: string;
  shiftPremiumAmount: string;
  salaryRateAmount: string;
}

export interface EndpointBoundaryContract {
  method: string;
  path: string;
  current: { status: "CURRENT"; boundary: EndpointAuthorizationBoundary };
  target: { status: "TARGET"; operation: string | null; grant: string | null };
}
