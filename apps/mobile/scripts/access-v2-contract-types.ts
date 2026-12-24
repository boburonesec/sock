/** A0 compile-only witness. Server revision invalidation is intentionally A3. */
import type { AccessV2Response, AuthContext, SensitiveFieldGroup } from "@paypoq/shared";
import type { authApi } from "../src/lib/api/auth";
export type CurrentNativeAuthResponse = Awaited<ReturnType<typeof authApi.me>>["data"];
export function currentNativeContract(value: CurrentNativeAuthResponse): AuthContext { return value; }
export function targetNativeContract(value: AccessV2Response): string { return value.authorizationRevision; }
export type TargetNativePayroll = SensitiveFieldGroup<string>;
