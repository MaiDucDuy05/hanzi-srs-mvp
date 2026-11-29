import { apiFetch, unwrap } from '../client';
import type {
  Paginated,
  PaymentOrder,
  PaymentOrderStatus,
  PaymentOrderStatusResponse,
  PaymentTransaction,
  PlansOverviewResponse,
  Single,
  TransactionReconcileStatus,
  VipPackagePlan,
} from '../types';
import { toQuery } from './utils';

export const paymentApi = {
  getPlans: () =>
    unwrap(apiFetch<Single<PlansOverviewResponse>>('/payments/plans')),

  createOrder: (plan: VipPackagePlan) =>
    unwrap(
      apiFetch<Single<PaymentOrder>>('/payments/orders', {
        method: 'POST',
        body: JSON.stringify({ plan }),
      }),
    ),

  myOrders: (
    params: { page?: number; limit?: number; status?: PaymentOrderStatus } = {},
  ) =>
    apiFetch<Paginated<PaymentOrder>>(
      `/payments/orders/my${toQuery({ limit: 20, ...params })}`,
    ),

  getOrderStatus: (orderCode: string) =>
    unwrap(
      apiFetch<Single<PaymentOrderStatusResponse>>(
        `/payments/orders/${encodeURIComponent(orderCode)}/status`,
      ),
    ),

  cancelOrder: (orderCode: string) =>
    unwrap(
      apiFetch<Single<PaymentOrder>>(
        `/payments/orders/${encodeURIComponent(orderCode)}/cancel`,
        { method: 'POST' },
      ),
    ),
};

export const adminPaymentsApi = {
  listOrders: (
    params: {
      page?: number;
      limit?: number;
      status?: PaymentOrderStatus | '';
      plan?: VipPackagePlan | '';
      search?: string;
    } = {},
  ) =>
    apiFetch<Paginated<PaymentOrder>>(
      `/admin/payments/orders${toQuery({ limit: 20, ...params })}`,
    ),

  listTransactions: (
    params: {
      page?: number;
      limit?: number;
      reconcileStatus?: TransactionReconcileStatus | '';
      search?: string;
    } = {},
  ) =>
    apiFetch<Paginated<PaymentTransaction>>(
      `/admin/payments/transactions${toQuery({ limit: 20, ...params })}`,
    ),

  reconcileTransaction: (
    txId: string,
    body: {
      orderCode?: string;
      userId?: string;
      plan?: VipPackagePlan;
      note?: string;
    },
  ) =>
    unwrap(
      apiFetch<Single<{ orderCode: string; vipExpiresAt: string }>>(
        `/admin/payments/transactions/${encodeURIComponent(txId)}/reconcile`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      ),
    ),
};
