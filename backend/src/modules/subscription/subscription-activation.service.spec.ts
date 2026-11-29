import { SubscriptionActivationService } from './subscription-activation.service';
import {
  SubscriptionPlan,
  SubscriptionStatus,
  VipPackagePlan,
} from '../../common/enums/subscription.enums';

describe('SubscriptionActivationService', () => {
  let service: SubscriptionActivationService;
  let existingSub: any;
  let subRepo: {
    createQueryBuilder: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let em: any;

  beforeEach(() => {
    existingSub = null;
    subRepo = {
      createQueryBuilder: jest.fn(() => ({
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn(() => Promise.resolve(existingSub)),
      })),
      create: jest.fn((x) => ({ id: 'sub-new', ...x })),
      save: jest.fn((x) => Promise.resolve(x)),
    };
    em = { getRepository: () => subRepo };
    service = new SubscriptionActivationService();
  });

  it('creates a new Full VIP subscription with scope=[] when none exists', async () => {
    const sub = await service.activateOrExtendFullVip(
      em,
      'user-1',
      VipPackagePlan.ONE_MONTH,
    );

    expect(sub.plan).toBe(SubscriptionPlan.VIP);
    expect(sub.status).toBe(SubscriptionStatus.ACTIVE);
    expect(sub.scope).toEqual([]);
    expect(sub.expiresAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('extends expiresAt cumulatively when user already has active VIP', async () => {
    const futureExpiry = new Date();
    futureExpiry.setMonth(futureExpiry.getMonth() + 2);
    existingSub = {
      id: 'sub-active',
      userId: 'user-1',
      plan: SubscriptionPlan.VIP,
      status: SubscriptionStatus.ACTIVE,
      startsAt: new Date(),
      expiresAt: futureExpiry,
      scope: [],
    };

    const sub = await service.activateOrExtendFullVip(
      em,
      'user-1',
      VipPackagePlan.SIX_MONTHS,
    );

    // 2 months remaining + 6 months purchased > 7 months from now
    const sevenMonthsFromNow = new Date();
    sevenMonthsFromNow.setMonth(sevenMonthsFromNow.getMonth() + 7);
    expect(sub.expiresAt!.getTime()).toBeGreaterThan(
      sevenMonthsFromNow.getTime(),
    );
  });
});
