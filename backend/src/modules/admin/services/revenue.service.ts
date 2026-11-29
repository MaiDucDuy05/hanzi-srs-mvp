import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between } from 'typeorm';
import { Subscription } from '../../subscription/entities/subscription.entity';
import { VipUpgradeRequest } from '../../subscription/entities/vip-upgrade-request.entity';
import { PaymentOrder } from '../../payment/entities/payment-order.entity';
import {
  SubscriptionPlan,
  SubscriptionStatus,
  UpgradeRequestStatus,
} from '../../../common/enums/subscription.enums';
import { PaymentOrderStatus } from '../../../common/enums/payment.enums';

@Injectable()
export class RevenueService {
  constructor(
    @InjectRepository(Subscription) private subRepo: Repository<Subscription>,
    private configService: ConfigService,
    @Optional()
    @InjectRepository(PaymentOrder)
    private orderRepo?: Repository<PaymentOrder>,
    @Optional()
    @InjectRepository(VipUpgradeRequest)
    private reqRepo?: Repository<VipUpgradeRequest>,
  ) {}

  private async sumActualRevenue(start: Date, end: Date): Promise<number> {
    let total = 0;
    if (this.orderRepo) {
      const orders = await this.orderRepo.find({
        where: {
          status: PaymentOrderStatus.PAID,
          paidAt: Between(start, end),
        },
        select: ['paidAmount', 'amount'],
      });
      total += orders.reduce(
        (sum, o) => sum + Number(o.paidAmount || o.amount || 0),
        0,
      );
    }
    if (this.reqRepo) {
      const reqs = await this.reqRepo.find({
        where: {
          status: UpgradeRequestStatus.APPROVED,
          reviewedAt: Between(start, end),
        },
        select: ['amount'],
      });
      total += reqs.reduce((sum, r) => sum + Number(r.amount || 0), 0);
    }
    return Math.round(total * 100) / 100;
  }

  async getSummaryRevenue(): Promise<{ value: number; lastMonth: number }> {
    const now = new Date();
    const firstDayThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const firstDayLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const firstDayNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    // Nếu đã inject bảng giao dịch thực (PaymentOrder / VipUpgradeRequest), tính tổng doanh thu VND thực tế
    if (this.orderRepo || this.reqRepo) {
      const [thisMonthRev, lastMonthRev] = await Promise.all([
        this.sumActualRevenue(firstDayThisMonth, firstDayNextMonth),
        this.sumActualRevenue(firstDayLastMonth, firstDayThisMonth),
      ]);
      return { value: thisMonthRev, lastMonth: lastMonthRev };
    }

    // Fallback tương thích cho các unit test cũ không inject orderRepo
    const price = Number(
      this.configService.get<string>('VIP_PRICE_MONTHLY') ?? 9.99,
    );
    const [thisMonthSubs, lastMonthSubs] = await Promise.all([
      this.subRepo.count({
        where: {
          plan: SubscriptionPlan.VIP,
          status: SubscriptionStatus.ACTIVE,
          createdAt: Between(firstDayThisMonth, firstDayNextMonth),
        },
      }),
      this.subRepo.count({
        where: {
          plan: SubscriptionPlan.VIP,
          status: SubscriptionStatus.ACTIVE,
          createdAt: Between(firstDayLastMonth, firstDayThisMonth),
        },
      }),
    ]);

    return {
      value: Math.round(thisMonthSubs * price * 100) / 100,
      lastMonth: Math.round(lastMonthSubs * price * 100) / 100,
    };
  }
}
