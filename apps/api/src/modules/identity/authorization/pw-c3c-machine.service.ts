import { ConflictException, HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import type { RequestContext } from '../request-context/request-context.types';
import type { CreateMachineDto, UpdateMachineDto, CreateMachineAssignmentDto,
  CreateMachinePieceRateDto } from '../../machine/machine.dto';
import { MachineService } from '../../machine/machine.service';
import { A3PwService } from './a3-pw.service';
import type { PwC3cMachinePort } from './pw-c3c-machine.port';

@Injectable()
export class PwC3cMachineService implements PwC3cMachinePort {
  constructor(private readonly machine: MachineService, private readonly policy: A3PwService) {}

  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (error instanceof HttpException) throw new HttpException('Target mutation rejected.', error.getStatus());
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      const rawConflict = code === 'P2010' && error instanceof Error &&
        /could not serialize|serialization failure|deadlock detected/i.test(error.message);
      if (code === 'P2034' || code === 'P2028' || code === '40001' || code === '40P01' || rawConflict)
        throw new ConflictException('Machine state changed concurrently. Refresh and retry deliberately.');
      throw new InternalServerErrorException('Target mutation unavailable.');
    }
  }

  async create(c: RequestContext, d: CreateMachineDto) {
    const { data } = await this.safe(() => this.machine.createTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { machineId: data.id, status: data.status } };
  }
  async update(c: RequestContext, id: string, d: UpdateMachineDto) {
    const { data } = await this.safe(() => this.machine.updateTarget(c, id, d, this.policy));
    return { contractVersion: 2 as const, data: { machineId: data.id, status: data.status } };
  }
  async assign(c: RequestContext, d: CreateMachineAssignmentDto) {
    const { data } = await this.safe(() => this.machine.assignTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { assignmentId: data.id, machineId: data.machineId,
      workShiftId: data.workShiftId } };
  }
  async rate(c: RequestContext, d: CreateMachinePieceRateDto) {
    const { data } = await this.safe(() => this.machine.createRateTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { rateId: data.id, productId: data.productId,
      workRole: data.workRole } };
  }
}
