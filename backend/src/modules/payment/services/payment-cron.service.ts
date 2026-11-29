import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, LessThan, Repository } from 'typeorm';
import { PaymentOrder } from '../entities/payment-order.entity';
import { Subscription } from '../../subscription/entities/subscription.entity';
import { User } from '../../auth/entities/user.entity';
import { ConfigCacheService } from '../../config/config-cache.service';
import { MailService } from '../../mail/mail.service';
import { PaymentOrderStatus } from '../../../common/enums/payment.enums';
import {
  SubscriptionPlan,
  SubscriptionStatus,
} from '../../../common/enums/subscription.enums';

@Injectable()
export class PaymentCronService {
  private readonly logger = new Logger(PaymentCronService.name);

  constructor(
    @InjectRepository(PaymentOrder)
    private readonly orderRepo: Repository<PaymentOrder>,
    @InjectRepository(Subscription)
    private readonly subRepo: Repository<Subscription>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly configCache: ConfigCacheService,
    private readonly mailService: MailService,
  ) {}

  /** Chuyển các đơn thanh toán PENDING đã quá hạn QR sang EXPIRED mỗi 5 phút. */
  @Cron('*/5 * * * *')
  async expirePendingOrders() {
    const result = await this.orderRepo.update(
      {
        status: PaymentOrderStatus.PENDING,
        expiresAt: LessThan(new Date()),
      },
      { status: PaymentOrderStatus.EXPIRED },
    );
    if (result.affected && result.affected > 0) {
      this.logger.log(`Đã đóng ${result.affected} đơn thanh toán quá hạn.`);
    }
  }

  /** Hàng ngày lúc 00:00: Chuyển các gói VIP đã quá hạn (sau thời gian ân hạn) về EXPIRED. */
  @Cron('0 0 * * *')
  async expireSubscriptions() {
    const graceDays = Number(
      await this.configCache.get('VIP_GRACE_PERIOD_DAYS', 7),
    );
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - Math.max(0, graceDays));

    const expiredSubs = await this.subRepo.find({
      where: {
        plan: SubscriptionPlan.VIP,
        status: SubscriptionStatus.ACTIVE,
        expiresAt: LessThan(cutoff),
      },
    });

    if (expiredSubs.length === 0) return;

    const subIds = expiredSubs.map((s) => s.id);
    await this.subRepo.update(
      { id: In(subIds) },
      { status: SubscriptionStatus.EXPIRED },
    );

    const fullVipUserIds = Array.from(
      new Set(
        expiredSubs
          .filter((s) => !s.scope || s.scope.length === 0)
          .map((s) => s.userId),
      ),
    );

    if (fullVipUserIds.length > 0) {
      const users = await this.userRepo.find({
        where: { id: In(fullVipUserIds) },
      });
      for (const user of users) {
        void this.mailService.sendVipExpiredEmail({
          to: user.email,
          fullName: user.fullName,
        });
      }
    }

    this.logger.log(`Đã chuyển ${expiredSubs.length} gói VIP quá hạn sang EXPIRED.`);
  }

  /** Hàng ngày lúc 09:00: Nhắc gia hạn trước 3 ngày cho các gói Full VIP sắp hết hạn. */
  @Cron('0 9 * * *')
  async remindExpiringSubscriptions() {
    const start = new Date();
    start.setDate(start.getDate() + 2);
    start.setHours(0, 0, 0, 0);

    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    end.setHours(23, 59, 59, 999);

    const expiringSubs = await this.subRepo.find({
      where: {
        plan: SubscriptionPlan.VIP,
        status: SubscriptionStatus.ACTIVE,
        expiresAt: Between(start, end),
      },
    });

    const fullSubs = expiringSubs.filter((s) => !s.scope || s.scope.length === 0);
    if (fullSubs.length === 0) return;

    const users = await this.userRepo.find({
      where: { id: In(fullSubs.map((s) => s.userId)) },
    });
    const userMap = new Map(users.map((u) => [u.id, u]));

    for (const sub of fullSubs) {
      const user = userMap.get(sub.userId);
      if (user && sub.expiresAt) {
        void this.mailService.sendVipExpiringReminderEmail({
          to: user.email,
          fullName: user.fullName,
          expiresAt: sub.expiresAt,
        });
      }
    }
  }
}
