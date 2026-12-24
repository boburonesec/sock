import type { RequestContext } from '../request-context/request-context.types';
import type { ChangeProductionRunStatusDto, CreateProductionBatchDto,
  CreateProductionRunDto, CreateProductionRunIntakeDto, CreateWorkerActivityDto } from '../../production/production.dto';

/** Trusted Nest composition only; AppModule intentionally has no provider. */
export const PW_C3B_TARGET_MUTATION = 'PW_C3B_TARGET_MUTATION';

export type TargetRunResponseV2 = { contractVersion: 2; data: {
  runId: string; machineId: string; productVariantId: string;
  workShiftId: string; status: string;
} };
export type TargetRunStatusResponseV2 = { contractVersion: 2; data: {
  runId: string; status: string;
} };
export type TargetRunIntakeResponseV2 = { contractVersion: 2; data: {
  intakeId: string; runId: string; batchId: string; quantity: number;
  replayed: boolean; workerActivityCount: number;
} };
export type TargetManualBatchResponseV2 = { contractVersion: 2; data: {
  batchId: string; quantity: number; entryStageId: string; markerId: string;
} };
export type TargetWorkerActivityResponseV2 = { contractVersion: 2; data: {
  activityId: string; stageId: string; quantity: number;
} };

export interface PwC3bMutationPort {
  createRun(context: RequestContext, dto: CreateProductionRunDto): Promise<TargetRunResponseV2>;
  changeRunStatus(context: RequestContext, id: string,
    dto: ChangeProductionRunStatusDto): Promise<TargetRunStatusResponseV2>;
  createRunIntake(context: RequestContext, id: string,
    dto: CreateProductionRunIntakeDto): Promise<TargetRunIntakeResponseV2>;
  createBatch(context: RequestContext, dto: CreateProductionBatchDto): Promise<TargetManualBatchResponseV2>;
  createWorkerActivity(context: RequestContext,
    dto: CreateWorkerActivityDto): Promise<TargetWorkerActivityResponseV2>;
}
