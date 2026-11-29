import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { PaymentOrder } from '../entities/payment-order.entity';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { User } from '../../auth/entities/user.entity';
import {
  AdminPaymentOrdersQueryDto,
  AdminTransactionsQueryDto,
  ManualReconcileDto,
} from '../dto/payment.dto';
import {
  PaymentOrderStatus,
  PaymentProvider,
  TransactionReconcileStatus,
} from '../../../common/enums/payment.enums';
import { VipPackagePlan } from '../../../common/enums/subscription.enums';
import {
  SubscriptionActivationService,
  getPlanDisplayLabel,
} from '../../subscription/subscription-activation.service';
import { AuditLogService } from '../../admin/audit-log.service';
import { MailService } from '../../mail/mail.service';
import { paginatedResult } from '../../../common/helpers/query-helpers';

@Injectable()
export class AdminPaymentService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(PaymentOrder)
    private readonly orderRepo: Repository<PaymentOrder>,
    @InjectRepository(PaymentTransaction)
    private readonly txRepo: Repository<PaymentTransaction>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly activationService: SubscriptionActivationService,
    private readonly auditLogService: AuditLogService,
    private readonly mailService: MailService,
  ) {}

  async listOrders(q: AdminPaymentOrdersQueryDto) {
    const { page = 1, limit = 20, status, plan, search } = q;
    const qb = this.orderRepo
      .createQueryBuilder('o')
      .leftJoin(User, 'u', 'u.id = o.user_id')
      .addSelect(['u.email', 'u.fullName'])
      .orderBy('o.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (status) {
      qb.andWhere('o.status = :status', { status });
    }
    if (plan) {
      qb.andWhere('o.plan = :plan', { plan });
    }
    if (search && search.trim()) {
      const kw = `%${search.trim()}%`;
      qb.andWhere(
        '(o.order_code ILIKE :kw OR u.email ILIKE :kw OR u.full_name ILIKE :kw)',
        { kw },
      );
    }

    const [orders, total] = await qb.getManyAndCount();

    if (orders.length > 0) {
      const userIds = Array.from(new Set(orders.map((o) => o.userId)));
      const users = await this.userRepo.find({ where: { id: In(userIds) } });
      const userMap = new Map(users.map((u) => [u.id, u]));
      for (const ord of orders) {
        const u = userMap.get(ord.userId);
        (ord as any).userEmail = u?.email ?? null;
        (ord as any).userName = u?.fullName ?? null;
      }
    }

    return paginatedResult(orders, total, page, limit);
  }

  async listTransactions(q: AdminTransactionsQueryDto) {
    const { page = 1, limit = 20, reconcileStatus, search } = q;
    const qb = this.txRepo
      .createQueryBuilder('t')
      .leftJoinAndSelect('t.order', 'o')
      .orderBy('t.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (reconcileStatus) {
      qb.andWhere('t.reconcile_status = :reconcileStatus', { reconcileStatus });
    }
    if (search && search.trim()) {
      const kw = `%${search.trim()}%`;
      qb.andWhere(
        '(t.provider_tx_id ILIKE :kw OR t.reference_code ILIKE :kw OR t.content ILIKE :kw OR t.order_code_extracted ILIKE :kw)',
        { kw },
      );
    }

    const [data, total] = await qb.getManyAndCount();
    return paginatedResult(data, total, page, limit);
  }

  async manualReconcileTransaction(
    txId: string,
    dto: ManualReconcileDto,
    adminId: string,
  ) {
    const result = await this.dataSource.transaction(async (em) => {
      const txRepo = em.getRepository(PaymentTransaction);
      const orderRepo = em.getRepository(PaymentOrder);
      const userRepo = em.getRepository(User);

      const tx = await txRepo
        .createQueryBuilder('t')
        .setLock('pessimistic_write')
        .where('t.id = :txId', { txId })
        .getOne();

      if (!tx) throw new NotFoundException('Không tìm thấy giao dịch');
      if (
        tx.reconcileStatus === TransactionReconcileStatus.MATCHED ||
        tx.reconcileStatus === TransactionReconcileStatus.MANUAL_MATCHED
      ) {
        throw new BadRequestException('Giao dịch này đã được đối soát trước đó');
      }

      let order: PaymentOrder | null = null;

      if (dto.orderCode) {
        order = await orderRepo
          .createQueryBuilder('o')
          .setLock('pessimistic_write')
          .where('o.order_code = :orderCode', {
            orderCode: dto.orderCode.trim().toUpperCase(),
          })
          .getOne();
        if (!order) {
          throw new NotFoundException(
            `Không tìm thấy đơn hàng với mã ${dto.orderCode}`,
          );
        }
      } else if (dto.userId && dto.plan) {
        const userExists = await userRepo.findOne({ where: { id: dto.userId } });
        if (!userExists) throw new NotFoundException('Không tìm thấy học viên');

        order = orderRepo.create({
          orderCode: `MANUAL${Date.now().toString(36).toUpperCase()}`,
          userId: dto.userId,
          plan: dto.plan,
          amount: tx.transferAmount,
          paidAmount: 0,
          currency: 'VND',
          provider: PaymentProvider.MANUAL,
          status: PaymentOrderStatus.PENDING,
          expiresAt: new Date(),
        });
        order = await orderRepo.save(order);
      } else if (tx.orderId) {
        order = await orderRepo
          .createQueryBuilder('o')
          .setLock('pessimistic_write')
          .where('o.id = :id', { id: tx.orderId })
          .getOne();
      }

      if (!order) {
        throw new BadRequestException(
          'Vui lòng nhập Mã đơn hàng hoặc chọn Học viên + Gói VIP để đối soát',
        );
      }

      const user = await userRepo.findOne({ where: { id: order.userId } });
      if (!user) throw new NotFoundException('Không tìm thấy học viên của đơn');

      const targetPlan: VipPackagePlan = dto.plan ?? order.plan;
      order.plan = targetPlan;
      if (tx.orderId !== order.id) {
        order.paidAmount += tx.transferAmount;
      }
      order.status = PaymentOrderStatus.PAID;
      order.paidAt = new Date();

      const sub = await this.activationService.activateOrExtendFullVip(
        em,
        user.id,
        targetPlan,
      );
      order.subscriptionId = sub.id;

      tx.orderId = order.id;
      tx.reconcileStatus = TransactionReconcileStatus.MANUAL_MATCHED;

      await orderRepo.save(order);
      await txRepo.save(tx);

      return { tx, order, sub, user };
    });

    void this.mailService.sendVipActivatedEmail({
      to: result.user.email,
      fullName: result.user.fullName,
      planLabel: getPlanDisplayLabel(result.order.plan),
      amount: result.order.paidAmount,
      expiresAt: result.sub.expiresAt!,
      orderCode: result.order.orderCode,
    });

    await this.auditLogService.logAction(
      adminId,
      'MANUAL_RECONCILE_PAYMENT',
      'PaymentTransaction',
      result.tx.id,
      'system',
      {
        reason: dto.note || 'Đối soát thủ công giao dịch SePay',
        newValue: {
          orderCode: result.order.orderCode,
          userId: result.user.id,
          plan: result.order.plan,
          vipExpiresAt: result.sub.expiresAt,
        },
      },
    );

    return {
      orderCode: result.order.orderCode,
      vipExpiresAt: result.sub.expiresAt,
      reconcileStatus: result.tx.reconcileStatus,
    };
  }
}
