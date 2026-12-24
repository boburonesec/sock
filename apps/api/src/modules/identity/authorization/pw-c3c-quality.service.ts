import { ConflictException, HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { MachineService } from '../../machine/machine.service';
import type { CreateMaintenanceTaskDto, UpdateMaintenanceTaskDto,
  ConfigureInspectionSlotsDto, SubmitInspectionDto, ResolveQualityIssueDto,
  CreateMeasurementSpecificationDto } from '../../machine/machine.dto';
import type { RequestContext } from '../request-context/request-context.types';
import { A3PwService } from './a3-pw.service';
import type { PwC3cQualityPort } from './pw-c3c-quality.port';

@Injectable()
export class PwC3cQualityService implements PwC3cQualityPort {
  constructor(private readonly machine: MachineService, private readonly policy: A3PwService) {}
  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (error instanceof HttpException) throw new HttpException('Target mutation rejected.', error.getStatus());
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      const rawConflict = code === 'P2010' && error instanceof Error &&
        /could not serialize|serialization failure|deadlock detected/i.test(error.message);
      if (code === 'P2002' || code === 'P2034' || code === 'P2028' || code === '40001' || code === '40P01' || rawConflict)
        throw new ConflictException('Machine state changed concurrently. Refresh and retry deliberately.');
      throw new InternalServerErrorException('Target mutation unavailable.');
    }
  }
  async createTask(c: RequestContext, d: CreateMaintenanceTaskDto) {
    const { data } = await this.safe(() => this.machine.createTaskTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { taskId: data.id, machineId: data.machineId,
      status: data.status } };
  }
  async updateTask(c: RequestContext, id: string, d: UpdateMaintenanceTaskDto) {
    const { data } = await this.safe(() => this.machine.updateTaskTarget(c, id, d, this.policy));
    return { contractVersion: 2 as const, data: { taskId: data.id, status: data.status } };
  }
  async configureSlots(c: RequestContext, d: ConfigureInspectionSlotsDto) {
    const { data } = await this.safe(() => this.machine.configureSlotsTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { workShiftId: d.workShiftId,
      slotCount: data.length } };
  }
  async createSpecification(c: RequestContext, productId: string,
    d: CreateMeasurementSpecificationDto) {
    const { data } = await this.safe(() =>
      this.machine.createSpecificationTarget(c, productId, d, this.policy));
    return { contractVersion: 2 as const, data: { specificationId: data.id,
      factoryId: data.factoryId, productId: data.productId, version: data.version,
      status: data.status } };
  }
  async activateSpecification(c: RequestContext, id: string) {
    const { data } = await this.safe(() => this.machine.activateSpecificationTarget(c, id, this.policy));
    return { contractVersion: 2 as const, data: { specificationId: data.id,
      factoryId: data.factoryId, productId: data.productId, version: data.version,
      status: data.status } };
  }
  async submitMeasurements(c: RequestContext, id: string, d: SubmitInspectionDto) {
    const { data } = await this.safe(() => this.machine.submitMeasurementsTarget(c, id, d, this.policy));
    return { contractVersion: 2 as const, data: { roundId: data.roundId,
      status: data.status, failedCount: data.failed.length } };
  }
  async resolveIssue(c: RequestContext, id: string, d: ResolveQualityIssueDto) {
    const { data } = await this.safe(() => this.machine.resolveIssueTarget(c, id, d, this.policy));
    return { contractVersion: 2 as const, data: { issueId: data.id, status: data.status } };
  }
  async recheckIssue(c: RequestContext, id: string, d: SubmitInspectionDto) {
    const { data } = await this.safe(() => this.machine.recheckIssueTarget(c, id, d, this.policy));
    return { contractVersion: 2 as const, data: { issueId: data.issue.id,
      status: data.issue.status, recheckRoundId: data.recheckRoundId,
      failedCount: data.failed.length } };
  }
  async holdRun(c: RequestContext, id: string) {
    const { data } = await this.safe(() => this.machine.holdRunTarget(c, id, this.policy));
    return { contractVersion: 2 as const, data };
  }
}
