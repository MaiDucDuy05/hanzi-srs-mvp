import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentOrder } from './entities/payment-order.entity';
import { PaymentTransaction } from './entities/payment-transaction.entity';
import { Subscription } from '../subscription/entities/subscription.entity';
import { User } from '../auth/entities/user.entity';
import { SubscriptionModule } from '../subscription/subscription.module';
import { AdminModule } from '../admin/admin.module';
import { MailModule } from '../mail/mail.module';
import { SepayVietQrProvider } from './providers/sepay-vietqr.provider';
import { SepayWebhookGuard } from './guards/sepay-webhook.guard';
import { PaymentPlanService } from './services/payment-plan.service';
import { PaymentOrderService } from './services/payment-order.service';
import { SepayWebhookService } from './services/sepay-webhook.service';
import { AdminPaymentService } from './services/admin-payment.service';
import { PaymentCronService } from './services/payment-cron.service';
import { PaymentController } from './controllers/payment.controller';
import { SepayWebhookController } from './controllers/sepay-webhook.controller';
import { AdminPaymentController } from './controllers/admin-payment.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PaymentOrder,
      PaymentTransaction,
      Subscription,
      User,
    ]),
    SubscriptionModule,
    AdminModule,
    MailModule,
  ],
  controllers: [
    PaymentController,
    SepayWebhookController,
    AdminPaymentController,
  ],
  providers: [
    SepayVietQrProvider,
    SepayWebhookGuard,
    PaymentPlanService,
    PaymentOrderService,
    SepayWebhookService,
    AdminPaymentService,
    PaymentCronService,
  ],
  exports: [PaymentPlanService, PaymentOrderService],
})
export class PaymentModule {}
