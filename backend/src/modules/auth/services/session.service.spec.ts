import { UnauthorizedException } from '@nestjs/common';
import { SessionService } from './session.service';
import { AUTH_ERROR_CODES, REVOKED_SENTINEL } from '../auth.constants';
import { UserStatus } from '../../../common/enums/user.enums';

describe('SessionService (Single-Device Session)', () => {
  let service: SessionService;
  let dbUser: any;
  let userRepo: any;
  let redisStore: {
    getSid: jest.Mock;
    setSession: jest.Mock;
    setSidOnly: jest.Mock;
    markRevoked: jest.Mock;
  };
  let dataSource: { transaction: jest.Mock };
  let conditionalUpdateAffected: number;

  beforeEach(() => {
    dbUser = null;
    conditionalUpdateAffected = 1;

    userRepo = {
      update: jest.fn(async (_id: string, patch: any) => {
        if (dbUser) Object.assign(dbUser, patch);
        return { affected: 1 };
      }),
      createQueryBuilder: jest.fn((alias?: string) => {
        if (!alias) {
          // UpdateQueryBuilder for revokeSessionIfMatch
          return {
            update: jest.fn().mockReturnThis(),
            set: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            execute: jest.fn(async () => ({
              affected: conditionalUpdateAffected,
            })),
          };
        }
        return {
          setLock: jest.fn().mockReturnThis(),
          select: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          getOne: jest.fn(async () => dbUser),
        };
      }),
    };

    redisStore = {
      getSid: jest.fn().mockResolvedValue(null),
      setSession: jest.fn().mockResolvedValue(undefined),
      setSidOnly: jest.fn().mockResolvedValue(undefined),
      markRevoked: jest.fn().mockResolvedValue(undefined),
    };

    dataSource = {
      transaction: jest.fn(async (cb) =>
        cb({
          getRepository: () => userRepo,
        }),
      ),
    };

    service = new SessionService(
      dataSource as any,
      userRepo as any,
      redisStore as any,
    );
  });

  it('issueNewSession writes sid & jti to PostgreSQL and caches in Redis', async () => {
    dbUser = { id: 'u1' };
    const session = await service.issueNewSession('u1', 604800);

    expect(session.sid).toBeDefined();
    expect(session.jti).toBeDefined();
    expect(userRepo.update).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        activeSessionId: session.sid,
        activeRefreshJti: session.jti,
      }),
    );
    expect(redisStore.setSession).toHaveBeenCalledWith(
      'u1',
      session.sid,
      session.jti,
      604800,
    );
  });

  it('assertValidAccessSession passes immediately on matching Redis sid', async () => {
    redisStore.getSid.mockResolvedValueOnce('sid-device-b');
    await expect(
      service.assertValidAccessSession('u1', 'sid-device-b'),
    ).resolves.toBeUndefined();
    expect(userRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('assertValidAccessSession throws SESSION_REPLACED when Redis sid belongs to new device', async () => {
    redisStore.getSid.mockResolvedValueOnce('sid-device-b');

    try {
      await service.assertValidAccessSession('u1', 'sid-device-a');
      fail('Expected SESSION_REPLACED');
    } catch (err: any) {
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect(err.getResponse()).toMatchObject({
        code: AUTH_ERROR_CODES.SESSION_REPLACED,
      });
    }
  });

  it('assertValidAccessSession rejects REVOKED_SENTINEL in Redis without hitting DB', async () => {
    redisStore.getSid.mockResolvedValueOnce(REVOKED_SENTINEL);
    await expect(
      service.assertValidAccessSession('u1', 'any-sid'),
    ).rejects.toThrow(UnauthorizedException);
    expect(userRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('falls back to PostgreSQL and warms Redis when Redis is down or cache-misses', async () => {
    redisStore.getSid.mockResolvedValueOnce(null);
    dbUser = {
      id: 'u1',
      activeSessionId: 'sid-db-valid',
      sessionExpiresAt: new Date(Date.now() + 3600_000),
    };

    await expect(
      service.assertValidAccessSession('u1', 'sid-db-valid'),
    ).resolves.toBeUndefined();
    expect(redisStore.setSidOnly).toHaveBeenCalledWith(
      'u1',
      'sid-db-valid',
      expect.any(Number),
    );
  });

  it('rotateRefreshSession rotates jti when sid and jti match', async () => {
    dbUser = {
      id: 'u1',
      email: 'student@hanzi.dev',
      role: 'FREE',
      status: UserStatus.ACTIVE,
      activeSessionId: 'sid-1',
      activeRefreshJti: 'jti-1',
      sessionExpiresAt: new Date(Date.now() + 3600_000),
    };

    const rotated = await service.rotateRefreshSession('u1', 'sid-1', 'jti-1');
    expect(rotated.sid).toBe('sid-1');
    expect(rotated.jti).not.toBe('jti-1');
    expect(dbUser.activeRefreshJti).toBe(rotated.jti);
    expect(redisStore.setSession).toHaveBeenCalledWith(
      'u1',
      'sid-1',
      rotated.jti,
      expect.any(Number),
    );
  });

  it('rotateRefreshSession wipes DB session and throws TOKEN_REUSE_DETECTED when stale jti is replayed', async () => {
    dbUser = {
      id: 'u1',
      email: 'student@hanzi.dev',
      role: 'FREE',
      status: UserStatus.ACTIVE,
      activeSessionId: 'sid-1',
      activeRefreshJti: 'jti-current',
      sessionExpiresAt: new Date(Date.now() + 3600_000),
    };

    try {
      await service.rotateRefreshSession('u1', 'sid-1', 'jti-stolen-old');
      fail('Expected TOKEN_REUSE_DETECTED');
    } catch (err: any) {
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect(err.getResponse()).toMatchObject({
        code: AUTH_ERROR_CODES.TOKEN_REUSE_DETECTED,
      });
      // DB wipe committed!
      expect(dbUser.activeSessionId).toBeNull();
      expect(dbUser.activeRefreshJti).toBeNull();
      expect(redisStore.markRevoked).toHaveBeenCalledWith('u1');
    }
  });

  it('revokeSessionIfMatch does NOT wipe Redis if caller sid was already replaced by Device B', async () => {
    conditionalUpdateAffected = 0; // Device A's sid no longer matches active_session_id in DB
    await service.revokeSessionIfMatch('u1', 'stale-sid-device-a');
    expect(redisStore.markRevoked).not.toHaveBeenCalled();

    conditionalUpdateAffected = 1; // Device B logs out normally
    await service.revokeSessionIfMatch('u1', 'active-sid-device-b');
    expect(redisStore.markRevoked).toHaveBeenCalledWith('u1');
  });
});
