import type { SensitiveFieldGroup, TargetWorkerCompensationV2 } from "@paypoq/shared";

/** Internal v2 rendering witness; not routed until the coordinated cutover. */
export function TargetWorkerPreview({ quantity, compensation }: {
  quantity: number;
  compensation: SensitiveFieldGroup<TargetWorkerCompensationV2>;
}) {
  return <div className="flex items-center gap-2">
    <span>{quantity} dona</span>
    <span>{compensation.visibility === "visible"
      ? `${compensation.value.earnedAmount} so‘m` : "Yashirilgan"}</span>
  </div>;
}
