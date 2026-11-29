'use client';

import { Inbox, QrCode } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/features/ui/components/badge';
import type { PaymentOrder, PaymentOrderStatus } from '@/lib/api/types';
import { formatDateTime } from '@/lib/utils/format';

interface PaymentOrderHistoryProps {
  orders: PaymentOrder[];
  onResumeOrder: (order: PaymentOrder) => void;
}

function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
}

function orderTone(status: PaymentOrderStatus): 'green' | 'amber' | 'red' | 'gray' {
  switch (status) {
    case 'PAID':
      return 'green';
    case 'PENDING':
    case 'UNDERPAID':
      return 'amber';
    case 'CANCELLED':
    case 'REFUNDED':
      return 'red';
    case 'EXPIRED':
    default:
      return 'gray';
  }
}

export function PaymentOrderHistory({
  orders,
  onResumeOrder,
}: PaymentOrderHistoryProps) {
  const t = useTranslations('Vip');

  if (orders.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 space-y-3 text-center">
        <div className="w-14 h-14 bg-gray-100 rounded-full flex items-center justify-center text-gray-400">
          <Inbox className="w-7 h-7" />
        </div>
        <p className="text-sm font-medium text-gray-500">{t('historyEmpty')}</p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-gray-100">
      {orders.map((ord) => {
        const canResume =
          (ord.status === 'PENDING' || ord.status === 'UNDERPAID') &&
          new Date(ord.expiresAt).getTime() > Date.now();

        return (
          <div
            key={ord.id}
            className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-extrabold text-[#11321e] text-sm">
                  #{ord.orderCode}
                </span>
                <span className="text-sm font-bold text-[#215b3b]">
                  · {t(`planLabel.${ord.plan}`)}
                </span>
                <span className="text-sm font-extrabold text-gray-800">
                  · {formatVnd(ord.amount)}
                </span>
              </div>
              <p className="text-xs text-gray-500">
                {formatDateTime(ord.createdAt)}
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              {canResume && (
                <button
                  type="button"
                  onClick={() => onResumeOrder(ord)}
                  className="px-3.5 py-1.5 rounded-xl bg-[#aadd4a] hover:bg-[#99cc33] text-[#11321e] text-xs font-black inline-flex items-center gap-1.5 transition-colors"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>{t('resumeQrButton')}</span>
                </button>
              )}
              <Badge
                tone={orderTone(ord.status)}
                className="px-3 py-1 font-bold rounded-xl text-xs"
              >
                {t(`orderStatus.${ord.status}`)}
              </Badge>
            </div>
          </div>
        );
      })}
    </div>
  );
}
