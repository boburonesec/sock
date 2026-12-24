import { BadRequestException, ConflictException, ForbiddenException, Injectable, Inject, NotFoundException, Optional } from '@nestjs/common';
import {
  EmployeeStatus,
  EmployeeWorkProfile,
  InspectionRoundStatus,
  MaintenanceTaskStatus,
  MeasurementSpecificationStatus,
  Prisma,
  ProductionRunStatus,
  QualityIssueStatus,
} from '../../prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RequestContext } from '../identity/request-context/request-context.types';
import type { A2ShadowService } from '../identity/authorization/a2-shadow.service';
import type { A3PwService, PwSession } from '../identity/authorization/a3-pw.service';
import { pwWhere } from '../identity/authorization/a3-pw-policy';
import { requireActiveFactoryId } from '../identity/request-context/request-context.utils';
import { NotificationService } from '../notification/notification.service';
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

@Injectable()
export class MachineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    @Optional() @Inject('A2_SHADOW_SERVICE') private readonly shadow?: A2ShadowService,
  ) {}

  async lookups(c: RequestContext) {
    const factoryId = requireActiveFactoryId(c);
    const [employees, shifts, products] = await Promise.all([
      this.prisma.employee.findMany({ where: { tenantId: c.tenantId, factoryId, status: 'ACTIVE', deletedAt: null, workProfile: { in: ['MECHANIC', 'MACHINE_OPERATOR'] } }, select: { id: true, name: true, workProfile: true, workShiftId: true }, orderBy: { name: 'asc' } }),
      this.prisma.workShift.findMany({ where: { tenantId: c.tenantId, factoryId, deletedAt: null }, select: { id: true, name: true, code: true, inspectionSlots: { select: { slotNumber: true, minuteOffset: true }, orderBy: { slotNumber: 'asc' } } } }),
      this.prisma.product.findMany({ where: { tenantId: c.tenantId, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ]);
    return { data: { employees, shifts, products } };
  }

  async list(c: RequestContext) {
    const factoryId = requireActiveFactoryId(c);
    return { data: await this.prisma.machine.findMany({
      where: { tenantId: c.tenantId, factoryId, deletedAt: null },
      include: { assignments: { where: { validTo: null }, include: { mechanic: { select: { id: true, name: true } }, workShift: true } } },
      orderBy: { code: 'asc' },
    }) };
  }

  async create(c: RequestContext, d: CreateMachineDto) {
    return this.createMachine(c, d);
  }

  async createTarget(c: RequestContext, d: CreateMachineDto, policy: A3PwService) {
    return this.createMachine(c, d, policy);
  }

  private async createMachine(c: RequestContext, d: CreateMachineDto, policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c);
    const execute = async (tx: Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) policy.scope(session, 'machines.write', 'FACTORY');
      const machine = await tx.machine.create({ data: {
        tenantId: c.tenantId, factoryId, code: d.code.trim(), name: d.name.trim(), status: d.status, note: d.note?.trim(),
      } });
      await this.audit.createWithTransaction(tx, { tenantId: c.tenantId, factoryId, userId: c.userId, action: 'MACHINE_CREATED', entityType: 'Machine', entityId: machine.id, after: machine });
      return machine;
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await this.prisma.$transaction((tx) => execute(tx)) };
  }

  async update(c: RequestContext, id: string, d: UpdateMachineDto) {
    return this.updateMachine(c, id, d);
  }

  async updateTarget(c: RequestContext, id: string, d: UpdateMachineDto, policy: A3PwService) {
    return this.updateMachine(c, id, d, policy);
  }

  private async updateMachine(c: RequestContext, id: string, d: UpdateMachineDto,
    policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c);
    const before = policy ? null : await this.machineOrThrow(c.tenantId, factoryId, id);
    const execute = async (tx: Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) await policy.assertMachineForMutation(session, id,
        'machines.write', tx, undefined, undefined, true);
      const previous = before ?? await tx.machine.findFirstOrThrow({ where: {
        id, tenantId: c.tenantId, factoryId, deletedAt: null } });
      const machine = await tx.machine.update({ where: { id }, data: { code: d.code.trim(), name: d.name.trim(), status: d.status, note: d.note?.trim() } });
      await this.audit.createWithTransaction(tx, { tenantId: c.tenantId, factoryId, userId: c.userId, action: 'MACHINE_UPDATED', entityType: 'Machine', entityId: machine.id, before: previous, after: machine });
      return machine;
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await this.prisma.$transaction((tx) => execute(tx)) };
  }

  async listAssignments(c: RequestContext) {
    const factoryId = requireActiveFactoryId(c);
    const now = new Date();
    return { data: await this.prisma.machineMechanicAssignment.findMany({
      where: { tenantId: c.tenantId, factoryId, validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] },
      include: { machine: true, mechanic: true, workShift: true }, orderBy: { validFrom: 'desc' },
    }) };
  }

  async assign(c: RequestContext, d: CreateMachineAssignmentDto) {
    return this.assignMachine(c, d);
  }

  async assignTarget(c: RequestContext, d: CreateMachineAssignmentDto, policy: A3PwService) {
    return this.assignMachine(c, d, policy);
  }

  private async assignMachine(c: RequestContext, d: CreateMachineAssignmentDto,
    policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c);
    const from = new Date(d.validFrom); const to = d.validTo ? new Date(d.validTo) : null;
    if (to && to <= from) throw new BadRequestException('validTo validFrom dan keyin bo‘lishi kerak.');
    const execute = async (tx: Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) await policy.assertMachineForMutation(session,
        d.machineId, 'machines.write', tx, d.workShiftId, undefined, true);
      const [machine, mechanic, shift] = await Promise.all([
        tx.machine.findFirst({ where: { id: d.machineId, tenantId: c.tenantId, factoryId, status: 'ACTIVE', deletedAt: null } }),
        tx.employee.findFirst({ where: { id: d.mechanicId, tenantId: c.tenantId, factoryId, workProfile: 'MECHANIC', status: EmployeeStatus.ACTIVE, deletedAt: null } }),
        tx.workShift.findFirst({ where: { id: d.workShiftId, tenantId: c.tenantId, factoryId, deletedAt: null } }),
      ]);
      if (!machine || !mechanic || !shift) throw new BadRequestException('Stanok, mexanik yoki smena mos emas.');
      const overlap = await tx.machineMechanicAssignment.findFirst({ where: {
        tenantId: c.tenantId, factoryId, machineId: d.machineId, workShiftId: d.workShiftId,
        validFrom: { lt: to ?? new Date('9999-12-31') }, OR: [{ validTo: null }, { validTo: { gt: from } }],
      } });
      if (overlap) throw new ConflictException('Bu stanok va smenada vaqt oralig‘i ustma-ust tushgan assignment mavjud.');
      const assignment = await tx.machineMechanicAssignment.create({ data: {
        tenantId: c.tenantId, factoryId, machineId: d.machineId, mechanicId: d.mechanicId, workShiftId: d.workShiftId,
        validFrom: from, validTo: to, assignedByUserId: c.userId,
      } });
      await this.audit.createWithTransaction(tx, { tenantId: c.tenantId, factoryId, userId: c.userId, action: 'MACHINE_MECHANIC_ASSIGNED', entityType: 'MachineMechanicAssignment', entityId: assignment.id, after: assignment });
      return assignment;
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await this.prisma.$transaction((tx) => execute(tx),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }) };
  }

  async listRates(c: RequestContext) {
    const factoryId = requireActiveFactoryId(c);
    return { data: await this.prisma.machinePieceRate.findMany({ where: { tenantId: c.tenantId, factoryId, deletedAt: null }, include: { product: true }, orderBy: { effectiveFrom: 'desc' } }) };
  }

  async createRate(c: RequestContext, d: CreateMachinePieceRateDto) {
    return this.createPieceRate(c, d);
  }

  async createRateTarget(c: RequestContext, d: CreateMachinePieceRateDto,
    policy: A3PwService) {
    return this.createPieceRate(c, d, policy);
  }

  private async createPieceRate(c: RequestContext, d: CreateMachinePieceRateDto,
    policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c); const from = new Date(d.effectiveFrom); const to = d.effectiveTo ? new Date(d.effectiveTo) : null;
    const execute = async (tx: PrismaService | Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) policy.scope(session, 'machines.rates.manage', 'FACTORY');
      const product = await tx.product.findFirst({ where: { id: d.productId, tenantId: c.tenantId, deletedAt: null } });
      if (!product || (to && to <= from)) throw new BadRequestException('Mahsulot yoki sana oralig‘i noto‘g‘ri.');
      const overlap = await tx.machinePieceRate.findFirst({ where: { tenantId: c.tenantId, factoryId, productId: d.productId, workRole: d.workRole, deletedAt: null, effectiveFrom: { lt: to ?? new Date('9999-12-31') }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: from } }] } });
      if (overlap) throw new ConflictException('Bu mahsulot va rol uchun stavka sanalari ustma-ust tushgan.');
      return tx.machinePieceRate.create({ data: { tenantId: c.tenantId, factoryId, productId: d.productId, workRole: d.workRole, amount: d.amount, effectiveFrom: from, effectiveTo: to } });
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await execute(this.prisma) };
  }

  async listTasks(c: RequestContext) {
    const factoryId = requireActiveFactoryId(c);
    const employeeFilter = c.roles.includes('Mechanic') ? { assignee: { user: { id: c.userId } } } : {};
    return { data: await this.prisma.maintenanceTask.findMany({ where: { tenantId: c.tenantId, factoryId, ...employeeFilter }, include: { machine: true, assignee: true }, orderBy: [{ status: 'asc' }, { dueAt: 'asc' }] }) };
  }

  async createTask(c: RequestContext, d: CreateMaintenanceTaskDto) {
    return this.createTaskInternal(c, d);
  }

  async createTaskTarget(c: RequestContext, d: CreateMaintenanceTaskDto, policy: A3PwService) {
    return this.createTaskInternal(c, d, policy);
  }

  private async createTaskInternal(c: RequestContext, d: CreateMaintenanceTaskDto,
    policy?: A3PwService) {
    if (!policy && c.roles.includes('Mechanic') && !c.roles.includes('Mechanic Master')) {
      if (c.authorizationMode === 'SHADOW' && this.shadow) {
        // Compare only the old role-name veto. The task's object checks remain
        // unsupported until the A3 machine compiler is implemented.
        void this.shadow.observe({ operationId: 'MachineController.taskMechanicVeto',
          context: c, requiredAll: ['maintenance.write'], requiredAny: [],
          legacyAllowed: false }).catch(() => undefined);
      }
      throw new ForbiddenException('Taskni mexanik-master yoki boshqaruvchi beradi.');
    }
    const factoryId = requireActiveFactoryId(c);
    const before = policy ? null : await Promise.all([this.machineOrThrow(c.tenantId, factoryId, d.machineId), this.prisma.employee.findFirst({ where: { id: d.assigneeMechanicId, tenantId: c.tenantId, factoryId, workProfile: 'MECHANIC', status: 'ACTIVE', deletedAt: null }, include: { user: true } })]);
    if (before && !before[1]) throw new BadRequestException('Faol mexanik topilmadi.');
    const execute = async (tx: Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) await policy.assertMachineForMutation(session, d.machineId,
        'maintenance.task.assign', tx);
      const machine = before?.[0] ?? await tx.machine.findFirst({ where: {
        id: d.machineId, tenantId: c.tenantId, factoryId, status: 'ACTIVE', deletedAt: null } });
      const mechanic = before?.[1] ?? await tx.employee.findFirst({ where: {
        id: d.assigneeMechanicId, tenantId: c.tenantId, factoryId,
        workProfile: 'MECHANIC', status: 'ACTIVE', deletedAt: null }, include: { user: true } });
      if (!machine || !mechanic) throw new BadRequestException('Stanok yoki faol mexanik topilmadi.');
      const task = await tx.maintenanceTask.create({ data: { tenantId: c.tenantId, factoryId, machineId: machine.id, assigneeMechanicId: mechanic.id, type: d.type, priority: d.priority, dueAt: d.dueAt ? new Date(d.dueAt) : null, description: d.description.trim(), createdByUserId: c.userId } });
      if (mechanic.user) await this.notifications.createWithTransaction(tx, { tenantId: c.tenantId, recipientUserId: mechanic.user.id, type: 'MAINTENANCE_TASK_ASSIGNED', title: 'Yangi texnik vazifa', body: `${machine.code}: ${task.description}`, sourceType: 'MaintenanceTask', sourceId: task.id, dedupeKey: `maintenance-task:${task.id}` });
      return task;
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await this.prisma.$transaction((tx) => execute(tx)) };
  }

  async updateTask(c: RequestContext, id: string, d: UpdateMaintenanceTaskDto) {
    return this.updateTaskInternal(c, id, d);
  }

  async updateTaskTarget(c: RequestContext, id: string, d: UpdateMaintenanceTaskDto,
    policy: A3PwService) {
    return this.updateTaskInternal(c, id, d, policy);
  }

  private async updateTaskInternal(c: RequestContext, id: string, d: UpdateMaintenanceTaskDto,
    policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c);
    const before = policy ? null : await this.prisma.maintenanceTask.findFirst({ where: { id, tenantId: c.tenantId, factoryId }, include: { assignee: { include: { user: true } } } });
    if (!policy && !before) throw new NotFoundException('Task topilmadi.');
    if (!policy && c.roles.includes('Mechanic') && before?.assignee.user?.id !== c.userId) throw new NotFoundException('Task topilmadi.');
    if (d.status === MaintenanceTaskStatus.COMPLETED && !d.resolution?.trim()) throw new BadRequestException('Yakunlash uchun resolution majburiy.');
    const execute = async (tx: Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) await policy.assertTaskForMutation(session, id, tx);
      const task = before ?? await tx.maintenanceTask.findFirst({ where: {
        id, tenantId: c.tenantId, factoryId }, include: { assignee: { include: { user: true } } } });
      if (!task) throw new NotFoundException('Task topilmadi.');
      const updated = await tx.maintenanceTask.update({ where: { id }, data: { status: d.status, resolution: d.resolution?.trim(), completedAt: d.status === 'COMPLETED' ? new Date() : null, completedByUserId: d.status === 'COMPLETED' ? c.userId : null } });
      await this.audit.createWithTransaction(tx, { tenantId: c.tenantId, factoryId, userId: c.userId, action: 'MAINTENANCE_TASK_UPDATED', entityType: 'MaintenanceTask', entityId: id, before: { status: task.status, resolution: task.resolution }, after: { status: updated.status, resolution: updated.resolution } });
      return updated;
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await this.prisma.$transaction((tx) => execute(tx)) };
  }

  async createSpecification(c: RequestContext, productId: string, d: CreateMeasurementSpecificationDto) {
    return this.createSpecificationInternal(c, productId, d);
  }

  async createSpecificationTarget(c: RequestContext, productId: string,
    d: CreateMeasurementSpecificationDto, policy: A3PwService) {
    return this.createSpecificationInternal(c, productId, d, policy);
  }

  private async lockSpecificationFactory(c: RequestContext, tx: Prisma.TransactionClient,
    session: PwSession, policy: A3PwService): Promise<string> {
    const scope = policy.scope(session, 'quality.configuration.manage', 'FACTORY');
    const factoryId = requireActiveFactoryId(c);
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Factory" WHERE "id" = ${factoryId}
        AND "tenantId" = ${c.tenantId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (rows.length !== 1 || scope.factoryId !== factoryId)
      throw new NotFoundException('Factory topilmadi.');
    return factoryId;
  }

  private async createSpecificationInternal(c: RequestContext, productId: string,
    d: CreateMeasurementSpecificationDto, policy?: A3PwService) {
    if (!d.metrics.length) throw new BadRequestException('Kamida bitta metrika kerak.');
    for (const m of d.metrics) if (m.min > m.target || m.target > m.max) throw new BadRequestException(`${m.code}: min <= target <= max bo‘lishi kerak.`);
    const execute = async (client: PrismaService | Prisma.TransactionClient,
      session?: PwSession) => {
      const factoryId = policy && session
        ? await this.lockSpecificationFactory(c, client as Prisma.TransactionClient, session, policy)
        : null;
      if (factoryId) {
        const productRows = await (client as Prisma.TransactionClient).$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "Product" WHERE "id" = ${productId}
            AND "tenantId" = ${c.tenantId} AND "deletedAt" IS NULL FOR UPDATE`;
        if (productRows.length !== 1) throw new NotFoundException('Mahsulot topilmadi.');
      } else {
        const product = await client.product.findFirst({ where: {
          id: productId, tenantId: c.tenantId, deletedAt: null } });
        if (!product) throw new NotFoundException('Mahsulot topilmadi.');
      }
      const latest = await client.productMeasurementSpecification.aggregate({ where: {
        tenantId: c.tenantId, productId }, _max: { version: true } });
      const spec = await client.productMeasurementSpecification.create({ data: {
        tenantId: c.tenantId, factoryId, productId, version: (latest._max.version ?? 0) + 1,
        createdByUserId: c.userId, metrics: { create: d.metrics },
      }, include: { metrics: { orderBy: { displayOrder: 'asc' } } } });
      if (factoryId) await this.audit.createWithTransaction(client as Prisma.TransactionClient, {
        tenantId: c.tenantId, factoryId, userId: c.userId,
        action: 'QUALITY_SPECIFICATION_CREATED', entityType: 'ProductMeasurementSpecification',
        entityId: spec.id, after: { productId, version: spec.version,
          status: spec.status, metricCount: spec.metrics.length },
      });
      return spec;
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await execute(this.prisma) };
  }

  async activateSpecification(c: RequestContext, id: string) {
    return this.activateSpecificationInternal(c, id);
  }

  async activateSpecificationTarget(c: RequestContext, id: string, policy: A3PwService) {
    return this.activateSpecificationInternal(c, id, policy);
  }

  private async activateSpecificationInternal(c: RequestContext, id: string,
    policy?: A3PwService) {
    const execute = async (tx: Prisma.TransactionClient, session?: PwSession) => {
      const factoryId = policy && session ? await this.lockSpecificationFactory(c, tx, session, policy) : null;
      const spec = await tx.productMeasurementSpecification.findFirst({ where: {
        id, tenantId: c.tenantId, factoryId, status: MeasurementSpecificationStatus.DRAFT,
        ...(factoryId ? { product: { deletedAt: null } } : {}),
      }, include: { metrics: true } });
      if (!spec || !spec.metrics.length) throw new BadRequestException('Aktivlashtiriladigan draft specification topilmadi.');
      const previous = factoryId ? await tx.productMeasurementSpecification.findFirst({ where: {
        tenantId: c.tenantId, factoryId, productId: spec.productId, status: 'ACTIVE',
      }, select: { id: true, version: true } }) : null;
      await tx.productMeasurementSpecification.updateMany({ where: {
        tenantId: c.tenantId, factoryId, productId: spec.productId, status: 'ACTIVE',
      }, data: { status: 'ARCHIVED' } });
      const activated = await tx.productMeasurementSpecification.update({ where: { id }, data: {
        status: 'ACTIVE', effectiveFrom: new Date(), activatedByUserId: c.userId,
      }, include: { metrics: true } });
      if (factoryId) await this.audit.createWithTransaction(tx, {
        tenantId: c.tenantId, factoryId, userId: c.userId,
        action: 'QUALITY_SPECIFICATION_ACTIVATED', entityType: 'ProductMeasurementSpecification',
        entityId: id, before: { previousActiveId: previous?.id ?? null },
        after: { productId: spec.productId, version: spec.version,
          status: activated.status, metricCount: activated.metrics.length },
      });
      return activated;
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await this.prisma.$transaction((tx) => execute(tx),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }) };
  }

  async configureSlots(c: RequestContext, d: ConfigureInspectionSlotsDto) {
    return this.configureSlotsInternal(c, d);
  }

  async configureSlotsTarget(c: RequestContext, d: ConfigureInspectionSlotsDto,
    policy: A3PwService) {
    return this.configureSlotsInternal(c, d, policy);
  }

  private async configureSlotsInternal(c: RequestContext, d: ConfigureInspectionSlotsDto,
    policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c);
    const slotNumbers = d.slots.map((slot) => slot.slotNumber);
    if (new Set(slotNumbers).size !== 3 || slotNumbers.some((number) => ![1, 2, 3].includes(number))) {
      throw new BadRequestException('To‘liq konfiguratsiyada 1, 2 va 3-slotning har biri bir martadan bo‘lishi kerak.');
    }

    const execute = async (tx: Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) policy.scope(session, 'quality.configuration.manage', 'FACTORY');
      const shift = await tx.workShift.findFirst({ where: { id: d.workShiftId, tenantId: c.tenantId, factoryId, deletedAt: null } });
      if (!shift) throw new BadRequestException('Smena topilmadi yoki faol fabrikaga tegishli emas.');
      for (const slot of d.slots) {
        await tx.inspectionScheduleSlot.upsert({
          where: { tenantId_factoryId_workShiftId_slotNumber: { tenantId: c.tenantId, factoryId, workShiftId: d.workShiftId, slotNumber: slot.slotNumber } },
          create: { tenantId: c.tenantId, factoryId, workShiftId: d.workShiftId, slotNumber: slot.slotNumber, minuteOffset: slot.minuteOffset },
          update: { minuteOffset: slot.minuteOffset },
        });
      }
      return tx.inspectionScheduleSlot.findMany({
        where: { tenantId: c.tenantId, factoryId, workShiftId: d.workShiftId },
        orderBy: { slotNumber: 'asc' },
      });
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await this.prisma.$transaction((tx) => execute(tx),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }) };
  }

  async myRounds(c: RequestContext) {
    const factoryId = requireActiveFactoryId(c); await this.ensureTodayRounds(c.tenantId, factoryId);
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart); dayEnd.setDate(dayEnd.getDate() + 1);
    return { data: await this.prisma.inspectionRound.findMany({ where: { tenantId: c.tenantId, factoryId, scheduledAt: { gte: dayStart, lt: dayEnd }, ...(c.roles.includes('Mechanic') ? { mechanic: { user: { id: c.userId } } } : {}) }, include: { machine: true, productionRun: { include: { productVariant: { include: { product: true } } } }, specification: { include: { metrics: { orderBy: { displayOrder: 'asc' } } } }, measurements: true }, orderBy: { scheduledAt: 'asc' }, take: 200 }) };
  }

  async submitMeasurements(c: RequestContext, id: string, d: SubmitInspectionDto) {
    return this.submitMeasurementsInternal(c, id, d);
  }

  async submitMeasurementsTarget(c: RequestContext, id: string,
    d: SubmitInspectionDto, policy: A3PwService) {
    return this.submitMeasurementsInternal(c, id, d, policy);
  }

  private async submitMeasurementsInternal(c: RequestContext, id: string,
    d: SubmitInspectionDto, policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c); const measuredAt = new Date();
    const execute = async (tx: Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) await policy.assertRoundForMutation(session, id, tx);
      const round = await tx.inspectionRound.findFirst({ where: { id, tenantId: c.tenantId, factoryId }, include: { mechanic: { include: { user: true } }, specification: { include: { metrics: true } } } });
      if (!round) throw new NotFoundException('Inspection round topilmadi.');
      if (policy && round.status !== InspectionRoundStatus.PENDING)
        throw new ConflictException('Inspection round allaqachon yakunlangan.');
      if (!policy && c.roles.includes('Mechanic') && round.mechanic.user?.id !== c.userId) throw new NotFoundException('Inspection round topilmadi.');
      const values = new Map(d.measurements.map((m) => [m.metricId, m.value]));
      if (values.size !== round.specification.metrics.length || round.specification.metrics.some((m) => !values.has(m.id))) throw new BadRequestException('Specificationdagi barcha metrikalar bir marta yuborilishi kerak.');
      await tx.inspectionMeasurement.deleteMany({ where: { tenantId: c.tenantId, roundId: round.id } });
      const failed: Array<{ metricId: string; code: string; value: number; min: string; max: string }> = [];
      for (const metric of round.specification.metrics) {
        const value = values.get(metric.id)!; const ok = new Prisma.Decimal(value).gte(metric.min) && new Prisma.Decimal(value).lte(metric.max);
        await tx.inspectionMeasurement.create({ data: { tenantId: c.tenantId, roundId: round.id, metricId: metric.id, value, target: metric.target, min: metric.min, max: metric.max, isWithinRange: ok, measuredAt } });
        if (!ok) failed.push({ metricId: metric.id, code: metric.code, value, min: metric.min.toString(), max: metric.max.toString() });
      }
      await tx.inspectionRound.update({ where: { id: round.id }, data: { status: failed.length ? InspectionRoundStatus.ATTENTION : InspectionRoundStatus.PASSED, startedAt: round.startedAt ?? measuredAt, completedAt: measuredAt } });
      if (failed.length) await tx.qualityIssue.create({ data: { tenantId: c.tenantId, factoryId, inspectionRoundId: round.id, machineId: round.machineId, productionRunId: round.productionRunId, mechanicEmployeeId: round.mechanicEmployeeId, details: failed, recheckDueAt: new Date(measuredAt.getTime() + 30 * 60_000) } });
      if (round.mechanic.user) {
        const dayStart = new Date(measuredAt); dayStart.setHours(0, 0, 0, 0); const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60_000);
        const slotRounds = await tx.inspectionRound.findMany({ where: { tenantId: c.tenantId, factoryId, mechanicEmployeeId: round.mechanicEmployeeId, scheduleSlotId: round.scheduleSlotId, scheduledAt: { gte: dayStart, lt: dayEnd } }, include: { machine: true } });
        if (slotRounds.length > 0 && slotRounds.every((item) => ['PASSED', 'ATTENTION'].includes(item.id === round.id ? (failed.length ? 'ATTENTION' : 'PASSED') : item.status))) {
          const good = slotRounds.filter((item) => (item.id === round.id ? failed.length === 0 : item.status === 'PASSED')).map((item) => item.machine.code);
          const bad = slotRounds.filter((item) => (item.id === round.id ? failed.length > 0 : item.status === 'ATTENTION')).map((item) => item.machine.code);
          await this.notifications.createWithTransaction(tx, { tenantId: c.tenantId, recipientUserId: round.mechanic.user.id, type: 'INSPECTION_ROUND_SUMMARY', title: 'O‘lchov roundi yakunlandi', body: `Yaxshi (${good.length}): ${good.join(', ') || 'yo‘q'}. Attention (${bad.length}): ${bad.join(', ') || 'yo‘q'}.`, sourceType: 'InspectionScheduleSlot', sourceId: round.scheduleSlotId, dedupeKey: `inspection-summary:${round.mechanicEmployeeId}:${round.scheduleSlotId}:${dayStart.toISOString().slice(0, 10)}` });
        }
      }
      return { roundId: round.id, status: failed.length ? 'ATTENTION' : 'PASSED', failed };
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await this.prisma.$transaction((tx) => execute(tx)) };
  }

  async listIssues(c: RequestContext) { const factoryId = requireActiveFactoryId(c); return { data: await this.prisma.qualityIssue.findMany({ where: { tenantId: c.tenantId, factoryId, status: { not: 'RESOLVED' }, ...(c.roles.includes('Mechanic') ? { mechanic: { user: { id: c.userId } } } : {}) }, include: { machine: true, mechanic: true, productionRun: true, inspectionRound: { include: { specification: { include: { metrics: { orderBy: { displayOrder: 'asc' } } } } } } }, orderBy: { recheckDueAt: 'asc' } }) }; }
  async resolveIssue(c: RequestContext, id: string, d: ResolveQualityIssueDto) {
    return this.resolveIssueInternal(c, id, d);
  }
  async resolveIssueTarget(c: RequestContext, id: string, d: ResolveQualityIssueDto,
    policy: A3PwService) { return this.resolveIssueInternal(c, id, d, policy); }
  private async resolveIssueInternal(c: RequestContext, id: string,
    _d: ResolveQualityIssueDto, policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c);
    const execute = async (client: PrismaService | Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) await policy.assertIssueForMutation(session, id,
        'quality.measurements.write', client as Prisma.TransactionClient);
      const issue = await client.qualityIssue.findFirst({ where: {
        id, tenantId: c.tenantId, factoryId } });
      if (!issue) throw new NotFoundException('Issue topilmadi.');
      if (policy && issue.status === 'RESOLVED') throw new ConflictException('Issue allaqachon hal qilingan.');
      return client.qualityIssue.update({ where: { id }, data: {
        status: QualityIssueStatus.RESOLVED, resolvedAt: new Date(), resolvedByUserId: c.userId } });
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await execute(this.prisma) };
  }
  async recheckIssue(c: RequestContext, id: string, d: SubmitInspectionDto) {
    return this.recheckIssueInternal(c, id, d);
  }

  async recheckIssueTarget(c: RequestContext, id: string, d: SubmitInspectionDto,
    policy: A3PwService) {
    return this.recheckIssueInternal(c, id, d, policy);
  }

  private async recheckIssueInternal(c: RequestContext, id: string,
    d: SubmitInspectionDto, policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c); const now = new Date();
    const execute = async (tx: Prisma.TransactionClient, session?: PwSession) => {
      if (policy && session) await policy.assertIssueForMutation(session, id,
        'quality.measurements.write', tx);
      const issue = await tx.qualityIssue.findFirst({ where: { id, tenantId: c.tenantId, factoryId, status: { in: ['ATTENTION', 'RECHECK_DUE'] } }, include: { inspectionRound: { include: { specification: { include: { metrics: true } } } }, mechanic: { include: { user: true } }, machine: true } });
      if (!issue) throw new NotFoundException('Recheck kutilayotgan issue topilmadi.');
      if (!policy && c.roles.includes('Mechanic') && issue.mechanic.user?.id !== c.userId) throw new NotFoundException('Issue topilmadi.');
      const metrics = issue.inspectionRound.specification.metrics; const values = new Map(d.measurements.map((m) => [m.metricId, m.value]));
      if (values.size !== metrics.length || metrics.some((m) => !values.has(m.id))) throw new BadRequestException('Barcha metrikalar yuborilishi kerak.');
      const round = await tx.inspectionRound.create({ data: { tenantId: c.tenantId, factoryId, machineId: issue.machineId, productionRunId: issue.productionRunId, mechanicEmployeeId: issue.mechanicEmployeeId, specificationId: issue.inspectionRound.specificationId, scheduleSlotId: issue.inspectionRound.scheduleSlotId, scheduledAt: issue.recheckDueAt, startedAt: now, dedupeKey: `quality-recheck:${issue.id}` } });
      const failed: string[] = [];
      for (const metric of metrics) {
        const value = values.get(metric.id)!; const ok = new Prisma.Decimal(value).gte(metric.min) && new Prisma.Decimal(value).lte(metric.max);
        await tx.inspectionMeasurement.create({ data: { tenantId: c.tenantId, roundId: round.id, metricId: metric.id, value, target: metric.target, min: metric.min, max: metric.max, isWithinRange: ok, measuredAt: now } });
        if (!ok) failed.push(metric.code);
      }
      await tx.inspectionRound.update({ where: { id: round.id }, data: { status: failed.length ? 'ATTENTION' : 'PASSED', completedAt: now } });
      const updated = await tx.qualityIssue.update({ where: { id: issue.id }, data: failed.length ? { status: 'ESCALATED', details: { recheckFailedMetrics: failed } } : { status: 'RESOLVED', resolvedAt: now, resolvedByUserId: c.userId } });
      if (failed.length) {
        const masters = await tx.user.findMany({ where: { tenantId: c.tenantId, status: 'ACTIVE', deletedAt: null, roles: { some: { role: { name: 'Mechanic Master' } } }, factoryAccesses: { some: { factoryId } } }, select: { id: true } });
        for (const master of masters) await this.notifications.createWithTransaction(tx, { tenantId: c.tenantId, recipientUserId: master.id, type: 'QUALITY_RECHECK_ESCALATED', title: 'O‘lchov muammosi saqlanib qoldi', body: `${issue.machine.code}: ${failed.join(', ')}`, sourceType: 'QualityIssue', sourceId: issue.id, dedupeKey: `quality-escalated:${issue.id}:${master.id}` });
      }
      return { issue: updated, recheckRoundId: round.id, failed };
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await this.prisma.$transaction((tx) => execute(tx)) };
  }
  async holdRun(c: RequestContext, id: string) { return this.holdRunInternal(c, id); }
  async holdRunTarget(c: RequestContext, id: string, policy: A3PwService) {
    return this.holdRunInternal(c, id, policy);
  }
  private async holdRunInternal(c: RequestContext, id: string, policy?: A3PwService) {
    const factoryId = requireActiveFactoryId(c);
    const execute = async (client: PrismaService | Prisma.TransactionClient, session?: PwSession) => {
      const locked = policy && session ? await policy.assertIssueForMutation(session,
        id, 'production.run.hold', client as Prisma.TransactionClient, true) : null;
      const issue = await client.qualityIssue.findFirst({ where: {
        id, tenantId: c.tenantId, factoryId } });
      if (!issue) throw new NotFoundException('Issue topilmadi.');
      if (policy) {
        const changed = await client.productionRun.updateMany({ where: {
          id: locked!.productionRunId, tenantId: c.tenantId, factoryId,
          status: ProductionRunStatus.RUNNING }, data: { status: ProductionRunStatus.HOLD } });
        if (changed.count !== 1) throw new ConflictException('Run faol holatda emas.');
        await this.audit.createWithTransaction(client as Prisma.TransactionClient, {
          tenantId: c.tenantId, factoryId, userId: c.userId,
          action: 'QUALITY_ISSUE_RUN_HELD', entityType: 'ProductionRun',
          entityId: locked!.productionRunId,
          before: { status: ProductionRunStatus.RUNNING },
          after: { status: ProductionRunStatus.HOLD, qualityIssueId: id },
        });
      } else await client.productionRun.update({ where: { id: issue.productionRunId },
        data: { status: ProductionRunStatus.HOLD } });
      return { productionRunId: issue.productionRunId, status: 'HOLD' as const };
    };
    return { data: policy ? await policy.authorizedTransaction(c, execute)
      : await execute(this.prisma) };
  }

  async prepareTodayRoundsTarget(c: RequestContext, policy: A3PwService): Promise<number> {
    const factoryId = requireActiveFactoryId(c);
    return policy.authorizedTransaction(c, async (tx, session) => {
      const scope = policy.scope(session, 'quality.view', 'MACHINE');
      const factory = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Factory" WHERE "id" = ${factoryId}
          AND "tenantId" = ${c.tenantId} AND "deletedAt" IS NULL FOR SHARE`;
      if (factory.length !== 1) throw new NotFoundException('Factory topilmadi.');
      return this.ensureTodayRounds(c.tenantId, factoryId, tx, scope, policy, session);
    });
  }

  private async ensureTodayRounds(tenantId: string, factoryId: string,
    client: PrismaService | Prisma.TransactionClient = this.prisma,
    scope?: ReturnType<A3PwService['scope']>, policy?: A3PwService,
    session?: PwSession): Promise<number> {
    const runs = await client.productionRun.findMany({ where: {
      ...(scope ? pwWhere.run(scope) : { tenantId, factoryId }),
      status: { in: ['PLANNED', 'RUNNING', 'HOLD'] },
    }, include: { productVariant: true, workShift: { include: { inspectionSlots: true } } } });
    const day = new Date(); day.setHours(0, 0, 0, 0);
    let created = 0;
    for (const run of runs) {
      if (scope?.kind === 'ASSIGNED' && policy && session) {
        try { await policy.assertRunForMutation(session, run.id, 'quality.view',
          client as Prisma.TransactionClient); }
        catch (error) { if (error instanceof NotFoundException) continue; throw error; }
      }
      const spec = await client.productMeasurementSpecification.findFirst({ where: {
        tenantId, factoryId: scope ? factoryId : null,
        productId: run.productVariant.productId, status: 'ACTIVE',
        effectiveFrom: { lte: new Date() },
      }, orderBy: { version: 'desc' } });
      if (!spec) {
        if (scope) throw new ConflictException('Factory uchun faol o‘lchov spetsifikatsiyasi sozlanmagan.');
        continue;
      }
      for (const slot of run.workShift.inspectionSlots) {
        const scheduledAt = new Date(day.getTime() + (run.workShift.startMinute + slot.minuteOffset) * 60_000);
        const dedupeKey = `${run.id}:${day.toISOString().slice(0, 10)}:${slot.id}`;
        await client.inspectionRound.upsert({ where: { tenantId_dedupeKey: { tenantId, dedupeKey } }, update: {}, create: { tenantId, factoryId, machineId: run.machineId, productionRunId: run.id, mechanicEmployeeId: run.mechanicEmployeeId, specificationId: spec.id, scheduleSlotId: slot.id, scheduledAt, dedupeKey } });
        created++;
      }
    }
    return created;
  }

  private async machineOrThrow(tenantId: string, factoryId: string, id: string) {
    const machine = await this.prisma.machine.findFirst({ where: { id, tenantId, factoryId, deletedAt: null } });
    if (!machine) throw new NotFoundException('Stanok topilmadi.');
    return machine;
  }
}
