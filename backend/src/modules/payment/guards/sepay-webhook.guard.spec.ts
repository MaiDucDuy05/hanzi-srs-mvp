import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { SepayWebhookGuard } from './sepay-webhook.guard';

function mockContext(
  headers: Record<string, string>,
  ip = '103.255.238.10',
  rawBody?: string,
): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers,
        ip,
        rawBody: rawBody !== undefined ? Buffer.from(rawBody, 'utf8') : undefined,
        body: rawBody ? JSON.parse(rawBody) : {},
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('SepayWebhookGuard', () => {
  let configValues: Record<string, string>;
  let guard: SepayWebhookGuard;

  beforeEach(() => {
    configValues = {
      SEPAY_WEBHOOK_SECRET: '',
      SEPAY_WEBHOOK_API_KEY: 'super_secret_sepay_key_123456',
      NODE_ENV: 'production',
      SEPAY_ALLOWED_IPS: '',
    };
    const configService = {
      get: jest.fn((key: string, def = '') => configValues[key] ?? def),
    } as unknown as ConfigService;

    guard = new SepayWebhookGuard(configService);
  });

  it('allows valid Authorization: Apikey header', () => {
    const ctx = mockContext({
      authorization: 'Apikey super_secret_sepay_key_123456',
    });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('rejects missing Authorization header', () => {
    const ctx = mockContext({});
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('rejects Bearer scheme instead of Apikey', () => {
    const ctx = mockContext({
      authorization: 'Bearer super_secret_sepay_key_123456',
    });
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('rejects wrong API key of same or different length', () => {
    expect(() =>
      guard.canActivate(
        mockContext({ authorization: 'Apikey wrong_secret_sepay_key_123456' }),
      ),
    ).toThrow(UnauthorizedException);

    expect(() =>
      guard.canActivate(mockContext({ authorization: 'Apikey short' })),
    ).toThrow(UnauthorizedException);
  });

  it('enforces IP whitelist when SEPAY_ALLOWED_IPS is configured', () => {
    configValues.SEPAY_ALLOWED_IPS = '103.255.238.10, 103.255.238.11';

    expect(
      guard.canActivate(
        mockContext(
          { authorization: 'Apikey super_secret_sepay_key_123456' },
          '103.255.238.11',
        ),
      ),
    ).toBe(true);

    expect(() =>
      guard.canActivate(
        mockContext(
          { authorization: 'Apikey super_secret_sepay_key_123456' },
          '1.2.3.4',
        ),
      ),
    ).toThrow(UnauthorizedException);
  });

  it('rejects default placeholder key in production', () => {
    configValues.SEPAY_WEBHOOK_API_KEY = 'change_me_to_sepay_webhook_api_key';
    const ctx = mockContext({
      authorization: 'Apikey change_me_to_sepay_webhook_api_key',
    });
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  describe('HMAC-SHA256 verification', () => {
    const secret = 'sepay_hmac_secret_987654321';
    const rawBody = JSON.stringify({
      id: 92704,
      transferType: 'in',
      transferAmount: 99000,
      content: 'MTVIP8K3N9P2Q',
    });

    beforeEach(() => {
      configValues.SEPAY_WEBHOOK_SECRET = secret;
      configValues.SEPAY_WEBHOOK_API_KEY = '';
    });

    it('allows valid X-SePay-Signature and X-SePay-Timestamp', () => {
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = createHmac('sha256', secret)
        .update(`${ts}.${rawBody}`)
        .digest('hex');

      const ctx = mockContext(
        {
          'x-sepay-signature': `sha256=${sig}`,
          'x-sepay-timestamp': ts,
        },
        '103.255.238.10',
        rawBody,
      );

      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('rejects tampered rawBody', () => {
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = createHmac('sha256', secret)
        .update(`${ts}.${rawBody}`)
        .digest('hex');

      const tampered = rawBody.replace('99000', '990000');
      const ctx = mockContext(
        {
          'x-sepay-signature': `sha256=${sig}`,
          'x-sepay-timestamp': ts,
        },
        '103.255.238.10',
        tampered,
      );

      expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
    });

    it('rejects expired timestamp (> 5 minutes drift)', () => {
      const oldTs = String(Math.floor(Date.now() / 1000) - 600);
      const sig = createHmac('sha256', secret)
        .update(`${oldTs}.${rawBody}`)
        .digest('hex');

      const ctx = mockContext(
        {
          'x-sepay-signature': `sha256=${sig}`,
          'x-sepay-timestamp': oldTs,
        },
        '103.255.238.10',
        rawBody,
      );

      expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
    });

    it('rejects missing HMAC headers', () => {
      const ctx = mockContext({}, '103.255.238.10', rawBody);
      expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
    });
  });
});
