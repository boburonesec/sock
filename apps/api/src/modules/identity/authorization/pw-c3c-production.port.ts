import type { RequestContext } from '../request-context/request-context.types';
import type { CreateDefectDto, ConfigureWarehouseHandoffStageDto,
  ShiftReconciliationDto, ShiftReconciliationReasonDto } from '../../production/production.dto';

export const PW_C3C_PRODUCTION_MUTATION = 'PW_C3C_PRODUCTION_MUTATION';
export interface PwC3cProductionPort {
  createDefect(c: RequestContext, d: CreateDefectDto): Promise<unknown>;
  configureWarehouseHandoffStage(c: RequestContext, d: ConfigureWarehouseHandoffStageDto): Promise<unknown>;
  submitShiftReconciliation(c: RequestContext, d: ShiftReconciliationDto): Promise<unknown>;
  returnShiftReconciliation(c: RequestContext, d: ShiftReconciliationReasonDto): Promise<unknown>;
  acceptShiftReconciliation(c: RequestContext, d: ShiftReconciliationReasonDto): Promise<unknown>;
}
