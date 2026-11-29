'use client';

import { Crown, Check, Sparkles, QrCode } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { VipPackagePlan, VipPlanOption } from '@/lib/api/types';

interface VipPricingCardsProps {
  plans: VipPlanOption[];
  creatingPlan: VipPackagePlan | null;
  isVip: boolean;
  onSelectPlan: (plan: VipPackagePlan) => void;
}

function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
}

export function VipPricingCards({
  plans,
  creatingPlan,
  isVip,
  onSelectPlan,
}: VipPricingCardsProps) {
  const t = useTranslations('Vip');

  return (
    <div className="grid gap-6 md:grid-cols-3">
      {plans.map((item) => {
        const isPopular = item.popular;
        const isSubmitting = creatingPlan === item.plan;

        return (
          <div
            key={item.plan}
            className={`relative flex flex-col rounded-[2rem] p-6 sm:p-8 transition-all ${
              isPopular
                ? 'bg-gradient-to-b from-[#11321e] to-[#215b3b] text-white shadow-xl shadow-[#11321e]/15 ring-4 ring-[#aadd4a]'
                : 'bg-white text-[#11321e] border-2 border-gray-100 hover:border-[#aadd4a] shadow-sm hover:shadow-md'
            }`}
          >
            {isPopular && (
              <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-[#aadd4a] px-4 py-1 text-xs font-black uppercase tracking-wider text-[#11321e] shadow-sm flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t('popularBadge')}</span>
              </div>
            )}

            {item.savePercent > 0 && (
              <div
                className={`self-start mb-3 rounded-xl px-3 py-1 text-xs font-extrabold ${
                  isPopular
                    ? 'bg-white/15 text-[#eaf3c5]'
                    : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {t('savePercentBadge', { percent: item.savePercent })}
              </div>
            )}

            <div className="flex items-center gap-2 mb-2">
              <Crown
                className={`w-5 h-5 ${isPopular ? 'text-[#aadd4a]' : 'text-amber-500'}`}
              />
              <h3 className="text-xl font-black font-heading">
                {t(`planLabel.${item.plan}`)}
              </h3>
            </div>

            <div className="my-4">
              <div className="flex items-baseline gap-1">
                <span className="text-3xl sm:text-4xl font-black tracking-tight">
                  {formatVnd(item.price)}
                </span>
              </div>
              <p
                className={`text-xs mt-1 font-medium ${
                  isPopular ? 'text-white/75' : 'text-gray-500'
                }`}
              >
                {t('equivalentPerMonth', {
                  amount: formatVnd(item.monthlyEquivalent),
                })}
              </p>
            </div>

            <ul
              className={`space-y-2.5 text-sm mb-8 flex-1 ${
                isPopular ? 'text-white/90' : 'text-gray-600'
              }`}
            >
              <li className="flex items-start gap-2">
                <Check
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    isPopular ? 'text-[#aadd4a]' : 'text-emerald-600'
                  }`}
                  strokeWidth={3}
                />
                <span>{t('lockModal.benefitAllLessons')}</span>
              </li>
              <li className="flex items-start gap-2">
                <Check
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    isPopular ? 'text-[#aadd4a]' : 'text-emerald-600'
                  }`}
                  strokeWidth={3}
                />
                <span>{t('lockModal.benefitMiniGames')}</span>
              </li>
              <li className="flex items-start gap-2">
                <Check
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    isPopular ? 'text-[#aadd4a]' : 'text-emerald-600'
                  }`}
                  strokeWidth={3}
                />
                <span>{t('benefitDocumentsDesc')}</span>
              </li>
            </ul>

            <button
              type="button"
              disabled={creatingPlan !== null}
              onClick={() => onSelectPlan(item.plan)}
              className={`w-full py-3.5 px-5 rounded-2xl font-black text-sm flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed ${
                isPopular
                  ? 'bg-[#aadd4a] hover:bg-[#b8e858] text-[#11321e] shadow-md'
                  : 'bg-[#11321e] hover:bg-[#215b3b] text-white'
              }`}
            >
              <QrCode className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? t('loading')
                  : isVip
                    ? t('extendViaQrButton')
                    : t('payViaQrButton')}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
