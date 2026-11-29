import {
  Injectable,
  BadRequestException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  Repository,
  Between,
  MoreThan,
  In,
  DataSource,
} from 'typeorm';
import { Subscription } from './entities/subscription.entity';
import { VipUpgradeRequest } from './entities/vip-upgrade-request.entity';
import { PaymentOrder } from '../payment/entities/payment-order.entity';
import { User } from '../auth/entities/user.entity';
import { AuditLogService } from '../admin/audit-log.service';
import { MailService } from '../mail/mail.service';
import {
  SubscriptionActivationService,
  getPlanDisplayLabel,
} from './subscription-activation.service';
import {
  SubscriptionStatus,
  SubscriptionPlan,
  UpgradeRequestStatus,
} from '../../common/enums/subscription.enums';
import { PaymentOrderStatus } from '../../common/enums/payment.enums';
import { paginatedResult, findOrNotFound } from '../../common/helpers/query-helpers';

@Injectable()
export class AdminSubscriptionService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Subscription) private subRepo: Repository<Subscription>,
    @InjectRepository(VipUpgradeRequest) private reqRepo: Repository<VipUpgradeRequest>,
    @InjectRepository(PaymentOrder) private orderRepo: Repository<PaymentOrder>,
    @InjectRepository(User) private userRepo: Repository<User>,
    private readonly auditLogService: AuditLogService,
    private readonly activationService: SubscriptionActivationService,
    private readonly mailService: MailService,
  ) {}

  async getStats() {
    const totalVipUsers = await this.subRepo.count({
      where: {
        plan: SubscriptionPlan.VIP,
        status: SubscriptionStatus.ACTIVE,
        expiresAt: MoreThan(new Date()),
      },
    });
    const pendingRequests = await this.reqRepo.count({
      where: { status: UpgradeRequestStatus.PENDING },
    });

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);
    const endOfMonth = new Date();
    endOfMonth.setMonth(endOfMonth.getMonth() + 1, 0);
    endOfMonth.setHours(23, 59, 59, 999);

    const [requestsThisMonth, paidOrdersThisMonth] = await Promise.all([
      this.reqRepo.find({
        where: {
          status: UpgradeRequestStatus.APPROVED,
          reviewedAt: Between(startOfMonth, endOfMonth),
        },
      }),
      this.orderRepo.find({
        where: {
          status: PaymentOrderStatus.PAID,
          paidAt: Between(startOfMonth, endOfMonth),
        },
      }),
    ]);

    const manualRevenue = requestsThisMonth.reduce(
      (sum, req) => sum + Number(req.amount || 0),
      0,
    );
    const sepayRevenue = paidOrdersThisMonth.reduce(
      (sum, ord) => sum + Number(ord.paidAmount || ord.amount || 0),
      0,
    );
    const monthlyRevenue = manualRevenue + sepayRevenue;

    const next7Days = new Date();
    next7Days.setDate(next7Days.getDate() + 7);
    const expiringSoonList = await this.subRepo.find({
      where: {
        plan: SubscriptionPlan.VIP,
        status: SubscriptionStatus.ACTIVE,
        expiresAt: Between(new Date(), next7Days),
      },
    });

    const expiringSoon: { user_id: string; name: string; expires_at: Date | null }[] = [];
    if (expiringSoonList.length > 0) {
      const userIds = expiringSoonList.map((s) => s.userId);
      const users = await this.userRepo.find({ where: { id: In(userIds) } });
      const userMap = new Map(users.map((u) => [u.id, u]));
      for (const sub of expiringSoonList) {
        const u = userMap.get(sub.userId);
        if (u) {
          expiringSoon.push({
            user_id: u.id,
            name: u.fullName,
            expires_at: sub.expiresAt,
          });
        }
      }
    }

    return { totalVipUsers, pendingRequests, monthlyRevenue, expiringSoon };
  }

  async getRequests(q: any) {
    const { page = 1, limit = 20, status } = q;
    const where: any = {};
    if (status) where.status = status;

    const [data, total] = await this.reqRepo.findAndCount({
      where,
      skip: (page - 1) * limit,
      take: limit,
      order: { requestedAt: 'DESC' },
    });

    if (data.length > 0) {
      const userIds = data.map((d) => d.userId);
      const users = await this.userRepo.find({ where: { id: In(userIds) } });
      const userMap = new Map(users.map((u) => [u.id, u]));
      for (const req of data) {
        const u = userMap.get(req.userId);
        (req as any).userEmail = u?.email;
        (req as any).userName = u?.fullName;
      }
    }

    return paginatedResult(data, total, page, limit);
  }

  async approveRequest(id: string, reviewedBy: string) {
    const { user, sub, req } = await this.dataSource.transaction(async (em) => {
      const reqEntity = await findOrNotFound(
        em.getRepository(VipUpgradeRequest),
        id,
        'VIP request',
      );
      if (reqEntity.status !== UpgradeRequestStatus.PENDING) {
        throw new BadRequestException('Request is not pending');
      }

      const userEntity = await findOrNotFound(
        em.getRepository(User),
        reqEntity.userId,
        'User',
      );

      reqEntity.status = UpgradeRequestStatus.APPROVED;
      reqEntity.reviewedBy = reviewedBy;
      reqEntity.reviewedAt = new Date();
      await em.getRepository(VipUpgradeRequest).save(reqEntity);

      const activatedSub = await this.activationService.activateOrExtendFullVip(
        em,
        userEntity.id,
        reqEntity.plan,
      );

      return { user: userEntity, sub: activatedSub, req: reqEntity };
    });

    void this.mailService.sendVipActivatedEmail({
      to: user.email,
      fullName: user.fullName,
      planLabel: getPlanDisplayLabel(req.plan),
      amount: Number(req.amount || 0),
      expiresAt: sub.expiresAt!,
    });

    await this.auditLogService.logAction(
      reviewedBy,
      'APPROVE_VIP_REQUEST',
      'Subscription',
      sub.id,
      'system',
      {
        reason: 'Duyệt yêu cầu VIP thủ công',
        newValue: { status: sub.status, expiresAt: sub.expiresAt },
      },
    );

    return { message: 'Approved' };
  }

  async rejectRequest(id: string, reviewedBy: string, note?: string | null) {
    const req = await findOrNotFound(this.reqRepo, id, 'VIP request');
    if (req.status !== UpgradeRequestStatus.PENDING) {
      throw new BadRequestException('Request is not pending');
    }

    req.status = UpgradeRequestStatus.REJECTED;
    req.reviewedBy = reviewedBy;
    req.reviewedAt = new Date();
    if (note) req.note = note;
    await this.reqRepo.save(req);

    const user = await findOrNotFound(this.userRepo, req.userId, 'User');
    void this.mailService.sendVipRejectedEmail({
      to: user.email,
      fullName: user.fullName,
      reason: note || 'Thông tin thanh toán chưa hợp lệ',
    });

    await this.auditLogService.logAction(
      reviewedBy,
      'REJECT_VIP_REQUEST',
      'VipUpgradeRequest',
      req.id,
      'system',
      {
        reason: note || 'Từ chối yêu cầu VIP',
        newValue: { status: req.status },
      },
    );

    return { message: 'Rejected' };
  }

  async extendSubscription(userId: string, adminId: string, days: number, note?: string) {
    const sub = await this.subRepo.findOne({
      where: { userId, plan: SubscriptionPlan.VIP },
      order: { createdAt: 'DESC' },
    });
    if (!sub) throw new BadRequestException('No VIP subscription found');

    const base =
      sub.expiresAt && new Date(sub.expiresAt) > new Date()
        ? new Date(sub.expiresAt)
        : new Date();
    base.setDate(base.getDate() + days);
    sub.expiresAt = base;
    sub.status = SubscriptionStatus.ACTIVE;
    await this.subRepo.save(sub);

    const user = await findOrNotFound(this.userRepo, userId, 'User');
    void this.mailService.sendVipActivatedEmail({
      to: user.email,
      fullName: user.fullName,
      planLabel: `Gia hạn thêm ${days} ngày`,
      expiresAt: sub.expiresAt,
    });

    await this.auditLogService.logAction(
      adminId,
      'EXTEND_VIP',
      'Subscription',
      sub.id,
      'system',
      {
        reason: note || 'Gia hạn VIP thủ công',
        newValue: { expiresAt: sub.expiresAt },
      },
    );

    return { message: 'Extended' };
  }

  async cancelSubscription(userId: string, adminId: string, note?: string) {
    const sub = await this.subRepo.findOne({
      where: { userId, plan: SubscriptionPlan.VIP, status: SubscriptionStatus.ACTIVE },
    });
    if (sub) {
      sub.status = SubscriptionStatus.EXPIRED;
      await this.subRepo.save(sub);
    }

    const user = await findOrNotFound(this.userRepo, userId, 'User');
    void this.mailService.sendVipExpiredEmail({
      to: user.email,
      fullName: user.fullName,
    });

    await this.auditLogService.logAction(
      adminId,
      'CANCEL_VIP',
      'Subscription',
      sub?.id || 'unknown',
      'system',
      {
        reason: note || 'Hủy gói VIP thủ công',
      },
    );

    return { message: 'Cancelled' };
  }
}
