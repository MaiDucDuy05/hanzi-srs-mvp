import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Subscription } from './entities/subscription.entity';
import {
  SubscriptionPlan,
  SubscriptionStatus,
  VipPackagePlan,
} from '../../common/enums/subscription.enums';

/** Cộng thêm số tháng vào một mốc thời gian mới (không mutate input). */
export function addMonthsSafe(base: Date, months: number): Date {
  const result = new Date(base.getTime());
  result.setMonth(result.getMonth() + months);
  return result;
}

export function getPlanMonths(plan: VipPackagePlan): number {
  switch (plan) {
    case VipPackagePlan.ONE_MONTH:
      return 1;
    case VipPackagePlan.SIX_MONTHS:
      return 6;
    case VipPackagePlan.ONE_YEAR:
      return 12;
    default:
      return 1;
  }
}

export function getPlanDisplayLabel(plan: VipPackagePlan | string): string {
  switch (plan) {
    case VipPackagePlan.ONE_MONTH:
      return 'VIP 1 Tháng';
    case VipPackagePlan.SIX_MONTHS:
      return 'VIP 6 Tháng';
    case VipPackagePlan.ONE_YEAR:
      return 'VIP 1 Năm';
    default:
      return String(plan);
  }
}

/**
 * Dịch vụ kích hoạt / gia hạn gói Full VIP dùng chung cho cả
 * SePay Webhook tự động và Admin phê duyệt thủ công trong cùng DB transaction.
 */
@Injectable()
export class SubscriptionActivationService {
  async activateOrExtendFullVip(
    em: EntityManager,
    userId: string,
    plan: VipPackagePlan,
  ): Promise<Subscription> {
    const subRepo = em.getRepository(Subscription);
    const months = getPlanMonths(plan);
    const now = new Date();

    // Khóa bản ghi Full VIP (scope = '[]'::jsonb) để tránh race condition
    let sub = await subRepo
      .createQueryBuilder('s')
      .setLock('pessimistic_write')
      .where('s.user_id = :userId', { userId })
      .andWhere('s.plan = :plan', { plan: SubscriptionPlan.VIP })
      .andWhere(`s.scope = '[]'::jsonb`)
      .orderBy('s.created_at', 'DESC')
      .getOne();

    if (!sub) {
      sub = subRepo.create({
        userId,
        plan: SubscriptionPlan.VIP,
        status: SubscriptionStatus.ACTIVE,
        startsAt: now,
        expiresAt: addMonthsSafe(now, months),
        scope: [],
      });
    } else {
      const hasRemaining =
        sub.status === SubscriptionStatus.ACTIVE &&
        sub.expiresAt &&
        new Date(sub.expiresAt).getTime() > now.getTime();

      const baseDate = hasRemaining ? new Date(sub.expiresAt!) : now;
      if (!hasRemaining) {
        sub.startsAt = now;
      }
      sub.status = SubscriptionStatus.ACTIVE;
      sub.expiresAt = addMonthsSafe(baseDate, months);
      sub.scope = [];
    }

    return subRepo.save(sub);
  }
}
