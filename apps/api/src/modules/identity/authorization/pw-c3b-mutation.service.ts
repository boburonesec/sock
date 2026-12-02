import { ConflictException, HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { ProductionService } from '../../production/production.service';
import type { ChangeProductionRunStatusDto, CreateProductionBatchDto,
  CreateProductionRunDto, CreateProductionRunIntakeDto, CreateWorkerActivityDto } from '../../production/production.dto';
import type { RequestContext } from '../request-context/request-context.types';
import { A3PwService } from './a3-pw.service';
import type { PwC3bMutationPort } from './pw-c3b-mutation.port';

/** Target-only response boundary; all business writes remain in ProductionService. */
@Injectable()
export class PwC3bMutationService implements PwC3bMutationPort {
  constructor(private readonly production: ProductionService, private readonly policy: A3PwService) {}

  private async run<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (error instanceof HttpException)
        throw new HttpException('Target mutation rejected.', error.getStatus());
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      const rawConflict = code === 'P2010' && error instanceof Error &&
        /could not serialize|serialization failure|deadlock detected/i.test(error.message);
      if (code === 'P2034' || code === 'P2028' || code === '40001' || code === '40P01' || rawConflict)
        throw new ConflictException('Production state changed concurrently. Refresh and retry deliberately.');
      throw new InternalServerErrorException('Target mutation unavailable.');
    }
  }

  async createRun(context: RequestContext, dto: CreateProductionRunDto) {
    const { data } = await this.run(() => this.production.createRunTarget(context, dto, this.policy));
    return { contractVersion: 2 as const, data: { runId: data.id, machineId: data.machineId,
      productVariantId: data.productVariantId, workShiftId: data.workShiftId, status: data.status } };
  }

  async changeRunStatus(context: RequestContext, id: string, dto: ChangeProductionRunStatusDto) {
    const { data } = await this.run(() => this.production.changeRunStatusTarget(context, id, dto, this.policy));
    return { contractVersion: 2 as const, data: { runId: data.id, status: data.status } };
  }

  async createRunIntake(context: RequestContext, id: string, dto: CreateProductionRunIntakeDto) {
    const { data, replayed } = await this.run(() => this.production.createRunIntakeTarget(context, id, dto, this.policy));
    return { contractVersion: 2 as const, data: { intakeId: data.id, runId: data.productionRunId,
      batchId: data.productionBatchId, quantity: data.quantity, replayed,
      workerActivityCount: data.activities.length } };
  }

  async createBatch(context: RequestContext, dto: CreateProductionBatchDto) {
    const { data } = await this.run(() => this.production.createBatchTarget(context, dto, this.policy));
    return { contractVersion: 2 as const, data: { batchId: data.batch.id, quantity: data.batch.quantity,
      entryStageId: data.stageMovement.destinationStage.id, markerId: data.stageMovement.id } };
  }

  async createWorkerActivity(context: RequestContext, dto: CreateWorkerActivityDto) {
    const { data } = await this.run(() => this.production.createWorkerActivityTarget(context, dto, this.policy));
    return { contractVersion: 2 as const, data: { activityId: data.id,
      stageId: data.stage.id, quantity: data.quantity } };
  }
}
