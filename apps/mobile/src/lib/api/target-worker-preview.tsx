import { Text, View } from "react-native";
import type { SensitiveFieldGroup, TargetWorkerCompensationV2 } from "@paypoq/shared";

/** Internal v2 rendering witness; not routed until the coordinated cutover. */
export function TargetWorkerPreview({ quantity, compensation }: {
  quantity: number;
  compensation: SensitiveFieldGroup<TargetWorkerCompensationV2>;
}) {
  return <View>
    <Text>{quantity} dona</Text>
    <Text>{compensation.visibility === "visible"
      ? `${compensation.value.earnedAmount} so‘m` : "Yashirilgan"}</Text>
  </View>;
}
