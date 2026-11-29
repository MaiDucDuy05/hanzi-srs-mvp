import { Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm';
import { BaseEntity } from '../../../common/base.entity';
import {
  PaymentProvider,
  TransactionReconcileStatus,
} from '../../../common/enums/payment.enums';
import { PaymentOrder } from './payment-order.entity';

/**
 * Sổ cái giao dịch webhook thô từ SePay / cổng thanh toán (append-only).
 * Đảm bảo Idempotency tuyệt đối qua unique(provider, provider_tx_id).
 */
@Entity('payment_transactions')
@Unique('uq_payment_tx_provider_id', ['provider', 'providerTxId'])
@Index('idx_payment_tx_reconcile_status', ['reconcileStatus'])
@Index('idx_payment_tx_order_id', ['orderId'])
export class PaymentTransaction extends BaseEntity {
  @Column({
    type: 'varchar',
    length: 20,
    default: PaymentProvider.SEPAY_VIETQR,
  })
  provider: PaymentProvider;

  @Column({ name: 'provider_tx_id', type: 'varchar', length: 100 })
  providerTxId: string;

  @Column({
    name: 'reference_code',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  referenceCode: string | null;

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId: string | null;

  @ManyToOne(() => PaymentOrder, { nullable: true })
  @JoinColumn({ name: 'order_id' })
  order: PaymentOrder | null;

  @Column({
    name: 'order_code_extracted',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  orderCodeExtracted: string | null;

  @Column({
    name: 'gateway_bank',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  gatewayBank: string | null;

  @Column({
    name: 'account_number',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  accountNumber: string | null;

  @Column({ name: 'transfer_type', type: 'varchar', length: 10 })
  transferType: string;

  @Column({ name: 'transfer_amount', type: 'int' })
  transferAmount: number;

  @Column({ type: 'text', nullable: true })
  content: string | null;

  @Column({ name: 'transaction_date', type: 'timestamptz', nullable: true })
  transactionDate: Date | null;

  @Column({
    name: 'reconcile_status',
    type: 'varchar',
    length: 20,
    default: TransactionReconcileStatus.UNMATCHED,
  })
  reconcileStatus: TransactionReconcileStatus;

  @Column({ name: 'raw_payload', type: 'jsonb' })
  rawPayload: Record<string, unknown>;

  @Column({
    name: 'processed_at',
    type: 'timestamptz',
    default: () => 'CURRENT_TIMESTAMP',
  })
  processedAt: Date;
}
