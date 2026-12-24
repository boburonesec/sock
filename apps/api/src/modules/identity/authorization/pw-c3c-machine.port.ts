import type { RequestContext } from '../request-context/request-context.types';
import type { CreateMachineDto, UpdateMachineDto, CreateMachineAssignmentDto,
  CreateMachinePieceRateDto } from '../../machine/machine.dto';

/** Trusted Nest composition only. The production module does not provide it. */
export const PW_C3C_MACHINE_MUTATION = 'PW_C3C_MACHINE_MUTATION';
export interface PwC3cMachinePort {
  create(c: RequestContext, d: CreateMachineDto): Promise<unknown>;
  update(c: RequestContext, id: string, d: UpdateMachineDto): Promise<unknown>;
  assign(c: RequestContext, d: CreateMachineAssignmentDto): Promise<unknown>;
  rate(c: RequestContext, d: CreateMachinePieceRateDto): Promise<unknown>;
}
