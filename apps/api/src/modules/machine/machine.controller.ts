import { Body, Controller, Get, Inject, Optional, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../identity/auth/jwt-auth.guard';
import { PermissionGuard } from '../identity/authorization/permission.guard';
import { RequirePermissions } from '../identity/authorization/require-permissions.decorator';
import { CurrentContext } from '../identity/request-context/current-context.decorator';
import { RequestContext } from '../identity/request-context/request-context.types';
import {
  ConfigureInspectionSlotsDto,
  CreateMachineAssignmentDto,
  CreateMachineDto,
  CreateMachinePieceRateDto,
  CreateMaintenanceTaskDto,
  CreateMeasurementSpecificationDto,
  ResolveQualityIssueDto,
  SubmitInspectionDto,
  UpdateMachineDto,
  UpdateMaintenanceTaskDto,
} from './machine.dto';
import { MachineService } from './machine.service';
import { PW_C1_TARGET_READ, type PwC1ReadPort } from '../identity/authorization/pw-c1-read.service';
import { PW_C3C_MACHINE_MUTATION, type PwC3cMachinePort } from '../identity/authorization/pw-c3c-machine.port';
import { PW_C3C_QUALITY_MUTATION, type PwC3cQualityPort } from '../identity/authorization/pw-c3c-quality.port';

@Controller('machines')
@UseGuards(JwtAuthGuard, PermissionGuard)
export class MachineController {
  constructor(private readonly service: MachineService,
    @Optional() @Inject(PW_C1_TARGET_READ) private readonly target?: PwC1ReadPort,
    @Optional() @Inject(PW_C3C_MACHINE_MUTATION) private readonly targetMutation?: PwC3cMachinePort,
    @Optional() @Inject(PW_C3C_QUALITY_MUTATION) private readonly targetQuality?: PwC3cQualityPort) {}

  @Get('lookups') @RequirePermissions('machines.view') lookups(@CurrentContext() c: RequestContext) { return this.target ? this.target.read('machines.lookups', c) : this.service.lookups(c); }

  @Get() @RequirePermissions('machines.view') list(@CurrentContext() c: RequestContext, @Query() q: Record<string, string> = {}) { return this.target ? this.target.read('machines.list', c, q) : this.service.list(c); }
  @Post() @RequirePermissions('machines.write') create(@CurrentContext() c: RequestContext, @Body() d: CreateMachineDto) { return this.targetMutation ? this.targetMutation.create(c, d) : this.service.create(c, d); }
  @Patch(':id') @RequirePermissions('machines.write') update(@CurrentContext() c: RequestContext, @Param('id') id: string, @Body() d: UpdateMachineDto) { return this.targetMutation ? this.targetMutation.update(c, id, d) : this.service.update(c, id, d); }

  @Get('assignments/active') @RequirePermissions('machines.view') assignments(@CurrentContext() c: RequestContext, @Query() q: Record<string, string> = {}) { return this.target ? this.target.read('machines.assignments', c, q) : this.service.listAssignments(c); }
  @Post('assignments') @RequirePermissions('machines.write') assign(@CurrentContext() c: RequestContext, @Body() d: CreateMachineAssignmentDto) { return this.targetMutation ? this.targetMutation.assign(c, d) : this.service.assign(c, d); }

  @Get('piece-rates') @RequirePermissions('machines.view') rates(@CurrentContext() c: RequestContext, @Query() q: Record<string, string> = {}) { return this.target ? this.target.read('machines.rates', c, q) : this.service.listRates(c); }
  @Post('piece-rates') @RequirePermissions('machines.write') rate(@CurrentContext() c: RequestContext, @Body() d: CreateMachinePieceRateDto) { return this.targetMutation ? this.targetMutation.rate(c, d) : this.service.createRate(c, d); }

  @Get('tasks') @RequirePermissions('maintenance.view') tasks(@CurrentContext() c: RequestContext, @Query() q: Record<string, string> = {}) { return this.target ? this.target.read('machines.tasks', c, q) : this.service.listTasks(c); }
  @Post('tasks') @RequirePermissions('maintenance.write') task(@CurrentContext() c: RequestContext, @Body() d: CreateMaintenanceTaskDto) { return this.targetQuality ? this.targetQuality.createTask(c, d) : this.service.createTask(c, d); }
  @Patch('tasks/:id') @RequirePermissions('maintenance.write') updateTask(@CurrentContext() c: RequestContext, @Param('id') id: string, @Body() d: UpdateMaintenanceTaskDto) { return this.targetQuality ? this.targetQuality.updateTask(c, id, d) : this.service.updateTask(c, id, d); }

  @Post('products/:productId/specifications') @RequirePermissions('quality.write') specification(@CurrentContext() c: RequestContext, @Param('productId') id: string, @Body() d: CreateMeasurementSpecificationDto) { return this.targetQuality ? this.targetQuality.createSpecification(c, id, d) : this.service.createSpecification(c, id, d); }
  @Post('specifications/:id/activate') @RequirePermissions('quality.write') activate(@CurrentContext() c: RequestContext, @Param('id') id: string) { return this.targetQuality ? this.targetQuality.activateSpecification(c, id) : this.service.activateSpecification(c, id); }
  @Post('inspection-slots') @RequirePermissions('quality.write') slots(@CurrentContext() c: RequestContext, @Body() d: ConfigureInspectionSlotsDto) { return this.targetQuality ? this.targetQuality.configureSlots(c, d) : this.service.configureSlots(c, d); }
  @Get('inspection-rounds/mine') @RequirePermissions('quality.view') rounds(@CurrentContext() c: RequestContext, @Query() q: Record<string, string> = {}) { return this.target ? this.target.read('machines.rounds', c, q) : this.service.myRounds(c); }
  @Post('inspection-rounds/:id/measurements') @RequirePermissions('quality.write') inspect(@CurrentContext() c: RequestContext, @Param('id') id: string, @Body() d: SubmitInspectionDto) { return this.targetQuality ? this.targetQuality.submitMeasurements(c, id, d) : this.service.submitMeasurements(c, id, d); }
  @Get('quality-issues') @RequirePermissions('quality.view') issues(@CurrentContext() c: RequestContext, @Query() q: Record<string, string> = {}) { return this.target ? this.target.read('machines.issues', c, q) : this.service.listIssues(c); }
  @Post('quality-issues/:id/resolve') @RequirePermissions('quality.write') resolve(@CurrentContext() c: RequestContext, @Param('id') id: string, @Body() d: ResolveQualityIssueDto) { return this.targetQuality ? this.targetQuality.resolveIssue(c, id, d) : this.service.resolveIssue(c, id, d); }
  @Post('quality-issues/:id/recheck') @RequirePermissions('quality.write') recheck(@CurrentContext() c: RequestContext, @Param('id') id: string, @Body() d: SubmitInspectionDto) { return this.targetQuality ? this.targetQuality.recheckIssue(c, id, d) : this.service.recheckIssue(c, id, d); }
  @Post('quality-issues/:id/hold') @RequirePermissions('production.write') hold(@CurrentContext() c: RequestContext, @Param('id') id: string) { return this.targetQuality ? this.targetQuality.holdRun(c, id) : this.service.holdRun(c, id); }
}
