import type { RequestContext } from '../request-context/request-context.types';
import type { CreateMaintenanceTaskDto, UpdateMaintenanceTaskDto,
  ConfigureInspectionSlotsDto, SubmitInspectionDto, ResolveQualityIssueDto,
  CreateMeasurementSpecificationDto } from '../../machine/machine.dto';

export const PW_C3C_QUALITY_MUTATION = 'PW_C3C_QUALITY_MUTATION';
export interface PwC3cQualityPort {
  createTask(c: RequestContext, d: CreateMaintenanceTaskDto): Promise<unknown>;
  updateTask(c: RequestContext, id: string, d: UpdateMaintenanceTaskDto): Promise<unknown>;
  configureSlots(c: RequestContext, d: ConfigureInspectionSlotsDto): Promise<unknown>;
  createSpecification(c: RequestContext, productId: string,
    d: CreateMeasurementSpecificationDto): Promise<unknown>;
  activateSpecification(c: RequestContext, id: string): Promise<unknown>;
  submitMeasurements(c: RequestContext, id: string, d: SubmitInspectionDto): Promise<unknown>;
  resolveIssue(c: RequestContext, id: string, d: ResolveQualityIssueDto): Promise<unknown>;
  recheckIssue(c: RequestContext, id: string, d: SubmitInspectionDto): Promise<unknown>;
  holdRun(c: RequestContext, id: string): Promise<unknown>;
}
