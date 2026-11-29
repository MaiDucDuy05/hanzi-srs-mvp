import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../common/base.entity';
import {
  PaymentOrderStatus,
  PaymentProvider,
} from '../../../common/enums/payment.enums';
import { VipPackagePlan } from '../../../common/enums/subscription.enums';
import { User } from '../../auth/entities/user.entity';
import { Subscription } from '../../subscription/entities/subscription.entity';

export interface PaymentOrderMeta {
  qrUrl?: string;
  bankCode?: string;
  accountNumber?: string;
  accountName?: string;
  transferContent?: string;
  checkoutUrl?: string;
  [key: string]: unknown;
}

/**
 * Đơn hàng thanh toán nâng cấp VIP (SePay / cổng thanh toán online).
 * Giá luôn được tính phía server từ SystemConfig lúc khởi tạo đơn.
 */
@Entity('payment_orders')
@Index('idx_payment_orders_user_status', ['userId', 'status'])
@Index('idx_payment_orders_status_expires', ['status', 'expiresAt'])
export class PaymentOrder extends BaseEntity {
  @Index('uq_payment_orders_order_code', { unique: true })
  @Column({ name: 'order_code', type: 'varchar', length: 32 })
  orderCode: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'varchar', length: 20 })
  plan: VipPackagePlan;

  /** Tổng số tiền cần thanh toán (VND nguyên). */
  @Column({ type: 'int' })
  amount: number;

  /** Tổng số tiền thực tế đã nhận qua một hoặc nhiều lần chuyển khoản (VND). */
  @Column({ name: 'paid_amount', type: 'int', default: 0 })
  paidAmount: number;

  @Column({ type: 'varchar', length: 3, default: 'VND' })
  currency: string;

  @Column({
    type: 'varchar',
    length: 20,
    default: PaymentProvider.SEPAY_VIETQR,
  })
  provider: PaymentProvider;

  @Column({
    type: 'varchar',
    length: 20,
    default: PaymentOrderStatus.PENDING,
  })
  status: PaymentOrderStatus;

  @Column({ name: 'payment_meta', type: 'jsonb', nullable: true })
  paymentMeta: PaymentOrderMeta | null;

  @Column({ name: 'subscription_id', type: 'uuid', nullable: true })
  subscriptionId: string | null;

  @ManyToOne(() => Subscription, { nullable: true })
  @JoinColumn({ name: 'subscription_id' })
  subscription: Subscription | null;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;
}
