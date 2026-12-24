import type {
  AccessV2Response, AuthorizationRevision, EndpointBoundaryContract,
  SensitiveFieldGroup, TargetEffectiveGrant, TargetWorkerCompensation,
} from "../../src/index.ts";

const revision = "9007199254740993" as AuthorizationRevision;
export const target: AccessV2Response = {
  schemaVersion: 2, authorizationRevision: revision, mode: "SHADOW", activeFactoryId: "a",
  roles: [{ id: "r", name: "Custom tenant role" }], capabilities: ["production.view"],
  scopeSummary: { partial: true, kinds: ["SELECTED_STAGES"] }, minimumClientContract: 2,
};
// @ts-expect-error revision is not a JSON Number
export const numericRevision: AuthorizationRevision = 42;
export const hidden: SensitiveFieldGroup<TargetWorkerCompensation> = { visibility: "hidden" };
// @ts-expect-error hidden never carries a fake zero payload
export const hiddenZero: SensitiveFieldGroup<string> = { visibility: "hidden", value: 0 };
// @ts-expect-error hidden never carries null payload
export const hiddenNull: SensitiveFieldGroup<string> = { visibility: "hidden", value: null };
// @ts-expect-error visible compensation decimals remain strings
export const floatRate: TargetWorkerCompensation = { baseSalaryRateAmount: 1.2, shiftPremiumAmount: "0", salaryRateAmount: "1.2" };
export const binding: TargetEffectiveGrant = { bindingId: "b", roleId: "r", capability: "production.view", scope: { kind: "SELECTED_STAGES", factoryId: "a", stageIds: ["s"] } };
// @ts-expect-error resource scopes cannot lose their factory
export const detachedScope: TargetEffectiveGrant = { bindingId: "b", roleId: "r", capability: "production.view", scope: { kind: "SELECTED_STAGES", stageIds: ["s"] } };
export const boundary: EndpointBoundaryContract = { method: "GET", path: "/production/stage-inventory", current: { status: "CURRENT", boundary: "TENANT_PERMISSION" }, target: { status: "TARGET", operation: "production.view", grant: "production.view" } };
