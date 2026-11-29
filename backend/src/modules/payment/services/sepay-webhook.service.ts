import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryFailedError } from 'typeorm';
import { PaymentOrder } from '../entities/payment-order.entity';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { User } from '../../auth/entities/user.entity';
import { Subscription } from '../../subscription/entities/subscription.entity';
import { SepayWebhookPayloadDto } from '../dto/payment.dto';
import { SepayVietQrProvider } from '../providers/sepay-vietqr.provider';
import {
  SubscriptionActivationService,
  getPlanDisplayLabel,
} from '../../subscription/subscription-activation.service';
import { MailService } from '../../mail/mail.service';
import {
  PaymentOrderStatus,
  PaymentProvider,
  TransactionReconcileStatus,
} from '../../../common/enums/payment.enums';

const LATE_PAYMENT_GRACE_MS = 24 * 60 * 60 * 1000; // 24 giờ

function parseSepayDate(raw?: string): Date | null {
  if (!raw) return null;
  // SePay gửi "YYYY-MM-DD HH:mm:ss" theo giờ VN (+07:00)
  const isoLike = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}+07:00`;
  const parsed = new Date(isoLike);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof QueryFailedError &&
    (err as any).driverError?.code === '23505'
  );
}

@Injectable()
export class SepayWebhookService {
  private readonly logger = new Logger(SepayWebhookService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly sepayProvider: SepayVietQrProvider,
    private readonly activationService: SubscriptionActivationService,
    private readonly mailService: MailService,
  ) {}

  async processWebhook(payload: SepayWebhookPayloadDto) {
    const providerTxId = String(payload.id).trim();
    const transferAmount = Math.round(Number(payload.transferAmount) || 0);
    const transferType = String(payload.transferType || '').toLowerCase();
    const orderCode = await this.sepayProvider.extractOrderCode(
      payload.code,
      payload.content,
    );

    try {
      const outcome = await this.dataSource.transaction(async (em) => {
        const txRepo = em.getRepository(PaymentTransaction);
        const orderRepo = em.getRepository(PaymentOrder);
        const userRepo = em.getRepository(User);

        // 1. Insert transaction đầu tiên để đảm bảo Idempotency tuyệt đối (unique provider + provider_tx_id)
        const tx = txRepo.create({
          provider: PaymentProvider.SEPAY_VIETQR,
          providerTxId,
          referenceCode: payload.referenceCode ?? null,
          orderCodeExtracted: orderCode,
          gatewayBank: payload.gateway ?? null,
          accountNumber: payload.accountNumber ?? null,
          transferType,
          transferAmount,
          content: payload.content ?? payload.description ?? null,
          transactionDate: parseSepayDate(payload.transactionDate),
          reconcileStatus:
            transferType === 'in'
              ? TransactionReconcileStatus.UNMATCHED
              : TransactionReconcileStatus.IGNORED,
          rawPayload: payload as unknown as Record<string, unknown>,
          processedAt: new Date(),
        });
        await txRepo.save(tx);

        // Bỏ qua giao dịch tiền ra
        if (transferType !== 'in' || transferAmount <= 0) {
          return { status: 'IGNORED' as const };
        }

        // Không trích xuất được mã đơn -> lưu UNMATCHED để Admin đối soát
        if (!orderCode) {
          this.logger.warn(
            `Giao dịch SePay #${providerTxId} (${transferAmount}đ) không khớp mã đơn nào: "${payload.content}"`,
          );
          return { status: 'UNMATCHED' as const };
        }

        // 2. Khóa dòng PaymentOrder (SELECT ... FOR UPDATE)
        const order = await orderRepo
          .createQueryBuilder('o')
          .setLock('pessimistic_write')
          .where('o.order_code = :orderCode', { orderCode })
          .getOne();

        if (!order) {
          this.logger.warn(
            `Giao dịch SePay #${providerTxId} chứa mã ${orderCode} nhưng đơn không tồn tại.`,
          );
          return { status: 'UNMATCHED' as const };
        }

        tx.orderId = order.id;

        // Nếu đơn đã thanh toán hoặc hoàn tiền trước đó -> ghi nhận OVERPAID, không cộng VIP lần 2
        if (
          order.status === PaymentOrderStatus.PAID ||
          order.status === PaymentOrderStatus.REFUNDED
        ) {
          order.paidAmount += transferAmount;
          tx.reconcileStatus = TransactionReconcileStatus.OVERPAID;
          await orderRepo.save(order);
          await txRepo.save(tx);
          return { status: 'OVERPAID' as const };
        }

        // Kiểm tra cửa sổ gia hạn thanh toán trễ (24h) nếu đơn đã EXPIRED/CANCELLED
        if (
          order.status === PaymentOrderStatus.EXPIRED ||
          order.status === PaymentOrderStatus.CANCELLED
        ) {
          const ageMs = Date.now() - new Date(order.createdAt).getTime();
          if (ageMs > LATE_PAYMENT_GRACE_MS) {
            tx.reconcileStatus = TransactionReconcileStatus.UNMATCHED;
            await txRepo.save(tx);
            return { status: 'UNMATCHED' as const };
          }
        }

        // 3. Cộng dồn số tiền nhận được vào đơn
        order.paidAmount += transferAmount;
        const user = await userRepo.findOne({ where: { id: order.userId } });

        if (order.paidAmount < order.amount) {
          order.status = PaymentOrderStatus.UNDERPAID;
          tx.reconcileStatus = TransactionReconcileStatus.UNDERPAID;
          await orderRepo.save(order);
          await txRepo.save(tx);
          return {
            status: 'UNDERPAID' as const,
            order,
            user,
          };
        }

        // 4. Đủ (hoặc dư) tiền -> Kích hoạt / gia hạn gói Full VIP trong cùng transaction
        let sub: Subscription | null = null;
        if (user) {
          sub = await this.activationService.activateOrExtendFullVip(
            em,
            user.id,
            order.plan,
          );
          order.subscriptionId = sub.id;
        }

        order.status = PaymentOrderStatus.PAID;
        order.paidAt = new Date();
        tx.reconcileStatus =
          order.paidAmount > order.amount
            ? TransactionReconcileStatus.OVERPAID
            : TransactionReconcileStatus.MATCHED;

        await orderRepo.save(order);
        await txRepo.save(tx);

        return {
          status: 'PAID' as const,
          order,
          sub,
          user,
        };
      });

      // 5. Gửi email thông báo bất đồng bộ sau khi commit DB thành công
      if (outcome.status === 'PAID' && outcome.user && outcome.sub) {
        void this.mailService.sendVipActivatedEmail({
          to: outcome.user.email,
          fullName: outcome.user.fullName,
          planLabel: getPlanDisplayLabel(outcome.order.plan),
          amount: outcome.order.paidAmount,
          expiresAt: outcome.sub.expiresAt!,
          orderCode: outcome.order.orderCode,
        });
      } else if (outcome.status === 'UNDERPAID' && outcome.user) {
        void this.mailService.sendVipUnderpaidEmail({
          to: outcome.user.email,
          fullName: outcome.user.fullName,
          orderCode: outcome.order.orderCode,
          paidAmount: outcome.order.paidAmount,
          remainingAmount: Math.max(
            0,
            outcome.order.amount - outcome.order.paidAmount,
          ),
        });
      }

      return { success: true, status: outcome.status };
    } catch (err) {
      if (isUniqueViolation(err)) {
        this.logger.log(
          `Bỏ qua webhook SePay trùng lặp provider_tx_id=${providerTxId}`,
        );
        return { success: true, duplicate: true };
      }
      throw err;
    }
  }
}
