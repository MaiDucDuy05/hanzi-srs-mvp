'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Crown, FileText, Headset, Infinity, ShieldCheck } from 'lucide-react';
import { AuthGuard } from '@/features/layout/components/auth-guard';
import { useAuth } from '@/lib/auth/auth-context';
import { paymentApi } from '@/lib/api/endpoints/payment';
import type {
  PaymentOrder,
  VipPackagePlan,
  VipPlanOption,
} from '@/lib/api/types';
import { PageLoading } from '@/features/ui/components/spinner';
import { ErrorState } from '@/features/ui/components/error-state';
import { isUserVip } from '@/lib/utils/vip-permission';
import { formatDateTime } from '@/lib/utils/format';
import { VipPricingCards } from '@/features/payment/components/vip-pricing-cards';
import { SepayQrCheckoutModal } from '@/features/payment/components/sepay-qr-checkout-modal';
import { PaymentOrderHistory } from '@/features/payment/components/payment-order-history';

type BenefitKey = 'unlimited' | 'documents' | 'support';
const BENEFIT_KEYS: BenefitKey[] = ['unlimited', 'documents', 'support'];

export function UpgradeVipFeature() {
  const t = useTranslations('Vip');
  const { user, refresh } = useAuth();

  const [plans, setPlans] = useState<VipPlanOption[]>([]);
  const [orders, setOrders] = useState<PaymentOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [creatingPlan, setCreatingPlan] = useState<VipPackagePlan | null>(null);
  const [activeOrder, setActiveOrder] = useState<PaymentOrder | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const userVip = isUserVip(user);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [plansRes, ordersRes] = await Promise.all([
        paymentApi.getPlans(),
        paymentApi.myOrders({ limit: 15 }),
      ]);
      setPlans(plansRes.plans || []);
      setOrders(ordersRes.data || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('loadError'));
    } finally {
      setLoading(false);
    }
  }, [user, t]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSelectPlan = async (plan: VipPackagePlan) => {
    setCreatingPlan(plan);
    setError(null);
    try {
      const created = await paymentApi.createOrder(plan);
      setActiveOrder(created);
      setModalOpen(true);
      void loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('submitError'));
    } finally {
      setCreatingPlan(null);
    }
  };

  const handleRecreate = () => {
    if (!activeOrder) return;
    void handleSelectPlan(activeOrder.plan);
  };

  return (
    <AuthGuard>
      <div className="flex h-full w-full flex-col">
        <div className="w-full px-2 py-4 sm:px-6 sm:py-6 lg:px-8 max-w-6xl mx-auto space-y-8">
          {/* Header & Current VIP Banner */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="font-heading text-3xl sm:text-4xl font-black text-[#11321e]">
                {t('heading')}
              </h1>
              <p className="mt-1.5 text-base sm:text-lg text-gray-500 font-medium">
                {t('subheading')}
              </p>
            </div>

            {userVip && user?.vipValidUntil && (
              <div className="inline-flex items-center gap-3 rounded-2xl bg-[#fbfbe9] border-2 border-[#c7cf35] px-5 py-3 shadow-sm">
                <Crown className="w-6 h-6 text-amber-500 shrink-0" />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#215b3b]">
                    {t('activeVipBadge')}
                  </p>
                  <p className="text-sm font-extrabold text-[#11321e]">
                    {t('vipValidUntilLabel', {
                      date: formatDateTime(user.vipValidUntil),
                    })}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* 3 Benefits */}
          <div className="grid gap-4 sm:grid-cols-3">
            {BENEFIT_KEYS.map((key) => (
              <div
                key={key}
                className="bg-white rounded-[1.75rem] p-5 border border-gray-100 shadow-sm flex items-start gap-4"
              >
                <div className="w-12 h-12 rounded-2xl bg-[#f3f8d7] flex items-center justify-center text-[#11321e] shrink-0">
                  {key === 'unlimited' ? (
                    <Infinity className="w-6 h-6" strokeWidth={2.5} />
                  ) : key === 'documents' ? (
                    <FileText className="w-6 h-6" strokeWidth={2.5} />
                  ) : (
                    <Headset className="w-6 h-6" strokeWidth={2.5} />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-[#11321e]">
                    {t(
                      `benefit${key.charAt(0).toUpperCase()}${key.slice(1)}Title`,
                    )}
                  </h3>
                  <p className="mt-1 text-xs text-gray-500 font-medium leading-relaxed">
                    {t(
                      `benefit${key.charAt(0).toUpperCase()}${key.slice(1)}Desc`,
                    )}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {loading ? (
            <div className="py-12 flex justify-center">
              <PageLoading label={t('loading')} />
            </div>
          ) : error ? (
            <ErrorState message={error} onRetry={loadData} />
          ) : (
            <>
              {/* Pricing Cards */}
              <section className="space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h2 className="text-xl sm:text-2xl font-black text-[#11321e] font-heading">
                    {t('choosePlanHeading')}
                  </h2>
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-full">
                    <ShieldCheck className="w-4 h-4" />
                    <span>{t('instantActivationBadge')}</span>
                  </div>
                </div>

                <VipPricingCards
                  plans={plans}
                  creatingPlan={creatingPlan}
                  isVip={userVip}
                  onSelectPlan={(plan) => void handleSelectPlan(plan)}
                />
              </section>

              {/* Order History */}
              <section className="bg-white rounded-[2rem] p-6 sm:p-8 shadow-sm border border-gray-100">
                <h2 className="text-xl font-black text-[#11321e] font-heading mb-4">
                  {t('paymentHistoryTitle')}
                </h2>
                <PaymentOrderHistory
                  orders={orders}
                  onResumeOrder={(ord) => {
                    setActiveOrder(ord);
                    setModalOpen(true);
                  }}
                />
              </section>
            </>
          )}
        </div>
      </div>

      <SepayQrCheckoutModal
        order={activeOrder}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onPaidSuccess={refresh}
        onRecreateOrder={handleRecreate}
        onOrderChanged={() => void loadData()}
      />
    </AuthGuard>
  );
}
