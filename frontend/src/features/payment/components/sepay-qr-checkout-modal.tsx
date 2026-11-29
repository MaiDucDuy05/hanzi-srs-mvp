'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { Modal } from '@/features/ui/components/modal';
import { paymentApi } from '@/lib/api/endpoints/payment';
import type { PaymentOrder, PaymentOrderStatusResponse } from '@/lib/api/types';
import { formatDateTime } from '@/lib/utils/format';

interface SepayQrCheckoutModalProps {
  order: PaymentOrder | null;
  open: boolean;
  onClose: () => void;
  onPaidSuccess: () => void;
  onRecreateOrder: () => void;
  onOrderChanged: () => void;
}

function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
}

export function SepayQrCheckoutModal({
  order,
  open,
  onClose,
  onPaidSuccess,
  onRecreateOrder,
  onOrderChanged,
}: SepayQrCheckoutModalProps) {
  const t = useTranslations('Vip');
  const [liveStatus, setLiveStatus] =
    useState<PaymentOrderStatusResponse | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [remainingSec, setRemainingSec] = useState<number>(0);
  const [cancelling, setCancelling] = useState(false);

  const currentStatus = liveStatus?.status ?? order?.status ?? 'PENDING';
  const meta = liveStatus?.paymentMeta ?? order?.paymentMeta ?? null;
  const amount = liveStatus?.amount ?? order?.amount ?? 0;
  const paidAmount = liveStatus?.paidAmount ?? order?.paidAmount ?? 0;
  const remainingAmount = Math.max(0, amount - paidAmount);

  useEffect(() => {
    setLiveStatus(null);
  }, [order?.orderCode]);

  // Countdown đồng hồ hết hạn QR
  useEffect(() => {
    if (!open || !order) return;
    const updateRemaining = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(order.expiresAt).getTime() - Date.now()) / 1000),
      );
      setRemainingSec(diff);
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [open, order]);

  // Polling trạng thái đơn mỗi 3 giây
  useEffect(() => {
    if (!open || !order) return;
    if (currentStatus !== 'PENDING' && currentStatus !== 'UNDERPAID') return;

    let active = true;
    const poll = async () => {
      try {
        const res = await paymentApi.getOrderStatus(order.orderCode);
        if (!active) return;
        setLiveStatus(res);
        if (res.status === 'PAID') {
          onPaidSuccess();
          onOrderChanged();
        } else if (res.status === 'EXPIRED') {
          onOrderChanged();
        }
      } catch {
        // Ignore transient network errors during polling
      }
    };

    void poll();
    const interval = setInterval(() => void poll(), 3000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [open, order, currentStatus, onPaidSuccess, onOrderChanged]);

  if (!order) return null;

  const copyText = async (key: string, val?: string) => {
    if (!val) return;
    await navigator.clipboard.writeText(val);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const handleCancelOrder = async () => {
    setCancelling(true);
    try {
      await paymentApi.cancelOrder(order.orderCode);
      onOrderChanged();
      onClose();
    } finally {
      setCancelling(false);
    }
  };

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      noPadding
      hideCloseButton
      className="overflow-hidden rounded-[2rem] border border-[#eaf3c5]"
    >
      <div className="bg-gradient-to-r from-[#11321e] to-[#215b3b] px-6 py-4 text-white flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wider text-[#aadd4a] font-bold">
            {t('checkoutModalSubtitle')}
          </p>
          <h3 className="text-lg sm:text-xl font-black font-heading">
            {t('checkoutModalTitle', { plan: t(`planLabel.${order.plan}`) })}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="shrink-0 p-2 rounded-full hover:bg-white/10 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-5 sm:p-7 bg-white">
        {currentStatus === 'PAID' ? (
          <div className="text-center py-8 space-y-4">
            <div className="mx-auto w-20 h-20 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <CheckCircle2 className="w-12 h-12" />
            </div>
            <h4 className="text-2xl font-black text-[#11321e]">
              {t('paymentSuccessTitle')}
            </h4>
            <p className="text-sm text-gray-600 max-w-md mx-auto">
              {t('paymentSuccessDesc')}
            </p>
            {liveStatus?.vipExpiresAt && (
              <p className="inline-block bg-[#fbfbe9] border border-[#dde8a6] text-[#11321e] font-bold text-sm px-4 py-2 rounded-xl">
                {t('vipValidUntilLabel', {
                  date: formatDateTime(liveStatus.vipExpiresAt),
                })}
              </p>
            )}
            <div className="pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-8 py-3.5 rounded-2xl bg-[#aadd4a] hover:bg-[#99cc33] text-[#11321e] font-black text-sm transition-all"
              >
                {t('startLearningNow')}
              </button>
            </div>
          </div>
        ) : currentStatus === 'EXPIRED' || remainingSec === 0 ? (
          <div className="text-center py-8 space-y-4">
            <div className="mx-auto w-16 h-16 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center">
              <Clock className="w-9 h-9" />
            </div>
            <h4 className="text-xl font-black text-[#11321e]">
              {t('orderExpiredTitle')}
            </h4>
            <p className="text-sm text-gray-500 max-w-md mx-auto">
              {t('orderExpiredDesc')}
            </p>
            <button
              type="button"
              onClick={onRecreateOrder}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#11321e] text-white font-bold text-sm hover:bg-[#215b3b]"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t('recreateQrButton')}</span>
            </button>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-[270px_1fr] items-start">
            {/* Left: VietQR */}
            <div className="flex flex-col items-center bg-[#fbfbf8] rounded-3xl p-5 border border-gray-100">
              {meta?.qrUrl ? (
                <img
                  src={meta.qrUrl}
                  alt={`VietQR ${order.orderCode}`}
                  className="w-52 h-52 sm:w-56 sm:h-56 aspect-square object-contain rounded-2xl bg-white p-2 shadow-sm border border-gray-100"
                />
              ) : (
                <div className="w-52 h-52 flex items-center justify-center text-gray-400 text-sm">
                  QR unavailable
                </div>
              )}

              <div className="mt-4 flex items-center justify-center gap-2 text-xs font-bold text-emerald-700 bg-emerald-50 px-3.5 py-2 rounded-full text-center">
                <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                <span>{t('waitingPaymentRealtime')}</span>
              </div>

              <div className="mt-2 flex items-center gap-1.5 text-xs text-gray-500 font-medium">
                <Clock className="w-3.5 h-3.5" />
                <span>
                  {t('qrExpiresIn')}:{' '}
                  <strong className="text-[#11321e]">
                    {mm}:{ss}
                  </strong>
                </span>
              </div>

              {meta?.qrUrl && (
                <a
                  href={meta.qrUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#215b3b] hover:underline"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('openQrImage')}</span>
                </a>
              )}
            </div>

            {/* Right: Bank Transfer Info */}
            <div className="space-y-3">
              {currentStatus === 'UNDERPAID' && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                  <div>
                    <p className="font-bold">{t('underpaidTitle')}</p>
                    <p className="mt-0.5">
                      {t('underpaidDesc', {
                        paid: formatVnd(paidAmount),
                        remaining: formatVnd(remainingAmount),
                      })}
                    </p>
                  </div>
                </div>
              )}

              {[
                { label: t('bankLabel'), key: 'bank', value: meta?.bankCode },
                {
                  label: t('accountNameLabel'),
                  key: 'accName',
                  value: meta?.accountName,
                },
                {
                  label: t('accountNumberLabel'),
                  key: 'accNum',
                  value: meta?.accountNumber,
                  copyable: true,
                },
                {
                  label: t('amountLabel'),
                  key: 'amount',
                  value: formatVnd(
                    currentStatus === 'UNDERPAID' ? remainingAmount : amount,
                  ),
                  rawCopy: String(
                    currentStatus === 'UNDERPAID' ? remainingAmount : amount,
                  ),
                  copyable: true,
                  highlight: true,
                },
                {
                  label: t('transferContentLabel'),
                  key: 'content',
                  value: meta?.transferContent || order.orderCode,
                  copyable: true,
                  important: true,
                },
              ].map((row) => (
                <div
                  key={row.key}
                  className={`rounded-2xl px-4 py-2.5 border flex items-center justify-between gap-2 ${
                    row.important
                      ? 'bg-[#fbfbe9] border-[#c7cf35]'
                      : 'bg-gray-50 border-gray-100'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-gray-500">
                      {row.label}
                    </p>
                    <p
                      className={`font-extrabold break-words ${
                        row.important || row.highlight
                          ? 'text-base text-[#11321e]'
                          : 'text-sm text-gray-800'
                      }`}
                    >
                      {row.value || '—'}
                    </p>
                  </div>
                  {row.copyable && row.value && (
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(row.key, row.rawCopy ?? row.value)
                      }
                      className="shrink-0 px-2.5 py-1.5 rounded-xl bg-white border border-gray-200 text-xs font-bold text-[#11321e] hover:bg-[#eaf3c5] flex items-center gap-1 transition-colors"
                    >
                      {copiedField === row.key ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>{t('copied')}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>{t('copy')}</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              ))}

              <p className="text-[11px] text-amber-700 font-semibold px-1">
                * {t('keepExactContentNotice')}
              </p>

              {currentStatus === 'PENDING' && (
                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={() => void handleCancelOrder()}
                    className="text-xs font-bold text-gray-400 hover:text-red-600 transition-colors"
                  >
                    {t('cancelOrderButton')}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
