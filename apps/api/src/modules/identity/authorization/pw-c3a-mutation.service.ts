import { ConflictException, HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { ProductionService } from '../../production/production.service';
import type { CreateStageMovementDto } from '../../production/production.dto';
import { WarehouseService } from '../../warehouse/warehouse.service';
import type { CreateFinishedProductReceiptDto } from '../../warehouse/warehouse.dto';
import type { RequestContext } from '../request-context/request-context.types';
import { A3PwService } from './a3-pw.service';
import type { PwC3aMutationPort } from './pw-c3a-mutation.port';

/** Target-only bridge into the two existing transaction-owning domain services. */
@Injectable()
export class PwC3aMutationService implements PwC3aMutationPort {
  constructor(
    private readonly production: ProductionService,
    private readonly warehouse: WarehouseService,
    private readonly policy: A3PwService,
  ) {}

  private async run<T>(execute: () => Promise<T>): Promise<T> {
    try { return await execute(); }
    catch (error) {
      if (error instanceof HttpException) {
        // Target grants do not imply employee/next-stage disclosure through
        // business validation errors. The public legacy path is unchanged.
        throw new HttpException('Target mutation rejected.', error.getStatus());
      }
      // Serializable conflicts and transaction expiry are terminal for this
      // request. Neither operation has a replay key, so do not auto-retry.
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (code === 'P2034' || code === 'P2028' || code === '40001' || code === '40P01')
        throw new ConflictException('Inventory changed concurrently. Refresh and retry deliberately.');
      // The global filter logs unknown errors verbatim. Do not pass SQL,
      // private employee information or snapshot rates through that path.
      throw new InternalServerErrorException('Target mutation unavailable.');
    }
  }

  async stageMovement(context: RequestContext, dto: CreateStageMovementDto) {
    const result = await this.run(() => this.production.createStageMovementTarget(context, dto, this.policy));
    const data = result.data;
    return { contractVersion: 2 as const, data: {
      movementId: data.stageMovement.id,
      sourceStageId: data.stageMovement.sourceStage.id,
      destinationStageId: data.stageMovement.destinationStage.id,
      productVariantId: data.stageMovement.productVariant.id,
      quantity: data.stageMovement.quantity,
      sourceRemainingQuantity: data.sourceStageInventory.quantity,
      workerActivityCount: data.workerActivityCount ?? 0,
    } };
  }

  async finishedReceipt(context: RequestContext, dto: CreateFinishedProductReceiptDto) {
    const result = await this.run(() => this.warehouse.createFinishedProductReceiptTarget(context, dto, this.policy));
    const data = result.data;
    return { contractVersion: 2 as const, data: {
      stockMovementId: data.stockMovement.id,
      warehouseId: data.stock.warehouse.id,
      warehouseZoneId: data.stock.zone.id,
      productVariantId: data.stock.productVariant.id,
      receivedQuantity: data.stockMovement.quantity,
      stockQuantity: data.stock.quantity,
    } };
  }
}
