import { ConflictException, HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import type { RequestContext } from '../request-context/request-context.types';
import type { CreateDefectDto, ConfigureWarehouseHandoffStageDto,
  ShiftReconciliationDto, ShiftReconciliationReasonDto } from '../../production/production.dto';
import { ProductionService } from '../../production/production.service';
import { A3PwService } from './a3-pw.service';
import type { PwC3cProductionPort } from './pw-c3c-production.port';

@Injectable()
export class PwC3cProductionService implements PwC3cProductionPort {
  constructor(private readonly production: ProductionService, private readonly policy: A3PwService) {}
  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (error instanceof HttpException) throw new HttpException('Target mutation rejected.', error.getStatus());
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      const rawConflict = code === 'P2010' && error instanceof Error &&
        /could not serialize|serialization failure|deadlock detected/i.test(error.message);
      if (code === 'P2034' || code === 'P2028' || code === '40001' || code === '40P01' || rawConflict)
        throw new ConflictException('Production state changed concurrently. Refresh and retry deliberately.');
      throw new InternalServerErrorException('Target mutation unavailable.');
    }
  }
  async createDefect(c: RequestContext, d: CreateDefectDto) {
    const { data } = await this.safe(() => this.production.createDefectTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { defectId: data.id,
      quantity: data.quantity, stageId: data.stage?.id ?? null } };
  }
  async configureWarehouseHandoffStage(c: RequestContext, d: ConfigureWarehouseHandoffStageDto) {
    const { data } = await this.safe(() =>
      this.production.configureWarehouseHandoffStageTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { productionStageId: data.id } };
  }
  async submitShiftReconciliation(c: RequestContext, d: ShiftReconciliationDto) {
    const { data } = await this.safe(() => this.production.submitShiftReconciliationTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { reconciliationId: data.id, status: data.status,
      blockerCount: data.readiness.blockers.length, warningCount: data.readiness.warnings.length } };
  }
  async returnShiftReconciliation(c: RequestContext, d: ShiftReconciliationReasonDto) {
    const { data } = await this.safe(() => this.production.returnShiftReconciliationTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { reconciliationId: data.id, status: data.status } };
  }
  async acceptShiftReconciliation(c: RequestContext, d: ShiftReconciliationReasonDto) {
    const { data } = await this.safe(() => this.production.acceptShiftReconciliationTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { reconciliationId: data.id, status: data.status,
      blockerCount: data.readiness.blockers.length, warningCount: data.readiness.warnings.length } };
  }
}
