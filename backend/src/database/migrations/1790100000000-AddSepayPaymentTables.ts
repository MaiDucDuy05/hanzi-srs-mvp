import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSepayPaymentTables1790100000000 implements MigrationInterface {
  name = 'AddSepayPaymentTables1790100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "payment_orders" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "order_code" character varying(32) NOT NULL,
        "user_id" uuid NOT NULL,
        "plan" character varying(20) NOT NULL,
        "amount" integer NOT NULL,
        "paid_amount" integer NOT NULL DEFAULT 0,
        "currency" character varying(3) NOT NULL DEFAULT 'VND',
        "provider" character varying(20) NOT NULL DEFAULT 'SEPAY_VIETQR',
        "status" character varying(20) NOT NULL DEFAULT 'PENDING',
        "payment_meta" jsonb,
        "subscription_id" uuid,
        "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        "paid_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_payment_orders_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payment_orders_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_payment_orders_subscription" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_payment_orders_order_code" ON "payment_orders" ("order_code")
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_payment_orders_user_status" ON "payment_orders" ("user_id", "status")
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_payment_orders_status_expires" ON "payment_orders" ("status", "expires_at")
    `);

    await queryRunner.query(`
      CREATE TABLE "payment_transactions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "provider" character varying(20) NOT NULL DEFAULT 'SEPAY_VIETQR',
        "provider_tx_id" character varying(100) NOT NULL,
        "reference_code" character varying(100),
        "order_id" uuid,
        "order_code_extracted" character varying(50),
        "gateway_bank" character varying(50),
        "account_number" character varying(50),
        "transfer_type" character varying(10) NOT NULL,
        "transfer_amount" integer NOT NULL,
        "content" text,
        "transaction_date" TIMESTAMP WITH TIME ZONE,
        "reconcile_status" character varying(20) NOT NULL DEFAULT 'UNMATCHED',
        "raw_payload" jsonb NOT NULL,
        "processed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_transactions_id" PRIMARY KEY ("id"),
        CONSTRAINT "uq_payment_tx_provider_id" UNIQUE ("provider", "provider_tx_id"),
        CONSTRAINT "FK_payment_transactions_order" FOREIGN KEY ("order_id") REFERENCES "payment_orders"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "idx_payment_tx_reconcile_status" ON "payment_transactions" ("reconcile_status")
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_payment_tx_order_id" ON "payment_transactions" ("order_id")
    `);

    // Seed mặc định các khóa cấu hình thương mại & ngân hàng SePay nếu chưa tồn tại
    await queryRunner.query(`
      INSERT INTO "system_configs" ("key", "value", "valueType", "group", "description", "updatedAt")
      VALUES
        ('VIP_PRICE_MONTHLY', '99000', 'INT', 'commerce', 'Giá gói VIP 1 tháng (VND)', now()),
        ('VIP_PRICE_SIX_MONTHS', '499000', 'INT', 'commerce', 'Giá gói VIP 6 tháng (VND)', now()),
        ('VIP_PRICE_YEARLY', '990000', 'INT', 'commerce', 'Giá gói VIP 1 năm (VND)', now()),
        ('PAYMENT_ORDER_TTL_MINUTES', '15', 'INT', 'commerce', 'Thời gian hiệu lực mã QR đơn thanh toán (phút)', now()),
        ('SEPAY_BANK_CODE', 'MB', 'STRING', 'commerce', 'Mã ngân hàng nhận tiền SePay/VietQR (VD: MB, VCB, ACB, TCB)', now()),
        ('SEPAY_ACCOUNT_NUMBER', '0000000000', 'STRING', 'commerce', 'Số tài khoản ngân hàng liên kết SePay', now()),
        ('SEPAY_ACCOUNT_NAME', 'MAM TRE HOA NGU', 'STRING', 'commerce', 'Tên chủ tài khoản ngân hàng hiển thị cho học viên', now()),
        ('SEPAY_ORDER_PREFIX', 'MTVIP', 'STRING', 'commerce', 'Tiền tố nội dung chuyển khoản tự động nhận diện đơn (không dấu, viết hoa)', now())
      ON CONFLICT ("key") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_payment_tx_order_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_payment_tx_reconcile_status"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_transactions"`);

    await queryRunner.query(`DROP INDEX IF EXISTS "idx_payment_orders_status_expires"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_payment_orders_user_status"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "uq_payment_orders_order_code"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_orders"`);
  }
}
