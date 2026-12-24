import type { ApiDateTime, ProductVariantReference, UserReference } from "./common.ts";

/** Wave 2 — Sales contracts. Mirrors apps/api/src/modules/sales/sales.types.ts. */

export const PAYMENT_METHODS = ["CASH", "TRANSFER", "OTHER"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const paymentMethodLabel: Record<PaymentMethod, string> = {
  CASH: "Naqd",
  TRANSFER: "Bank o‘tkazma",
  OTHER: "Boshqa",
};

export interface Client {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  status: string;
}

export interface ClientPayload {
  name: string;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
}

export interface SalesOrderItem {
  id: string;
  quantity: number;
  unitPrice: string;
  totalPrice: string;
  productVariant: ProductVariantReference;
}

export interface SalesOrder {
  id: string;
  orderNumber: string;
  status: string;
  deadline: ApiDateTime | null;
  totalAmount: string;
  paymentStatus: string;
  createdAt: ApiDateTime;
  updatedAt: ApiDateTime;
  cancelledAt: ApiDateTime | null;
  closedAt: ApiDateTime | null;
  client: Client;
  createdBy: UserReference | null;
  items: SalesOrderItem[];
}

export interface CreateSalesOrderItemPayload {
  productVariantId: string;
  quantity: number;
  /** Omitted/null → the API applies the active (historical) price. */
  unitPrice?: string | null;
}

export interface CreateSalesOrderPayload {
  clientId: string;
  deadline?: string | null;
  note?: string | null;
  items: CreateSalesOrderItemPayload[];
}

export type UpdateSalesOrderPayload = CreateSalesOrderPayload;

export interface DeliverSalesOrderPayload {
  /** Factory logistics/courier cost — recorded as a paid expense, not client debt. */
  deliveryCost?: string | null;
  deliveryCostNote?: string | null;
}

export interface ClientPayment {
  id: string;
  amount: string;
  method: string;
  paymentDate: ApiDateTime;
  note: string | null;
  reversedAt: ApiDateTime | null;
  reversalReason: string | null;
  createdAt: ApiDateTime;
  client: Client;
  recordedBy: UserReference | null;
  reversedBy: UserReference | null;
  allocations: Array<{ id: string; amount: string; order: { id: string; orderNumber: string } }>;
}

export interface CreateClientPaymentPayload {
  clientId: string;
  amount: string;
  method: PaymentMethod;
  paymentDate?: string | null;
  note?: string | null;
  allocations: Array<{ orderId: string; amount: string }>;
}

export interface ReverseClientPaymentPayload {
  reason: string;
}

export interface ClientDebt {
  client: Client;
  totalOrders: string;
  totalPaid: string;
  debt: string;
}

export interface ProductPrice {
  id: string;
  productId: string;
  productVariantId: string | null;
  amount: string;
  effectiveFrom: ApiDateTime;
  effectiveTo: ApiDateTime | null;
  createdAt: ApiDateTime;
}

export interface TelegramLinkTokenCreated {
  id: string;
  code: string;
  targetType: "EMPLOYEE" | "CLIENT" | "USER";
  targetId: string;
  expiresAt: ApiDateTime;
  createdAt: ApiDateTime;
}

/**
 * Order action availability. Same status rules as Web
 * (`apps/web/src/features/sales/orders/components/order-details-drawer.tsx`);
 * the API re-validates every transition.
 */
export function isOrderDeliverable(status: string): boolean {
  return !["DRAFT", "CANCELLED", "DELIVERED", "CLOSED"].includes(status);
}

export function isOrderEditable(status: string): boolean {
  return ["DRAFT", "CONFIRMED", "WAITING_PRODUCTION", "READY"].includes(status);
}

export function isOrderReturnable(status: string): boolean {
  return status === "DELIVERED";
}

/** Orders a payment may be allocated to (Web payment-create drawer rule). */
export function isOrderPayable(status: string): boolean {
  return !["DRAFT", "CANCELLED"].includes(status);
}
