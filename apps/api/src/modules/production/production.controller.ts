import { Body, Controller, Get, Inject, Optional, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../identity/auth/jwt-auth.guard';
import { PermissionGuard } from '../identity/authorization/permission.guard';
import { RequirePermissions } from '../identity/authorization/require-permissions.decorator';
import { CurrentContext } from '../identity/request-context/current-context.decorator';
import { RequestContext } from '../identity/request-context/request-context.types';
import {
  CreateDefectDto,
  CreateProductionBatchDto,
  CreateStageMovementDto,
  CreateWorkerActivityDto,
  CreateProductionRunDto,
  CreateProductionRunIntakeDto,
  ChangeProductionRunStatusDto,
  ConfigureWarehouseHandoffStageDto,
  ShiftReconciliationDto,
  ShiftReconciliationReasonDto,
} from './production.dto';
import { ProductionService } from './production.service';
import { PW_C1_TARGET_READ, type PwC1ReadPort } from '../identity/authorization/pw-c1-read.service';
import { PW_C3A_TARGET_MUTATION, type PwC3aMutationPort,
  type TargetStageMovementResponseV2 } from '../identity/authorization/pw-c3a-mutation.port';
import { PW_C3B_TARGET_MUTATION, type PwC3bMutationPort,
  type TargetRunResponseV2, type TargetRunStatusResponseV2,
  type TargetRunIntakeResponseV2, type TargetManualBatchResponseV2,
  type TargetWorkerActivityResponseV2 } from '../identity/authorization/pw-c3b-mutation.port';
import { PW_C3C_PRODUCTION_MUTATION, type PwC3cProductionPort } from '../identity/authorization/pw-c3c-production.port';
import {
  CollectionResponse,
  DefectCreationResponse,
  DefectResponse,
  ProductionBatchCreationResponse,
  StageMovementCreationResponse,
  ProductionOperationsSummaryResponse,
  StageInventoryResponse,
  StageMovementResponse,
  WorkerActivityCreationResponse,
  WorkerActivityResponse,
} from './production.types';

@Controller('production')
@RequirePermissions('production.view')
@UseGuards(JwtAuthGuard, PermissionGuard)
export class ProductionController {
  constructor(private readonly productionService: ProductionService,
    @Optional() @Inject(PW_C1_TARGET_READ) private readonly target?: PwC1ReadPort,
    @Optional() @Inject(PW_C3A_TARGET_MUTATION) private readonly targetMutation?: PwC3aMutationPort,
    @Optional() @Inject(PW_C3B_TARGET_MUTATION) private readonly targetRunMutation?: PwC3bMutationPort,
    @Optional() @Inject(PW_C3C_PRODUCTION_MUTATION) private readonly targetC3c?: PwC3cProductionPort) {}

  @Get('runs')
  getRuns(@CurrentContext() context: RequestContext, @Query() query: Record<string, string> = {}) {
    return this.target ? this.target.read('production.runs', context, query) : this.productionService.getRuns(context);
  }

  @Post('runs')
  @RequirePermissions('production.write')
  createRun(@CurrentContext() context: RequestContext, @Body() dto: CreateProductionRunDto):
    Promise<Awaited<ReturnType<ProductionService['createRun']>> | TargetRunResponseV2> {
    return this.targetRunMutation
      ? this.targetRunMutation.createRun(context, dto) : this.productionService.createRun(context, dto);
  }

  @Patch('runs/:id/status')
  @RequirePermissions('production.write')
  changeRunStatus(@CurrentContext() context: RequestContext, @Param('id') id: string,
    @Body() dto: ChangeProductionRunStatusDto):
    Promise<Awaited<ReturnType<ProductionService['changeRunStatus']>> | TargetRunStatusResponseV2> {
    return this.targetRunMutation
      ? this.targetRunMutation.changeRunStatus(context, id, dto)
      : this.productionService.changeRunStatus(context, id, dto);
  }

  @Post('runs/:id/intakes')
  @RequirePermissions('production.write')
  createRunIntake(@CurrentContext() context: RequestContext, @Param('id') id: string,
    @Body() dto: CreateProductionRunIntakeDto):
    Promise<Awaited<ReturnType<ProductionService['createRunIntake']>> | TargetRunIntakeResponseV2> {
    return this.targetRunMutation
      ? this.targetRunMutation.createRunIntake(context, id, dto)
      : this.productionService.createRunIntake(context, id, dto);
  }

  @Post('batches')
  @RequirePermissions('production.write')
  createBatch(
    @CurrentContext() context: RequestContext,
    @Body() dto: CreateProductionBatchDto,
  ): Promise<ProductionBatchCreationResponse | TargetManualBatchResponseV2> {
    return this.targetRunMutation
      ? this.targetRunMutation.createBatch(context, dto)
      : this.productionService.createBatch(context, dto);
  }

  @Post('stage-movements')
  @RequirePermissions('production.write')
  createStageMovement(
    @CurrentContext() context: RequestContext,
    @Body() dto: CreateStageMovementDto,
  ): Promise<StageMovementCreationResponse | TargetStageMovementResponseV2> {
    return this.targetMutation
      ? this.targetMutation.stageMovement(context, dto)
      : this.productionService.createStageMovement(context, dto);
  }

  @Post('worker-activities')
  @RequirePermissions('production.write')
  createWorkerActivity(
    @CurrentContext() context: RequestContext,
    @Body() dto: CreateWorkerActivityDto,
  ): Promise<WorkerActivityCreationResponse | TargetWorkerActivityResponseV2> {
    return this.targetRunMutation
      ? this.targetRunMutation.createWorkerActivity(context, dto)
      : this.productionService.createWorkerActivity(context, dto);
  }

  @Post('defects')
  @RequirePermissions('production.write')
  createDefect(
    @CurrentContext() context: RequestContext,
    @Body() dto: CreateDefectDto,
  ): Promise<DefectCreationResponse | unknown> {
    return this.targetC3c ? this.targetC3c.createDefect(context, dto)
      : this.productionService.createDefect(context, dto);
  }

  @Get('stage-inventory')
  getStageInventory(
    @CurrentContext() context: RequestContext,
    @Query() query: Record<string, string> = {},
  ): Promise<CollectionResponse<StageInventoryResponse>> {
    return this.target ? this.target.read('production.stage-inventory', context, query) as Promise<CollectionResponse<StageInventoryResponse>>
      : this.productionService.getStageInventory(context);
  }

  @Get('recent-movements')
  getRecentMovements(
    @CurrentContext() context: RequestContext,
    @Query() query: Record<string, string> = {},
  ): Promise<CollectionResponse<StageMovementResponse>> {
    return this.target ? this.target.read('production.recent-movements', context, query) as Promise<CollectionResponse<StageMovementResponse>>
      : this.productionService.getRecentMovements(context);
  }

  @Get('worker-activities')
  getWorkerActivities(
    @CurrentContext() context: RequestContext,
    @Query() query: Record<string, string> = {},
  ): Promise<CollectionResponse<WorkerActivityResponse>> {
    return this.target ? this.target.read('production.worker-activities', context, query) as Promise<CollectionResponse<WorkerActivityResponse>>
      : this.productionService.getWorkerActivities(context);
  }

  @Get('defects')
  getDefects(
    @CurrentContext() context: RequestContext,
    @Query() query: Record<string, string> = {},
  ): Promise<CollectionResponse<DefectResponse>> {
    return this.target ? this.target.read('production.defects', context, query) as Promise<CollectionResponse<DefectResponse>>
      : this.productionService.getDefects(context);
  }

  @Get('operations-summary')
  getOperationsSummary(
    @CurrentContext() context: RequestContext,
  ): Promise<ProductionOperationsSummaryResponse> {
    return this.target ? this.target.read('production.operations-summary', context) as Promise<ProductionOperationsSummaryResponse>
      : this.productionService.getOperationsSummary(context);
  }

  /**
   * Shift Receiver has production.view but not employees.view/settings.view.
   * Board forms need these limited lookups without opening full modules.
   */
  @Get('lookups/employees')
  getLookupEmployees(@CurrentContext() context: RequestContext) {
    return this.target ? this.target.read('production.lookups.employees', context)
      : this.productionService.getLookupEmployees(context);
  }

  @Get('lookups/product-variants')
  getLookupProductVariants(@CurrentContext() context: RequestContext) {
    return this.target ? this.target.read('production.lookups.product-variants', context)
      : this.productionService.getLookupProductVariants(context);
  }

  @Get('shift-reconciliations')
  getShiftReconciliations(@CurrentContext() context: RequestContext, @Query() query: Record<string, string> = {}) {
    return this.target ? this.target.read('production.shift-reconciliations', context, query)
      : this.productionService.getShiftReconciliations(context);
  }

  @Get('shift-reconciliations/readiness')
  getShiftReadiness(@CurrentContext() context: RequestContext, @Query() dto: ShiftReconciliationDto) {
    return this.target ? this.target.read('production.shift-reconciliations.readiness', context, dto as unknown as Record<string, string>)
      : this.productionService.getShiftReadiness(context, dto);
  }

  @Get('shift-context')
  getShiftContext(@CurrentContext() context: RequestContext) {
    return this.target ? this.target.read('production.shift-context', context)
      : this.productionService.getShiftContext(context);
  }

  @Get('lookups/work-shifts')
  getLookupWorkShifts(@CurrentContext() context: RequestContext) {
    return this.target ? this.target.read('production.lookups.work-shifts', context)
      : this.productionService.getLookupWorkShifts(context);
  }

  @Post('shift-reconciliations/submit')
  @RequirePermissions('production.write')
  submitShiftReconciliation(@CurrentContext() context: RequestContext, @Body() dto: ShiftReconciliationDto) {
    return this.targetC3c ? this.targetC3c.submitShiftReconciliation(context, dto)
      : this.productionService.submitShiftReconciliation(context, dto);
  }

  @Post('shift-reconciliations/return')
  @RequirePermissions('production.write')
  returnShiftReconciliation(@CurrentContext() context: RequestContext, @Body() dto: ShiftReconciliationReasonDto) {
    return this.targetC3c ? this.targetC3c.returnShiftReconciliation(context, dto)
      : this.productionService.returnShiftReconciliation(context, dto);
  }

  @Post('shift-reconciliations/accept')
  @RequirePermissions('production.approve')
  acceptShiftReconciliation(@CurrentContext() context: RequestContext, @Body() dto: ShiftReconciliationReasonDto) {
    return this.targetC3c ? this.targetC3c.acceptShiftReconciliation(context, dto)
      : this.productionService.acceptShiftReconciliation(context, dto);
  }

  @Get('warehouse-handoff-stage')
  getWarehouseHandoffStage(@CurrentContext() context: RequestContext) {
    return this.target ? this.target.read('production.warehouse-handoff-stage', context)
      : this.productionService.getWarehouseHandoffStage(context);
  }

  @Patch('warehouse-handoff-stage')
  @RequirePermissions('production.approve')
  configureWarehouseHandoffStage(@CurrentContext() context: RequestContext, @Body() dto: ConfigureWarehouseHandoffStageDto) {
    return this.targetC3c ? this.targetC3c.configureWarehouseHandoffStage(context, dto)
      : this.productionService.configureWarehouseHandoffStage(context, dto);
  }

}
