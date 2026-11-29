import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { PaymentOrder } from '../entities/payment-order.entity';
import { Subscription } from '../../subscription/entities/subscription.entity';
import {
  CreatePaymentOrderDto,
  MyPaymentOrdersQueryDto,
} from '../dto/payment.dto';
import {
  PaymentOrderStatus,
  PaymentProvider,
} from '../../../common/enums/payment.enums';
import {
  SubscriptionPlan,
  SubscriptionStatus,
} from '../../../common/enums/subscription.enums';
import { PaymentPlanService } from './payment-plan.service';
import { SepayVietQrProvider } from '../providers/sepay-vietqr.provider';
import { ConfigCacheService } from '../../config/config-cache.service';
import { paginatedResult } from '../../../common/helpers/query-helpers';

const SAFE_CHARSET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateRandomCode(length = 8): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += SAFE_CHARSET[bytes[i] % SAFE_CHARSET.length];
  }
  return out;
}

@Injectable()
export class PaymentOrderService {
  constructor(
    @InjectRepository(PaymentOrder)
    private readonly orderRepo: Repository<PaymentOrder>,
    @InjectRepository(Subscription)
    private readonly subRepo: Repository<Subscription>,
    private readonly planService: PaymentPlanService,
    private readonly sepayProvider: SepayVietQrProvider,
    private readonly configCache: ConfigCacheService,
  ) {}

  private async generateUniqueOrderCode(): Promise<string> {
    const prefix = await this.sepayProvider.getOrderPrefix();
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = `${prefix}${generateRandomCode(8)}`;
      const exists = await this.orderRepo.findOne({
        where: { orderCode: candidate },
        select: ['id'],
      });
      if (!exists) return candidate;
    }
    throw new BadRequestException('Không thể khởi tạo mã đơn hàng duy nhất.');
  }

  async createOrReuseOrder(userId: string, dto: CreatePaymentOrderDto) {
    const amount = await this.planService.getPriceForPlan(dto.plan);
    const ttlRaw = await this.configCache.get('PAYMENT_ORDER_TTL_MINUTES', 15);
    const ttlMinutes = Math.max(5, Number(ttlRaw) || 15);

    // Tái sử dụng đơn PENDING cùng gói & cùng giá nếu còn ít nhất 2 phút hiệu lực
    const minReuseExpiry = new Date(Date.now() + 2 * 60 * 1000);
    const reusable = await this.orderRepo.findOne({
      where: {
        userId,
        plan: dto.plan,
        amount,
        status: PaymentOrderStatus.PENDING,
        expiresAt: MoreThan(minReuseExpiry),
      },
      order: { createdAt: 'DESC' },
    });

    if (reusable) {
      // Làm mới QR meta phòng trường hợp admin vừa cập nhật số TK
      reusable.paymentMeta = await this.sepayProvider.buildCheckoutMeta(
        reusable.orderCode,
        reusable.amount,
      );
      return this.orderRepo.save(reusable);
    }

    // Hủy các đơn PENDING cũ khác gói/cận hết hạn của cùng user để tránh nhầm QR
    await this.orderRepo.update(
      { userId, status: PaymentOrderStatus.PENDING },
      { status: PaymentOrderStatus.CANCELLED },
    );

    const orderCode = await this.generateUniqueOrderCode();
    const paymentMeta = await this.sepayProvider.buildCheckoutMeta(
      orderCode,
      amount,
    );
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

    const order = this.orderRepo.create({
      orderCode,
      userId,
      plan: dto.plan,
      amount,
      paidAmount: 0,
      currency: 'VND',
      provider: PaymentProvider.SEPAY_VIETQR,
      status: PaymentOrderStatus.PENDING,
      paymentMeta,
      expiresAt,
    });

    return this.orderRepo.save(order);
  }

  async getMyOrders(userId: string, q: MyPaymentOrdersQueryDto) {
    const { page = 1, limit = 10, status } = q;
    const where: Record<string, unknown> = { userId };
    if (status) where.status = status;

    const [data, total] = await this.orderRepo.findAndCount({
      where,
      skip: (page - 1) * limit,
      take: limit,
      order: { createdAt: 'DESC' },
    });

    const now = Date.now();
    for (const ord of data) {
      if (
        ord.status === PaymentOrderStatus.PENDING &&
        new Date(ord.expiresAt).getTime() < now
      ) {
        ord.status = PaymentOrderStatus.EXPIRED;
        await this.orderRepo.update(ord.id, {
          status: PaymentOrderStatus.EXPIRED,
        });
      }
    }

    return paginatedResult(data, total, page, limit);
  }

  async getOrderStatusForUser(orderCode: string, userId: string) {
    const order = await this.orderRepo.findOne({
      where: { orderCode: orderCode.toUpperCase(), userId },
    });
    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng');
    }

    if (
      order.status === PaymentOrderStatus.PENDING &&
      new Date(order.expiresAt).getTime() < Date.now()
    ) {
      order.status = PaymentOrderStatus.EXPIRED;
      await this.orderRepo.save(order);
    }

    let vipExpiresAt: Date | null = null;
    if (order.status === PaymentOrderStatus.PAID) {
      const sub = await this.subRepo.findOne({
        where: {
          userId,
          plan: SubscriptionPlan.VIP,
          status: SubscriptionStatus.ACTIVE,
        },
        order: { createdAt: 'DESC' },
      });
      vipExpiresAt = sub?.expiresAt ?? null;
    }

    return {
      id: order.id,
      orderCode: order.orderCode,
      plan: order.plan,
      amount: order.amount,
      paidAmount: order.paidAmount,
      remainingAmount: Math.max(0, order.amount - order.paidAmount),
      currency: order.currency,
      status: order.status,
      expiresAt: order.expiresAt,
      paidAt: order.paidAt,
      paymentMeta: order.paymentMeta,
      vipExpiresAt,
    };
  }

  async cancelMyOrder(orderCode: string, userId: string) {
    const order = await this.orderRepo.findOne({
      where: { orderCode: orderCode.toUpperCase(), userId },
    });
    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng');
    }
    if (order.status !== PaymentOrderStatus.PENDING) {
      throw new BadRequestException('Chỉ có thể hủy đơn hàng đang chờ thanh toán');
    }
    order.status = PaymentOrderStatus.CANCELLED;
    return this.orderRepo.save(order);
  }
}
