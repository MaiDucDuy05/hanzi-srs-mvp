import { PaymentProvider } from '../../../common/enums/payment.enums';
import { PaymentOrderMeta } from '../entities/payment-order.entity';

export interface PaymentGatewayProvider {
  readonly providerKey: PaymentProvider;

  buildCheckoutMeta(
    orderCode: string,
    amount: number,
  ): Promise<PaymentOrderMeta>;

  extractOrderCode(
    code?: string | null,
    content?: string | null,
  ): Promise<string | null>;
}
