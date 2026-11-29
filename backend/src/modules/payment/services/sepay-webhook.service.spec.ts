import { QueryFailedError } from 'typeorm';
import { SepayWebhookService } from './sepay-webhook.service';
import { PaymentOrder } from '../entities/payment-order.entity';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { User } from '../../auth/entities/user.entity';
import {
  PaymentOrderStatus,
  TransactionReconcileStatus,
} from '../../../common/enums/payment.enums';
import { VipPackagePlan } from '../../../common/enums/subscription.enums';

describe('SepayWebhookService', () => {
  let service: SepayWebhookService;
  let txRepo: { create: jest.Mock; save: jest.Mock };
  let orderRepo: { createQueryBuilder: jest.Mock; save: jest.Mock };
  let userRepo: { findOne: jest.Mock };
  let lockedOrder: Partial<PaymentOrder> | null;
  let activationService: { activateOrExtendFullVip: jest.Mock };
  let mailService: {
    sendVipActivatedEmail: jest.Mock;
    sendVipUnderpaidEmail: jest.Mock;
  };
  let sepayProvider: { extractOrderCode: jest.Mock };

  beforeEach(() => {
    lockedOrder = null;
    txRepo = {
      create: jest.fn((x) => ({ ...x })),
      save: jest.fn((x) => Promise.resolve(x)),
    };
    orderRepo = {
      createQueryBuilder: jest.fn(() => ({
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn(() => Promise.resolve(lockedOrder)),
      })),
      save: jest.fn((x) => Promise.resolve(x)),
    };
    userRepo = {
      findOne: jest.fn(() =>
        Promise.resolve({
          id: 'user-1',
          email: 'student@example.com',
          fullName: 'Nguyen Van A',
        }),
      ),
    };

    const mockDataSource = {
      transaction: jest.fn(async (cb) => {
        const em = {
          getRepository: (entity: unknown) => {
            if (entity === PaymentTransaction) return txRepo;
            if (entity === PaymentOrder) return orderRepo;
            if (entity === User) return userRepo;
            throw new Error('Unexpected entity');
          },
        };
        return cb(em);
      }),
    };

    sepayProvider = {
      extractOrderCode: jest.fn(async (_code, content?: string) => {
        const m = content?.match(/MTVIP[A-Z0-9]{8}/i);
        return m ? m[0].toUpperCase() : null;
      }),
    };

    activationService = {
      activateOrExtendFullVip: jest.fn(() =>
        Promise.resolve({
          id: 'sub-1',
          expiresAt: new Date('2027-01-01T00:00:00Z'),
        }),
      ),
    };

    mailService = {
      sendVipActivatedEmail: jest.fn(() => Promise.resolve()),
      sendVipUnderpaidEmail: jest.fn(() => Promise.resolve()),
    };

    service = new SepayWebhookService(
      mockDataSource as any,
      sepayProvider as any,
      activationService as any,
      mailService as any,
    );
  });

  it('activates VIP and sends confirmation email when full amount received', async () => {
    lockedOrder = {
      id: 'ord-1',
      orderCode: 'MTVIP8K3N9P2Q',
      userId: 'user-1',
      plan: VipPackagePlan.ONE_MONTH,
      amount: 99000,
      paidAmount: 0,
      status: PaymentOrderStatus.PENDING,
      createdAt: new Date(),
    };

    const res = await service.processWebhook({
      id: 92704,
      gateway: 'MBBank',
      transferType: 'in',
      transferAmount: 99000,
      content: 'MTVIP8K3N9P2Q chuyen tien',
    });

    expect(res).toEqual({ success: true, status: 'PAID' });
    expect(lockedOrder.status).toBe(PaymentOrderStatus.PAID);
    expect(lockedOrder.paidAmount).toBe(99000);
    expect(activationService.activateOrExtendFullVip).toHaveBeenCalledWith(
      expect.anything(),
      'user-1',
      VipPackagePlan.ONE_MONTH,
    );
    expect(mailService.sendVipActivatedEmail).toHaveBeenCalledTimes(1);
  });

  it('handles duplicate SePay webhook idempotently on PostgreSQL 23505', async () => {
    const uniqueErr = new QueryFailedError('INSERT INTO payment_transactions', [], {
      code: '23505',
    } as any);
    txRepo.save.mockRejectedValueOnce(uniqueErr);

    const res = await service.processWebhook({
      id: 92704,
      transferType: 'in',
      transferAmount: 99000,
      content: 'MTVIP8K3N9P2Q',
    });

    expect(res).toEqual({ success: true, duplicate: true });
    expect(activationService.activateOrExtendFullVip).not.toHaveBeenCalled();
  });

  it('marks order UNDERPAID on partial transfer, then PAID on top-up', async () => {
    lockedOrder = {
      id: 'ord-2',
      orderCode: 'MTVIP22334455',
      userId: 'user-1',
      plan: VipPackagePlan.SIX_MONTHS,
      amount: 499000,
      paidAmount: 0,
      status: PaymentOrderStatus.PENDING,
      createdAt: new Date(),
    };

    const first = await service.processWebhook({
      id: 1001,
      transferType: 'in',
      transferAmount: 200000,
      content: 'MTVIP22334455',
    });

    expect(first).toEqual({ success: true, status: 'UNDERPAID' });
    expect(lockedOrder.status).toBe(PaymentOrderStatus.UNDERPAID);
    expect(lockedOrder.paidAmount).toBe(200000);
    expect(activationService.activateOrExtendFullVip).not.toHaveBeenCalled();
    expect(mailService.sendVipUnderpaidEmail).toHaveBeenCalledTimes(1);

    const second = await service.processWebhook({
      id: 1002,
      transferType: 'in',
      transferAmount: 299000,
      content: 'MTVIP22334455 bu tien',
    });

    expect(second).toEqual({ success: true, status: 'PAID' });
    expect(lockedOrder.status).toBe(PaymentOrderStatus.PAID);
    expect(lockedOrder.paidAmount).toBe(499000);
    expect(activationService.activateOrExtendFullVip).toHaveBeenCalledTimes(1);
  });

  it('records UNMATCHED when content has no recognizable order code', async () => {
    const res = await service.processWebhook({
      id: 2001,
      transferType: 'in',
      transferAmount: 99000,
      content: 'chuyen khoan hoc tieng trung',
    });

    expect(res).toEqual({ success: true, status: 'UNMATCHED' });
    expect(txRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        reconcileStatus: TransactionReconcileStatus.UNMATCHED,
      }),
    );
  });

  it('ignores outgoing money transfers (transferType = out)', async () => {
    const res = await service.processWebhook({
      id: 3001,
      transferType: 'out',
      transferAmount: 50000,
      content: 'rut tien',
    });

    expect(res).toEqual({ success: true, status: 'IGNORED' });
    expect(activationService.activateOrExtendFullVip).not.toHaveBeenCalled();
  });
});
