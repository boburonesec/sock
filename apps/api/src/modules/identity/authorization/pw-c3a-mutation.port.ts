import type { RequestContext } from '../request-context/request-context.types';
import type { CreateStageMovementDto } from '../../production/production.dto';
import type { CreateFinishedProductReceiptDto } from '../../warehouse/warehouse.dto';

/** Supplied only by trusted internal Nest composition, never AppModule. */
export const PW_C3A_TARGET_MUTATION = 'PW_C3A_TARGET_MUTATION';

/** Target-only acknowledgement. No destination inventory or employee details. */
export type TargetStageMovementResponseV2 = { contractVersion: 2; data: {
  movementId: string; sourceStageId: string; destinationStageId: string;
  productVariantId: string; quantity: number; sourceRemainingQuantity: number;
  workerActivityCount: number;
} };
/** Warehouse-scoped acknowledgement. Source production WIP is omitted. */
export type TargetFinishedReceiptResponseV2 = { contractVersion: 2; data: {
  stockMovementId: string; warehouseId: string; warehouseZoneId: string;
  productVariantId: string; receivedQuantity: string; stockQuantity: number;
} };

export interface PwC3aMutationPort {
  stageMovement(context: RequestContext, dto: CreateStageMovementDto): Promise<TargetStageMovementResponseV2>;
  finishedReceipt(context: RequestContext, dto: CreateFinishedProductReceiptDto): Promise<TargetFinishedReceiptResponseV2>;
}
