import { ConflictException, HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import type { RequestContext } from '../request-context/request-context.types';
import type { CreateMaterialReceiptDto, CreateStockCorrectionDto,
  UpsertLowStockThresholdDto } from '../../warehouse/warehouse.dto';
import { WarehouseService } from '../../warehouse/warehouse.service';
import { A3PwService } from './a3-pw.service';
import type { PwC3cWarehousePort } from './pw-c3c-warehouse.port';

@Injectable()
export class PwC3cWarehouseService implements PwC3cWarehousePort {
  constructor(private readonly warehouse: WarehouseService, private readonly policy: A3PwService) {}
  private async safe<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (error instanceof HttpException) throw new HttpException('Target mutation rejected.', error.getStatus());
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      const rawConflict = code === 'P2010' && error instanceof Error &&
        /could not serialize|serialization failure|deadlock detected/i.test(error.message);
      if (code === 'P2034' || code === 'P2028' || code === '40001' || code === '40P01' || rawConflict)
        throw new ConflictException('Stock state changed concurrently. Refresh and retry deliberately.');
      throw new InternalServerErrorException('Target mutation unavailable.');
    }
  }
  async materialReceipt(c: RequestContext, d: CreateMaterialReceiptDto) {
    const { data } = await this.safe(() => this.warehouse.createMaterialReceiptTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { materialStockId: data.materialStock.id,
      stockMovementId: data.stockMovement.id, quantity: data.stockMovement.quantity } };
  }
  async stockCorrection(c: RequestContext, d: CreateStockCorrectionDto) {
    const { data } = await this.safe(() => this.warehouse.createStockCorrectionTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { stockId: data.stock.id,
      stockMovementId: data.stockMovement.id, itemType: d.itemType,
      afterQuantity: data.stock.quantity } };
  }
  async threshold(c: RequestContext, d: UpsertLowStockThresholdDto) {
    const { data } = await this.safe(() => this.warehouse.upsertLowStockThresholdTarget(c, d, this.policy));
    return { contractVersion: 2 as const, data: { thresholdId: data.id,
      warehouseId: data.warehouse.id, materialId: data.material.id } };
  }
}
