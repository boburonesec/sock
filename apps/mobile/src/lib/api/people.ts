import type {
  ApiCollection,
  ApiItem,
  AppNotification,
  AttendanceOverview,
  AuditLogEntry,
  Employee,
  EmployeePayload,
  ProductionStage,
  ReportsOverview,
  TelegramLinkTokenCreated,
  WorkShiftSetting,
} from "@paypoq/shared";

import { apiClient, emptyPost, jsonBody, type ApiClientOptions } from "@/lib/api/client";
import { invalidationGroups, queryKeys } from "@/lib/api/query-keys";
import { useContextQuery } from "@/shared/hooks/use-context-query";
import { useGuardedMutation } from "@/shared/hooks/use-guarded-mutation";

const id = (value: string) => encodeURIComponent(value);

export const peopleApi = {
  getEmployees: (options?: ApiClientOptions) => apiClient<ApiCollection<Employee>>("/employees", options),
  createEmployee: (payload: EmployeePayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<Employee>>("/employees", jsonBody("POST", payload, options)),
  updateEmployee: (employeeId: string, payload: EmployeePayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<Employee>>(`/employees/${id(employeeId)}`, jsonBody("PATCH", payload, options)),
  inactivateEmployee: (employeeId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<Employee>>(`/employees/${id(employeeId)}/inactivate`, emptyPost(options)),
  createEmployeeLinkToken: (employeeId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<TelegramLinkTokenCreated>>(`/telegram/link-tokens/employees/${id(employeeId)}`, emptyPost(options)),
  createMyLinkToken: (options?: ApiClientOptions) =>
    apiClient<ApiItem<TelegramLinkTokenCreated>>("/telegram/link-tokens/me", emptyPost(options)),
  getStages: (options?: ApiClientOptions) => apiClient<ApiCollection<ProductionStage>>("/product/stages", options),
  getWorkShifts: (options?: ApiClientOptions) =>
    apiClient<ApiCollection<WorkShiftSetting>>("/settings/work-shifts", options),
  getAttendance: (month: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<AttendanceOverview>>(`/attendance/overview?month=${id(month)}`, options),
  getReports: (options?: ApiClientOptions) => apiClient<ApiItem<ReportsOverview>>("/reports/overview", options),
  getAuditLogs: (limit: number, options?: ApiClientOptions) =>
    apiClient<ApiCollection<AuditLogEntry>>(`/audit/logs?limit=${limit}`, options),
  getNotifications: (options?: ApiClientOptions) => apiClient<ApiCollection<AppNotification>>("/notifications", options),
  markNotificationRead: (notificationId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<{ id: string; readAt: string }>>(`/notifications/${id(notificationId)}/read`, { ...options, method: "PATCH" }),
};

export function useEmployeesQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.employees.list(),
    queryFn: async (options) => (await peopleApi.getEmployees(options)).data,
  });
}

export function useStagesQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.employees.stages(),
    queryFn: async (options) => (await peopleApi.getStages(options)).data,
  });
}

export function useWorkShiftsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.employees.workShifts(),
    queryFn: async (options) => (await peopleApi.getWorkShifts(options)).data,
  });
}

export function useAttendanceQuery(month: string, enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.attendance.overview(month),
    queryFn: async (options) => (await peopleApi.getAttendance(month, options)).data,
  });
}

export function useReportsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.reports.overview(),
    queryFn: async (options) => (await peopleApi.getReports(options)).data,
  });
}

export const AUDIT_LOG_LIMIT = 100;

export function useAuditLogsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.audit.logs(),
    queryFn: async (options) => (await peopleApi.getAuditLogs(AUDIT_LOG_LIMIT, options)).data,
  });
}

export function useNotificationsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.notifications.list(),
    queryFn: async (options) => (await peopleApi.getNotifications(options)).data,
  });
}

export function useSaveEmployee() {
  return useGuardedMutation({
    mutationFn: async (
      { employeeId, payload }: { employeeId?: string; payload: EmployeePayload },
      options: ApiClientOptions,
    ) =>
      (employeeId
        ? await peopleApi.updateEmployee(employeeId, payload, options)
        : await peopleApi.createEmployee(payload, options)
      ).data,
    invalidate: invalidationGroups.employees,
  });
}

export function useInactivateEmployee() {
  return useGuardedMutation({
    mutationFn: async (employeeId: string, options: ApiClientOptions) =>
      (await peopleApi.inactivateEmployee(employeeId, options)).data,
    invalidate: invalidationGroups.employees,
  });
}

export function useEmployeeLinkToken() {
  return useGuardedMutation({
    mutationFn: async (employeeId: string, options: ApiClientOptions) =>
      (await peopleApi.createEmployeeLinkToken(employeeId, options)).data,
    invalidate: [],
  });
}

export function useMyLinkToken() {
  return useGuardedMutation({
    mutationFn: async (_: void, options: ApiClientOptions) => (await peopleApi.createMyLinkToken(options)).data,
    invalidate: [],
  });
}

export function useMarkNotificationRead() {
  return useGuardedMutation({
    mutationFn: async (notificationId: string, options: ApiClientOptions) =>
      (await peopleApi.markNotificationRead(notificationId, options)).data,
    invalidate: invalidationGroups.notifications,
  });
}
