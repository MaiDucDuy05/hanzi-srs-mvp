import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';
import { Role } from '../../../common/enums/user.enums';
import { AUTH_ERROR_CODES } from '../auth.constants';

describe('JwtStrategy (Single-Device & Role Exemption)', () => {
  let strategy: JwtStrategy;
  let userService: { findById: jest.Mock };
  let sessionService: { assertValidAccessSession: jest.Mock };

  beforeEach(() => {
    const configService = {
      get: jest.fn((key: string) =>
        key === 'JWT_SECRET' ? 'unit_test_jwt_secret' : 'test',
      ),
    } as unknown as ConfigService;

    userService = {
      findById: jest.fn().mockResolvedValue({
        id: 'u1',
        email: 'a@b.c',
        status: 'ACTIVE',
      }),
    };

    sessionService = {
      assertValidAccessSession: jest.fn().mockResolvedValue(undefined),
    };

    strategy = new JwtStrategy(
      configService,
      userService as any,
      sessionService as any,
    );
  });

  it('checks single-device session for FREE student and TEACHER', async () => {
    await strategy.validate({
      sub: 'u1',
      email: 'student@hanzi.dev',
      role: Role.FREE,
      sid: 'sid-123',
      type: 'access',
    });
    expect(sessionService.assertValidAccessSession).toHaveBeenCalledWith(
      'u1',
      'sid-123',
    );

    await strategy.validate({
      sub: 't1',
      email: 'teacher@hanzi.dev',
      role: Role.TEACHER,
      sid: 'sid-456',
      type: 'access',
    });
    expect(sessionService.assertValidAccessSession).toHaveBeenCalledWith(
      't1',
      'sid-456',
    );
  });

  it('exempts ADMIN from single-device session check', async () => {
    await strategy.validate({
      sub: 'admin-1',
      email: 'admin@hanzi.dev',
      role: Role.ADMIN,
      type: 'access',
    });
    expect(sessionService.assertValidAccessSession).not.toHaveBeenCalled();
  });

  it('rejects refresh token presented as access token', async () => {
    await expect(
      strategy.validate({
        sub: 'u1',
        email: 'student@hanzi.dev',
        role: Role.FREE,
        sid: 'sid-1',
        type: 'refresh',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('throws ACCOUNT_BANNED when user is banned', async () => {
    userService.findById.mockResolvedValueOnce({
      id: 'u1',
      status: 'BANNED',
      banReason: 'Spam',
    });

    try {
      await strategy.validate({
        sub: 'u1',
        email: 'a@b.c',
        role: Role.FREE,
        sid: 'sid-1',
        type: 'access',
      });
      fail('Expected ACCOUNT_BANNED');
    } catch (err: any) {
      expect(err.getResponse()).toMatchObject({
        code: AUTH_ERROR_CODES.ACCOUNT_BANNED,
      });
    }
  });
});
