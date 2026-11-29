import { Injectable } from '@nestjs/common';
import { ConfigCacheService } from '../../config/config-cache.service';
import { PaymentProvider } from '../../../common/enums/payment.enums';
import { PaymentOrderMeta } from '../entities/payment-order.entity';
import { PaymentGatewayProvider } from './payment-gateway.interface';

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Adapter tích hợp SePay VietQR động (`https://qr.sepay.vn/img`) + Webhook.
 */
@Injectable()
export class SepayVietQrProvider implements PaymentGatewayProvider {
  readonly providerKey = PaymentProvider.SEPAY_VIETQR;

  constructor(private readonly configCache: ConfigCacheService) {}

  async getOrderPrefix(): Promise<string> {
    const raw = String(
      (await this.configCache.get('SEPAY_ORDER_PREFIX', 'MTVIP')) || 'MTVIP',
    )
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    return raw || 'MTVIP';
  }

  async getBankConfig() {
    const [bankCode, accountNumber, accountName, orderPrefix] =
      await Promise.all([
        this.configCache.get('SEPAY_BANK_CODE', 'MB'),
        this.configCache.get('SEPAY_ACCOUNT_NUMBER', '0000000000'),
        this.configCache.get('SEPAY_ACCOUNT_NAME', 'MAM TRE HOA NGU'),
        this.getOrderPrefix(),
      ]);

    const cleanAcc = String(accountNumber || '').trim();
    const isConfigured =
      cleanAcc.length >= 6 && !/^0+$/.test(cleanAcc);

    return {
      bankCode: String(bankCode || 'MB').trim(),
      accountNumber: cleanAcc,
      accountName: String(accountName || 'MAM TRE HOA NGU').trim(),
      orderPrefix,
      isConfigured,
    };
  }

  async buildCheckoutMeta(
    orderCode: string,
    amount: number,
  ): Promise<PaymentOrderMeta> {
    const { bankCode, accountNumber, accountName } = await this.getBankConfig();
    const qrUrl =
      `https://qr.sepay.vn/img?acc=${encodeURIComponent(accountNumber)}` +
      `&bank=${encodeURIComponent(bankCode)}` +
      `&amount=${Math.max(0, Math.round(amount))}` +
      `&des=${encodeURIComponent(orderCode)}` +
      `&template=compact`;

    return {
      qrUrl,
      bankCode,
      accountNumber,
      accountName,
      transferContent: orderCode,
    };
  }

  async extractOrderCode(
    code?: string | null,
    content?: string | null,
  ): Promise<string | null> {
    const prefix = await this.getOrderPrefix();
    const pattern = new RegExp(`${escapeRegex(prefix)}[A-Z0-9]{8}`, 'i');

    if (code) {
      const normalizedCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const directMatch = normalizedCode.match(pattern);
      if (directMatch) return directMatch[0].toUpperCase();
    }

    if (content) {
      // Xử lý cả trường hợp app ngân hàng chèn khoảng trắng / gạch ngang giữa prefix và mã
      const direct = content.match(pattern);
      if (direct) return direct[0].toUpperCase();

      const compact = content.toUpperCase().replace(/[\s\-_.]+/g, '');
      const compactMatch = compact.match(pattern);
      if (compactMatch) return compactMatch[0].toUpperCase();
    }

    return null;
  }
}
