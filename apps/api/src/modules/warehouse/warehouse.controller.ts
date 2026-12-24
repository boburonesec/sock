import { Body, Controller, Get, Inject, Optional, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../identity/auth/jwt-auth.guard';
import { PermissionGuard } from '../identity/authorization/permission.guard';
import { RequirePermissions } from '../identity/authorization/require-permissions.decorator';
import { CurrentContext } from '../identity/request-context/current-context.decorator';
import { RequestContext } from '../identity/request-context/request-context.types';
import {
  CreateFinishedProductReceiptDto,
  CreateMaterialReceiptDto,
  CreateStockCorrectionDto,
  UpsertLowStockThresholdDto,
} from './warehouse.dto';
import { WarehouseService } from './warehouse.service';
import { PW_C1_TARGET_READ, type PwC1ReadPort } from '../identity/authorization/pw-c1-read.service';
import { PW_C3A_TARGET_MUTATION, type PwC3aMutationPort,
  type TargetFinishedReceiptResponseV2 } from '../identity/authorization/pw-c3a-mutation.port';
import { PW_C3C_WAREHOUSE_MUTATION, type PwC3cWarehousePort } from '../identity/authorization/pw-c3c-warehouse.port';
import {
  CollectionResponse,
  FinishedProductReceiptResponse,
  LowStockThresholdResponse,
  MaterialReceiptResponse,
  MaterialStockResponse,
  ProductStockResponse,
  StockCorrectionResponse,
  StockMovementResponse,
  WarehouseStockSummaryResponse,
  WarehouseZoneResponse,
} from './warehouse.types';

@Controller('warehouse')
@RequirePermissions('warehouse.view')
@UseGuards(JwtAuthGuard, PermissionGuard)
export class WarehouseController {
  constructor(private readonly warehouseService: WarehouseService,
    @Optional() @Inject(PW_C1_TARGET_READ) private readonly target?: PwC1ReadPort,
    @Optional() @Inject(PW_C3A_TARGET_MUTATION) private readonly targetMutation?: PwC3aMutationPort,
    @Optional() @Inject(PW_C3C_WAREHOUSE_MUTATION) private readonly targetC3c?: PwC3cWarehousePort) {}

  @Post('finished-product-receipts')
  @RequirePermissions('warehouse.write')
  createFinishedProductReceipt(
    @CurrentContext() context: RequestContext,
    @Body() dto: CreateFinishedProductReceiptDto,
  ): Promise<FinishedProductReceiptResponse | TargetFinishedReceiptResponseV2> {
    return this.targetMutation
      ? this.targetMutation.finishedReceipt(context, dto)
      : this.warehouseService.createFinishedProductReceipt(context, dto);
  }

  @Post('material-receipts')
  @RequirePermissions('warehouse.write')
  createMaterialReceipt(
    @CurrentContext() context: RequestContext,
    @Body() dto: CreateMaterialReceiptDto,
  ): Promise<MaterialReceiptResponse | unknown> {
    return this.targetC3c ? this.targetC3c.materialReceipt(context, dto)
      : this.warehouseService.createMaterialReceipt(context, dto);
  }

  @Post('stock-corrections')
  @RequirePermissions('warehouse.write')
  createStockCorrection(
    @CurrentContext() context: RequestContext,
    @Body() dto: CreateStockCorrectionDto,
  ): Promise<StockCorrectionResponse | unknown> {
    return this.targetC3c ? this.targetC3c.stockCorrection(context, dto)
      : this.warehouseService.createStockCorrection(context, dto);
  }

  @Get('stock')
  getStock(@CurrentContext() context: RequestContext, @Query() query: Record<string, string> = {}): Promise<CollectionResponse<ProductStockResponse>> {
    return this.target ? this.target.read('warehouse.stock', context, query) as Promise<CollectionResponse<ProductStockResponse>>
      : this.warehouseService.getStock(context);
  }

  @Get('material-stock')
  getMaterialStock(
    @CurrentContext() context: RequestContext,
    @Query() query: Record<string, string> = {},
  ): Promise<CollectionResponse<MaterialStockResponse>> {
    return this.target ? this.target.read('warehouse.material-stock', context, query) as Promise<CollectionResponse<MaterialStockResponse>>
      : this.warehouseService.getMaterialStock(context);
  }

  @Get('movements')
  getMovements(@CurrentContext() context: RequestContext, @Query() query: Record<string, string> = {}): Promise<CollectionResponse<StockMovementResponse>> {
    return this.target ? this.target.read('warehouse.movements', context, query) as Promise<CollectionResponse<StockMovementResponse>>
      : this.warehouseService.getMovements(context);
  }

  @Get('zones')
  getZones(@CurrentContext() context: RequestContext, @Query() query: Record<string, string> = {}): Promise<CollectionResponse<WarehouseZoneResponse>> {
    return this.target ? this.target.read('warehouse.zones', context, query) as Promise<CollectionResponse<WarehouseZoneResponse>>
      : this.warehouseService.getZones(context);
  }

  @Get('stock-summary')
  getStockSummary(@CurrentContext() context: RequestContext): Promise<WarehouseStockSummaryResponse> {
    return this.target ? this.target.read('warehouse.stock-summary', context) as Promise<WarehouseStockSummaryResponse>
      : this.warehouseService.getStockSummary(context);
  }

  @Get('low-stock-thresholds')
  getLowStockThresholds(
    @CurrentContext() context: RequestContext,
    @Query() query: Record<string, string> = {},
  ): Promise<CollectionResponse<LowStockThresholdResponse>> {
    return this.target ? this.target.read('warehouse.low-stock-thresholds', context, query) as Promise<CollectionResponse<LowStockThresholdResponse>>
      : this.warehouseService.getLowStockThresholds(context);
  }

  @Put('low-stock-thresholds')
  @RequirePermissions('warehouse.write')
  upsertLowStockThreshold(
    @CurrentContext() context: RequestContext,
    @Body() dto: UpsertLowStockThresholdDto,
  ): Promise<{ data: LowStockThresholdResponse } | unknown> {
    return this.targetC3c ? this.targetC3c.threshold(context, dto)
      : this.warehouseService.upsertLowStockThreshold(context, dto);
  }
}
