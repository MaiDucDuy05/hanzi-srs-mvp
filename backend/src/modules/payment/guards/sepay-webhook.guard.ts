import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request } from 'express';

const MAX_TIMESTAMP_DRIFT_SEC = 300; // 5 phút chống replay attack

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Xác thực callback từ SePay hỗ trợ cả 2 chuẩn:
 * 1. HMAC-SHA256 (Khuyến nghị): `X-SePay-Signature: sha256=<hex>` + `X-SePay-Timestamp` ký trên `${timestamp}.${rawBody}` bằng `SEPAY_WEBHOOK_SECRET`.
 * 2. API Key: `Authorization: Apikey <SEPAY_WEBHOOK_API_KEY>`.
 */
@Injectable()
export class SepayWebhookGuard implements CanActivate {
  private readonly logger = new Logger(SepayWebhookGuard.name);

  constructor(private readonly configService: ConfigService) {}

  private checkIpWhitelist(req: RawBodyRequest) {
    const allowedIpsRaw = this.configService
      .get<string>('SEPAY_ALLOWED_IPS', '')
      .trim();
    if (!allowedIpsRaw) return;

    const allowedIps = allowedIpsRaw
      .split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    const forwarded = req.headers['x-forwarded-for'];
    const clientIp = (
      typeof forwarded === 'string'
        ? forwarded.split(',')[0].trim()
        : req.ip || ''
    ).replace(/^::ffff:/, '');

    if (allowedIps.length > 0 && !allowedIps.includes(clientIp)) {
      this.logger.warn(`Từ chối SePay webhook từ IP lạ: ${clientIp}`);
      throw new UnauthorizedException('IP not allowed');
    }
  }

  private verifyHmac(req: RawBodyRequest, secret: string): boolean {
    const sigHeader = String(req.headers['x-sepay-signature'] || '').trim();
    const tsHeader = String(req.headers['x-sepay-timestamp'] || '').trim();

    if (!sigHeader || !tsHeader) {
      this.logger.warn(
        'SePay HMAC webhook thiếu X-SePay-Signature hoặc X-SePay-Timestamp',
      );
      throw new UnauthorizedException('Missing HMAC signature headers');
    }

    const timestampSec = Number(tsHeader);
    if (!Number.isFinite(timestampSec)) {
      throw new UnauthorizedException('Invalid X-SePay-Timestamp');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - timestampSec) > MAX_TIMESTAMP_DRIFT_SEC) {
      this.logger.warn(
        `SePay HMAC timestamp quá hạn (${tsHeader}, now=${nowSec})`,
      );
      throw new UnauthorizedException('Webhook timestamp expired');
    }

    const sigMatch = /^sha256=([a-f0-9]+)$/i.exec(sigHeader);
    if (!sigMatch) {
      throw new UnauthorizedException('Malformed X-SePay-Signature header');
    }

    const rawBody = req.rawBody
      ? req.rawBody.toString('utf8')
      : JSON.stringify(req.body ?? {});

    const expectedHex = createHmac('sha256', secret)
      .update(`${tsHeader}.${rawBody}`)
      .digest('hex');

    if (!safeEqualString(expectedHex, sigMatch[1].toLowerCase())) {
      this.logger.warn('SePay webhook sai chữ ký HMAC-SHA256');
      throw new UnauthorizedException('Invalid HMAC signature');
    }

    return true;
  }

  private verifyApiKey(req: RawBodyRequest, expectedKey: string): boolean {
    const authHeader = String(
      req.headers['authorization'] || req.headers['Authorization'] || '',
    ).trim();

    const match = /^Apikey\s+(.+)$/i.exec(authHeader);
    if (!match) {
      this.logger.warn('SePay webhook thiếu header Authorization: Apikey');
      throw new UnauthorizedException('Missing or malformed Apikey header');
    }

    if (!safeEqualString(expectedKey, match[1].trim())) {
      this.logger.warn('SePay webhook sai API key');
      throw new UnauthorizedException('Invalid webhook API key');
    }

    return true;
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RawBodyRequest>();
    const isProd = this.configService.get<string>('NODE_ENV') === 'production';

    const hmacSecret = this.configService
      .get<string>('SEPAY_WEBHOOK_SECRET', '')
      .trim();
    const apiKey = this.configService
      .get<string>('SEPAY_WEBHOOK_API_KEY', '')
      .trim();

    const validHmacSecret =
      hmacSecret &&
      !(isProd && hmacSecret === 'change_me_to_sepay_hmac_secret');
    const validApiKey =
      apiKey && !(isProd && apiKey === 'change_me_to_sepay_webhook_api_key');

    if (!validHmacSecret && !validApiKey) {
      this.logger.error(
        'Chưa cấu hình SEPAY_WEBHOOK_SECRET hoặc SEPAY_WEBHOOK_API_KEY hợp lệ.',
      );
      throw new UnauthorizedException('Webhook authentication is not configured');
    }

    this.checkIpWhitelist(req);

    const hasHmacHeader = Boolean(req.headers['x-sepay-signature']);

    // Ưu tiên HMAC-SHA256 nếu đã cấu hình SEPAY_WEBHOOK_SECRET
    if (validHmacSecret && (hasHmacHeader || !validApiKey)) {
      return this.verifyHmac(req, hmacSecret);
    }

    return this.verifyApiKey(req, apiKey);
  }
}
