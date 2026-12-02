import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Inject,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { RequestWithContext } from '../request-context/request-context.types';
import { REQUIRED_ANY_PERMISSIONS_KEY } from './require-any-permissions.decorator';
import { REQUIRED_PERMISSIONS_KEY } from './require-permissions.decorator';
import type { A2ShadowService } from './a2-shadow.service';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector,
    @Optional() @Inject('A2_SHADOW_SERVICE') private readonly shadow?: A2ShadowService) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredAll =
      this.reflector.getAllAndOverride<string[]>(REQUIRED_PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    const requiredAny =
      this.reflector.getAllAndOverride<string[]>(REQUIRED_ANY_PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    if (requiredAll.length === 0 && requiredAny.length === 0) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & RequestWithContext>();
    const requestContext = request.requestContext;

    if (!requestContext) {
      throw new ForbiddenException(
        'So‘rov konteksti topilmadi. Qayta kiring.',
      );
    }

    const grantedPermissions = new Set(requestContext.permissions);

    const hasAll = requiredAll.every((permission) => grantedPermissions.has(permission));
    const hasAny = requiredAny.length === 0 ||
      requiredAny.some((permission) => grantedPermissions.has(permission));
    const legacyAllowed = hasAll && hasAny;
    if (requestContext.authorizationMode === 'SHADOW' && this.shadow) {
      const operationId = `${context.getClass().name}.${context.getHandler().name}`;
      const body = request.body as Record<string, unknown> | undefined;
      const candidate = operationId === 'ProductionController.createStageMovement'
        ? body?.sourceStageId
        : operationId === 'WarehouseController.createFinishedProductReceipt'
          ? body?.warehouseZoneId
          : operationId === 'ProductionController.createRun'
            ? body?.machineId
            : operationId === 'ProductionController.changeRunStatus' ||
              operationId === 'ProductionController.createRunIntake'
              ? request.params?.id
              : operationId === 'ProductionController.createWorkerActivity'
                ? body?.stageId
                : operationId === 'MachineController.update' ? request.params?.id
                : operationId === 'MachineController.assign' ? body?.machineId
                : operationId === 'MachineController.rate' ? body?.productId
                : operationId === 'MachineController.specification' ? request.params?.productId
                : operationId === 'MachineController.activate' ? request.params?.id
                : operationId === 'MachineController.task' ? body?.machineId
                : ['MachineController.updateTask', 'MachineController.inspect',
                  'MachineController.resolve', 'MachineController.recheck',
                  'MachineController.hold'].includes(operationId) ? request.params?.id
                : operationId === 'MachineController.slots' ? body?.workShiftId
                : operationId === 'ProductionController.createDefect' ? body?.stageId
                : ['ProductionController.submitShiftReconciliation',
                  'ProductionController.returnShiftReconciliation',
                  'ProductionController.acceptShiftReconciliation'].includes(operationId)
                  ? body?.workShiftId
                : operationId === 'ProductionController.configureWarehouseHandoffStage'
                  ? body?.productionStageId
                : ['WarehouseController.createMaterialReceipt',
                  'WarehouseController.createStockCorrection'].includes(operationId)
                  ? body?.warehouseZoneId
                : operationId === 'WarehouseController.upsertLowStockThreshold'
                  ? body?.warehouseId : undefined;
      const resourceId = typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 100
        ? candidate : undefined;
      const secondary = operationId === 'ProductionController.createRun' ? body?.workShiftId
        : operationId === 'ProductionController.createWorkerActivity' ? body?.employeeId
        : operationId === 'MachineController.task' ? body?.assigneeMechanicId
        : operationId === 'MachineController.assign' ? body?.workShiftId
        : operationId === 'WarehouseController.createMaterialReceipt' ||
          operationId === 'WarehouseController.upsertLowStockThreshold' ? body?.materialId
        : operationId === 'WarehouseController.createStockCorrection'
          ? body?.itemType === 'PRODUCT' ? body?.productVariantId : body?.materialId
        : undefined;
      const secondaryId = typeof secondary === 'string' && secondary.length > 0 && secondary.length <= 100
        ? secondary : undefined;
      const tertiary = operationId === 'MachineController.assign' ? body?.mechanicId : undefined;
      const tertiaryId = typeof tertiary === 'string' && tertiary.length > 0 && tertiary.length <= 100
        ? tertiary : undefined;
      const requestedStatus = operationId === 'ProductionController.changeRunStatus' &&
        typeof body?.status === 'string' && body.status.length <= 20 ? body.status : undefined;
      const itemType = operationId === 'WarehouseController.createStockCorrection' &&
        (body?.itemType === 'PRODUCT' || body?.itemType === 'MATERIAL')
        ? body.itemType : undefined;
      // Best effort and nonblocking. Neither a positive target decision nor a
      // failed comparison can alter the legacy request outcome.
      void this.shadow.observe({
        operationId, context: requestContext, requiredAll, requiredAny, legacyAllowed,
        resourceId, secondaryId, tertiaryId, requestedStatus, itemType,
      }).catch(() => undefined);
    }
    if (!legacyAllowed) throw new ForbiddenException('Bu amal uchun ruxsatingiz yo‘q.');

    return true;
  }
}
