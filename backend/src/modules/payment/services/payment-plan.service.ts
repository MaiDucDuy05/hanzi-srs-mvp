import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigCacheService } from '../../config/config-cache.service';
import { VipPackagePlan } from '../../../common/enums/subscription.enums';
import { SepayVietQrProvider } from '../providers/sepay-vietqr.provider';

export interface VipPlanOption {
  plan: VipPackagePlan;
  months: number;
  price: number;
  currency: string;
  monthlyEquivalent: number;
  savePercent: number;
  popular: boolean;
}

@Injectable()
export class PaymentPlanService {
  constructor(
    private readonly configCache: ConfigCacheService,
    private readonly sepayProvider: SepayVietQrProvider,
  ) {}

  async getPlansOverview(): Promise<{
    plans: VipPlanOption[];
    isGatewayConfigured: boolean;
    orderTtlMinutes: number;
  }> {
    const [monthlyRaw, sixMonthsRaw, yearlyRaw, ttlRaw, bankCfg] =
      await Promise.all([
        this.configCache.get('VIP_PRICE_MONTHLY', 99000),
        this.configCache.get('VIP_PRICE_SIX_MONTHS', 499000),
        this.configCache.get('VIP_PRICE_YEARLY', 990000),
        this.configCache.get('PAYMENT_ORDER_TTL_MINUTES', 15),
        this.sepayProvider.getBankConfig(),
      ]);

    const monthly = Math.max(1000, Number(monthlyRaw) || 99000);
    const sixMonths = Math.max(1000, Number(sixMonthsRaw) || 499000);
    const yearly = Math.max(1000, Number(yearlyRaw) || 990000);

    const calcSave = (total: number, months: number) => {
      const full = monthly * months;
      if (full <= 0 || total >= full) return 0;
      return Math.round(((full - total) / full) * 100);
    };

    const plans: VipPlanOption[] = [
      {
        plan: VipPackagePlan.ONE_MONTH,
        months: 1,
        price: monthly,
        currency: 'VND',
        monthlyEquivalent: monthly,
        savePercent: 0,
        popular: false,
      },
      {
        plan: VipPackagePlan.SIX_MONTHS,
        months: 6,
        price: sixMonths,
        currency: 'VND',
        monthlyEquivalent: Math.round(sixMonths / 6),
        savePercent: calcSave(sixMonths, 6),
        popular: false,
      },
      {
        plan: VipPackagePlan.ONE_YEAR,
        months: 12,
        price: yearly,
        currency: 'VND',
        monthlyEquivalent: Math.round(yearly / 12),
        savePercent: calcSave(yearly, 12),
        popular: true,
      },
    ];

    return {
      plans,
      isGatewayConfigured: bankCfg.isConfigured,
      orderTtlMinutes: Math.max(5, Number(ttlRaw) || 15),
    };
  }

  async getPriceForPlan(plan: VipPackagePlan): Promise<number> {
    const { plans } = await this.getPlansOverview();
    const found = plans.find((p) => p.plan === plan);
    if (!found) {
      throw new BadRequestException(`Unsupported VIP plan: ${plan}`);
    }
    return found.price;
  }
}
