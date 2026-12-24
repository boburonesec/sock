import type { RequestContext } from '../request-context/request-context.types';
import type { CreateMaterialReceiptDto, CreateStockCorrectionDto,
  UpsertLowStockThresholdDto } from '../../warehouse/warehouse.dto';

export const PW_C3C_WAREHOUSE_MUTATION = 'PW_C3C_WAREHOUSE_MUTATION';
export interface PwC3cWarehousePort {
  materialReceipt(c: RequestContext, d: CreateMaterialReceiptDto): Promise<unknown>;
  stockCorrection(c: RequestContext, d: CreateStockCorrectionDto): Promise<unknown>;
  threshold(c: RequestContext, d: UpsertLowStockThresholdDto): Promise<unknown>;
}
