import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { AdminSubscriptionService } from './admin-subscription.service';
import { Subscription } from './entities/subscription.entity';
import { VipUpgradeRequest } from './entities/vip-upgrade-request.entity';
import { PaymentOrder } from '../payment/entities/payment-order.entity';
import { User } from '../auth/entities/user.entity';
import { AuditLogService } from '../admin/audit-log.service';
import { SubscriptionActivationService } from './subscription-activation.service';
import { MailService } from '../mail/mail.service';

describe('AdminSubscriptionService', () => {
  let service: AdminSubscriptionService;

  const subRepo = {
    count: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn((x: any) => x),
    save: jest.fn((x: any) => {
      x.id = x.id ?? `s-${Math.random()}`;
      return Promise.resolve(x);
    }),
  };

  const reqRepo = {
    count: jest.fn(),
    find: jest.fn(),
    findAndCount: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn((x: any) => {
      x.id = x.id ?? `r-${Math.random()}`;
      return Promise.resolve(x);
    }),
  };

  const orderRepo = {
    find: jest.fn().mockResolvedValue([]),
  };

  const userRepo = {
    find: jest.fn(),
    findOne: jest.fn(),
  };

  const auditLog = { logAction: jest.fn().mockResolvedValue(undefined) };
  const activationService = {
    activateOrExtendFullVip: jest.fn(),
  };
  const mailService = {
    sendVipActivatedEmail: jest.fn().mockResolvedValue(undefined),
    sendVipRejectedEmail: jest.fn().mockResolvedValue(undefined),
    sendVipExpiredEmail: jest.fn().mockResolvedValue(undefined),
  };

  const dataSource = {
    transaction: jest.fn(async (cb: any) => {
      const em = {
        getRepository: (entity: unknown) => {
          if (entity === VipUpgradeRequest) return reqRepo;
          if (entity === User) return userRepo;
          if (entity === Subscription) return subRepo;
          return {};
        },
      };
      return cb(em);
    }),
  };

  beforeEach(async () => {
    const mod: TestingModule = await Test.createTestingModule({
      providers: [
        AdminSubscriptionService,
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: getRepositoryToken(Subscription), useValue: subRepo },
        { provide: getRepositoryToken(VipUpgradeRequest), useValue: reqRepo },
        { provide: getRepositoryToken(PaymentOrder), useValue: orderRepo },
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: AuditLogService, useValue: auditLog },
        { provide: SubscriptionActivationService, useValue: activationService },
        { provide: MailService, useValue: mailService },
      ],
    }).compile();

    service = mod.get(AdminSubscriptionService);
    jest.clearAllMocks();
    orderRepo.find.mockResolvedValue([]);
    activationService.activateOrExtendFullVip.mockImplementation(
      async (_em: any, userId: string) => {
        const saved = await subRepo.save({
          id: 's-activated',
          userId,
          status: 'ACTIVE',
          expiresAt: new Date(Date.now() + 30 * 86400000),
        });
        return saved;
      },
    );
  });

  it('getStats aggregates VIP, pending and combined manual + SePay monthly revenue', async () => {
    subRepo.count.mockResolvedValueOnce(12);
    reqRepo.count.mockResolvedValueOnce(3);
    reqRepo.find.mockResolvedValueOnce([{ amount: 99000 }]);
    orderRepo.find.mockResolvedValueOnce([{ paidAmount: 499000, amount: 499000 }]);
    subRepo.find.mockResolvedValueOnce([]);

    const out = await service.getStats();
    expect(out.totalVipUsers).toBe(12);
    expect(out.pendingRequests).toBe(3);
    expect(out.monthlyRevenue).toBe(598000);
    expect(out.expiringSoon).toEqual([]);
  });

  it('getStats attaches user info to expiringSoon list', async () => {
    subRepo.count.mockResolvedValueOnce(1);
    reqRepo.count.mockResolvedValueOnce(0);
    reqRepo.find.mockResolvedValueOnce([]);
    subRepo.find.mockResolvedValueOnce([{ userId: 'u1', expiresAt: new Date() }]);
    userRepo.find.mockResolvedValueOnce([
      { id: 'u1', email: 'a@b.c', fullName: 'A' },
    ]);

    const out = await service.getStats();
    expect(out.expiringSoon).toHaveLength(1);
    expect(out.expiringSoon[0]).toMatchObject({
      user_id: 'u1',
      name: 'A',
    });
  });

  it('getRequests decorates each row with userEmail and userName', async () => {
    reqRepo.findAndCount.mockResolvedValueOnce([[{ id: 'r1', userId: 'u1' }], 1]);
    userRepo.find.mockResolvedValueOnce([
      { id: 'u1', email: 'a@b.c', fullName: 'Alice' },
    ]);

    const res = await service.getRequests({} as any);
    const row: any = res.data[0];
    expect(row.userEmail).toBe('a@b.c');
    expect(row.userName).toBe('Alice');
  });

  it('approveRequest activates VIP in transaction, sends email, and audit-logs', async () => {
    reqRepo.findOne.mockResolvedValueOnce({
      id: 'r1',
      userId: 'u1',
      status: 'PENDING',
      plan: '1_MONTH',
      amount: 99000,
    });
    userRepo.findOne.mockResolvedValueOnce({
      id: 'u1',
      email: 'a@b.c',
      fullName: 'A',
    });

    await service.approveRequest('r1', 'admin-1');
    expect(activationService.activateOrExtendFullVip).toHaveBeenCalledWith(
      expect.anything(),
      'u1',
      '1_MONTH',
    );
    expect(mailService.sendVipActivatedEmail).toHaveBeenCalledTimes(1);
    expect(auditLog.logAction).toHaveBeenCalledWith(
      'admin-1',
      'APPROVE_VIP_REQUEST',
      'Subscription',
      expect.any(String),
      'system',
      expect.objectContaining({ newValue: expect.any(Object) }),
    );
  });

  it('approveRequest rejects when request is not pending', async () => {
    reqRepo.findOne.mockResolvedValueOnce({ id: 'r1', status: 'APPROVED' });
    await expect(service.approveRequest('r1', 'admin-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejectRequest sets status, sends rejection email, and writes audit log', async () => {
    reqRepo.findOne.mockResolvedValueOnce({
      id: 'r1',
      userId: 'u1',
      status: 'PENDING',
    });
    userRepo.findOne.mockResolvedValueOnce({
      id: 'u1',
      email: 'a@b.c',
      fullName: 'A',
    });

    await service.rejectRequest('r1', 'admin-1', 'invalid');
    expect(reqRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'REJECTED', note: 'invalid' }),
    );
    expect(mailService.sendVipRejectedEmail).toHaveBeenCalledTimes(1);
    expect(auditLog.logAction).toHaveBeenCalledWith(
      'admin-1',
      'REJECT_VIP_REQUEST',
      'VipUpgradeRequest',
      'r1',
      'system',
      expect.objectContaining({ newValue: { status: 'REJECTED' } }),
    );
  });

  it('rejectRequest rejects when not pending', async () => {
    reqRepo.findOne.mockResolvedValueOnce({ id: 'r1', status: 'APPROVED' });
    await expect(service.rejectRequest('r1', 'admin-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('extendSubscription throws when user has no VIP sub', async () => {
    subRepo.findOne.mockResolvedValueOnce(null);
    await expect(
      service.extendSubscription('u1', 'admin-1', 7),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('extendSubscription adds days and audit-logs', async () => {
    subRepo.findOne.mockResolvedValueOnce({ id: 's1', expiresAt: new Date() });
    userRepo.findOne.mockResolvedValueOnce({
      id: 'u1',
      email: 'a@b.c',
      fullName: 'A',
    });

    await service.extendSubscription('u1', 'admin-1', 14, 'bonus');
    expect(subRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'ACTIVE' }),
    );
    expect(auditLog.logAction).toHaveBeenCalledWith(
      'admin-1',
      'EXTEND_VIP',
      'Subscription',
      's1',
      'system',
      expect.objectContaining({ reason: 'bonus' }),
    );
  });

  it('cancelSubscription marks sub EXPIRED when found', async () => {
    subRepo.findOne.mockResolvedValueOnce({
      id: 's1',
      userId: 'u1',
      status: 'ACTIVE',
    });
    userRepo.findOne.mockResolvedValueOnce({
      id: 'u1',
      email: 'a@b.c',
      fullName: 'A',
    });

    await service.cancelSubscription('u1', 'admin-1', 'oops');
    expect(subRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'EXPIRED' }),
    );
  });

  it('cancelSubscription is a no-op when no sub exists', async () => {
    subRepo.findOne.mockResolvedValueOnce(null);
    userRepo.findOne.mockResolvedValueOnce({
      id: 'u1',
      email: 'a@b.c',
      fullName: 'A',
    });

    await service.cancelSubscription('u1', 'admin-1');
    expect(subRepo.save).not.toHaveBeenCalled();
  });
});
