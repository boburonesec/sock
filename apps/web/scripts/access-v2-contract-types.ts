/** A0 compile-only witness. Does not modify or consume runtime auth responses. */
import type { AccessV2Response, AuthContext, SensitiveFieldGroup } from "@paypoq/shared";
import type { authApi } from "../src/lib/api/auth";
export type CurrentWebAuthResponse = Awaited<ReturnType<typeof authApi.me>>["data"];
export function currentWebContract(value: CurrentWebAuthResponse): AuthContext { return value; }
export function targetWebContract(value: AccessV2Response): string { return value.authorizationRevision; }
export type TargetWebPrice = SensitiveFieldGroup<string>;
