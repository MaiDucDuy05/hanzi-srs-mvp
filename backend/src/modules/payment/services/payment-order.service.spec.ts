import { NotFoundException } from '@nestjs/common';
import { PaymentOrderService } from './payment-order.service';
import { PaymentOrderStatus } from '../../../common/enums/payment.enums';
import { VipPackagePlan } from '../../../common/enums/subscription.enums';

describe('PaymentOrderService', () => {
  let service: PaymentOrderService;
  let orderRepo: {
    findOne: jest.Mock;
    findAndCount: jest.Mock;
    update: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let subRepo: { findOne: jest.Mock };
  let planService: { getPriceForPlan: jest.Mock };
  let sepayProvider: {
    getOrderPrefix: jest.Mock;
    buildCheckoutMeta: jest.Mock;
  };
  let configCache: { get: jest.Mock };

  beforeEach(() => {
    orderRepo = {
      findOne: jest.fn(),
      findAndCount: jest.fn(),
      update: jest.fn(() => Promise.resolve()),
      create: jest.fn((x) => ({ id: 'ord-new', ...x })),
      save: jest.fn((x) => Promise.resolve(x)),
    };
    subRepo = { findOne: jest.fn() };
    planService = { getPriceForPlan: jest.fn(() => Promise.resolve(99000)) };
    sepayProvider = {
      getOrderPrefix: jest.fn(() => Promise.resolve('MTVIP')),
      buildCheckoutMeta: jest.fn((orderCode: string, amount: number) =>
        Promise.resolve({
          qrUrl: `https://qr.sepay.vn/img?amount=${amount}&des=${orderCode}`,
          bankCode: 'MB',
          accountNumber: '0987654321',
          accountName: 'MAM TRE HOA NGU',
          transferContent: orderCode,
        }),
      ),
    };
    configCache = { get: jest.fn(() => Promise.resolve(15)) };

    service = new PaymentOrderService(
      orderRepo as any,
      subRepo as any,
      planService as any,
      sepayProvider as any,
      configCache as any,
    );
  });

  it('creates a new PENDING order with server-computed price and MTVIP code', async () => {
    orderRepo.findOne.mockResolvedValue(null);

    const created = await service.createOrReuseOrder('user-1', {
      plan: VipPackagePlan.ONE_MONTH,
    });

    expect(planService.getPriceForPlan).toHaveBeenCalledWith(
      VipPackagePlan.ONE_MONTH,
    );
    expect(created.amount).toBe(99000);
    expect(created.orderCode).toMatch(/^MTVIP[2-9A-HJ-NP-Z]{8}$/);
    expect(created.status).toBe(PaymentOrderStatus.PENDING);
    expect(created.paymentMeta?.qrUrl).toContain(created.orderCode);
  });

  it('reuses active PENDING order for same user, plan, and price', async () => {
    const existing = {
      id: 'ord-existing',
      orderCode: 'MTVIPABCDEFGH',
      userId: 'user-1',
      plan: VipPackagePlan.ONE_MONTH,
      amount: 99000,
      status: PaymentOrderStatus.PENDING,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    };
    orderRepo.findOne.mockResolvedValueOnce(existing);

    const result = await service.createOrReuseOrder('user-1', {
      plan: VipPackagePlan.ONE_MONTH,
    });

    expect(result.id).toBe('ord-existing');
    expect(orderRepo.create).not.toHaveBeenCalled();
  });

  it('auto-expires overdue PENDING order when checking status', async () => {
    orderRepo.findOne.mockResolvedValueOnce({
      id: 'ord-exp',
      orderCode: 'MTVIP23456789',
      userId: 'user-1',
      plan: VipPackagePlan.ONE_MONTH,
      amount: 99000,
      paidAmount: 0,
      currency: 'VND',
      status: PaymentOrderStatus.PENDING,
      expiresAt: new Date(Date.now() - 5000),
      paidAt: null,
      paymentMeta: null,
    });

    const status = await service.getOrderStatusForUser(
      'MTVIP23456789',
      'user-1',
    );
    expect(status.status).toBe(PaymentOrderStatus.EXPIRED);
  });

  it('throws NotFoundException if order belongs to another user', async () => {
    orderRepo.findOne.mockResolvedValueOnce(null);
    await expect(
      service.getOrderStatusForUser('MTVIP23456789', 'other-user'),
    ).rejects.toThrow(NotFoundException);
  });
});
