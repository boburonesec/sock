import type {
  ApiCollection,
  ApiItem,
  Client,
  ClientDebt,
  ClientPayload,
  ClientPayment,
  CreateClientPaymentPayload,
  CreateSalesOrderPayload,
  DeliverSalesOrderPayload,
  ProductPrice,
  ReverseClientPaymentPayload,
  SalesOrder,
  TelegramLinkTokenCreated,
} from "@paypoq/shared";

import { apiClient, emptyPost, jsonBody, type ApiClientOptions } from "@/lib/api/client";
import { invalidationGroups, queryKeys } from "@/lib/api/query-keys";
import { useContextQuery } from "@/shared/hooks/use-context-query";
import { useGuardedMutation } from "@/shared/hooks/use-guarded-mutation";

const id = (value: string) => encodeURIComponent(value);

export const salesApi = {
  getClients: (options?: ApiClientOptions) => apiClient<ApiCollection<Client>>("/sales/clients", options),
  createClient: (payload: ClientPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<Client>>("/sales/clients", jsonBody("POST", payload, options)),
  updateClient: (clientId: string, payload: ClientPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<Client>>(`/sales/clients/${id(clientId)}`, jsonBody("PATCH", payload, options)),
  archiveClient: (clientId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<Client>>(`/sales/clients/${id(clientId)}/archive`, emptyPost(options)),
  createClientLinkToken: (clientId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<TelegramLinkTokenCreated>>(
      `/telegram/link-tokens/clients/${id(clientId)}`,
      emptyPost(options),
    ),
  getOrders: (options?: ApiClientOptions) => apiClient<ApiCollection<SalesOrder>>("/sales/orders", options),
  createOrder: (payload: CreateSalesOrderPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<SalesOrder>>("/sales/orders", jsonBody("POST", payload, options)),
  updateOrder: (orderId: string, payload: CreateSalesOrderPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<SalesOrder>>(`/sales/orders/${id(orderId)}`, jsonBody("PATCH", payload, options)),
  cancelOrder: (orderId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<SalesOrder>>(`/sales/orders/${id(orderId)}/cancel`, emptyPost(options)),
  deliverOrder: (orderId: string, payload: DeliverSalesOrderPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<SalesOrder>>(`/sales/orders/${id(orderId)}/deliver`, jsonBody("POST", payload, options)),
  returnDelivery: (orderId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<SalesOrder>>(
      `/sales/orders/${id(orderId)}/return-delivery`,
      emptyPost(options),
    ),
  getPayments: (options?: ApiClientOptions) => apiClient<ApiCollection<ClientPayment>>("/sales/payments", options),
  createPayment: (payload: CreateClientPaymentPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<ClientPayment>>("/sales/payments", jsonBody("POST", payload, options)),
  reversePayment: (paymentId: string, payload: ReverseClientPaymentPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<ClientPayment>>(`/sales/payments/${id(paymentId)}/reverse`, jsonBody("POST", payload, options)),
  getDebts: (options?: ApiClientOptions) => apiClient<ApiCollection<ClientDebt>>("/sales/debts", options),
  getActivePrice: (variantId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<ProductPrice | null>>(`/product/variants/${id(variantId)}/active-price`, options),
};

export function useClientsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.sales.clients(),
    queryFn: async (options) => (await salesApi.getClients(options)).data,
  });
}

export function useOrdersQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.sales.orders(),
    queryFn: async (options) => (await salesApi.getOrders(options)).data,
  });
}

export function useSalesPaymentsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.sales.payments(),
    queryFn: async (options) => (await salesApi.getPayments(options)).data,
  });
}

export function useClientDebtsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.sales.debts(),
    queryFn: async (options) => (await salesApi.getDebts(options)).data,
  });
}

/** Historical price lookup: the API stores the price on the order line. */
export function useActivePriceQuery(variantId: string) {
  return useContextQuery({
    enabled: Boolean(variantId),
    queryKey: queryKeys.sales.activePrice(variantId),
    contextScope: "tenant",
    queryFn: async (options) => (await salesApi.getActivePrice(variantId, options)).data,
  });
}

export function useSaveClient() {
  return useGuardedMutation({
    mutationFn: async (
      { clientId, payload }: { clientId?: string; payload: ClientPayload },
      options: ApiClientOptions,
    ) =>
      (clientId
        ? await salesApi.updateClient(clientId, payload, options)
        : await salesApi.createClient(payload, options)
      ).data,
    invalidate: invalidationGroups.sales,
  });
}

export function useArchiveClient() {
  return useGuardedMutation({
    mutationFn: async (clientId: string, options: ApiClientOptions) =>
      (await salesApi.archiveClient(clientId, options)).data,
    invalidate: invalidationGroups.sales,
  });
}

export function useClientLinkToken() {
  return useGuardedMutation({
    mutationFn: async (clientId: string, options: ApiClientOptions) =>
      (await salesApi.createClientLinkToken(clientId, options)).data,
    invalidate: [],
  });
}

export function useSaveOrder() {
  return useGuardedMutation({
    mutationFn: async (
      { orderId, payload }: { orderId?: string; payload: CreateSalesOrderPayload },
      options: ApiClientOptions,
    ) =>
      (orderId
        ? await salesApi.updateOrder(orderId, payload, options)
        : await salesApi.createOrder(payload, options)
      ).data,
    invalidate: invalidationGroups.sales,
  });
}

export function useCancelOrder() {
  return useGuardedMutation({
    mutationFn: async (orderId: string, options: ApiClientOptions) =>
      (await salesApi.cancelOrder(orderId, options)).data,
    invalidate: invalidationGroups.sales,
  });
}

export function useDeliverOrder() {
  return useGuardedMutation({
    mutationFn: async (
      { orderId, payload }: { orderId: string; payload: DeliverSalesOrderPayload },
      options: ApiClientOptions,
    ) => (await salesApi.deliverOrder(orderId, payload, options)).data,
    invalidate: invalidationGroups.salesDelivery,
  });
}

export function useReturnDelivery() {
  return useGuardedMutation({
    mutationFn: async (orderId: string, options: ApiClientOptions) =>
      (await salesApi.returnDelivery(orderId, options)).data,
    invalidate: invalidationGroups.salesDelivery,
  });
}

export function useCreateClientPayment() {
  return useGuardedMutation({
    mutationFn: async (payload: CreateClientPaymentPayload, options: ApiClientOptions) =>
      (await salesApi.createPayment(payload, options)).data,
    invalidate: invalidationGroups.sales,
  });
}

export function useReverseClientPayment() {
  return useGuardedMutation({
    mutationFn: async (
      { paymentId, reason }: { paymentId: string; reason: string },
      options: ApiClientOptions,
    ) => (await salesApi.reversePayment(paymentId, { reason }, options)).data,
    invalidate: invalidationGroups.sales,
  });
}
