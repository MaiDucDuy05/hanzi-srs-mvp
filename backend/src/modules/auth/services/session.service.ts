import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { User } from '../entities/user.entity';
import { UserStatus } from '../../../common/enums/user.enums';
import {
  AUTH_ERROR_CODES,
  DEFAULT_REFRESH_TTL_SEC,
  REVOKED_SENTINEL,
} from '../auth.constants';
import { RedisSessionStore } from './redis-session.store';

@Injectable()
export class SessionService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly redisStore: RedisSessionStore,
  ) {}

  private throwSessionReplaced(): never {
    throw new UnauthorizedException({
      code: AUTH_ERROR_CODES.SESSION_REPLACED,
      message: 'Tài khoản đã đăng nhập ở thiết bị khác.',
    });
  }

  /**
   * Khởi tạo phiên mới khi Login / Register / Reset Password / Change Password.
   * Ghi đè sid & jti cũ -> tự động đá thiết bị cũ ngay ở request kế tiếp.
   */
  async issueNewSession(
    userId: string,
    ttlSeconds = DEFAULT_REFRESH_TTL_SEC,
  ): Promise<{ sid: string; jti: string; sessionExpiresAt: Date }> {
    const sid = randomUUID();
    const jti = randomUUID();
    const sessionExpiresAt = new Date(Date.now() + ttlSeconds * 1000);

    await this.userRepo.update(userId, {
      activeSessionId: sid,
      activeRefreshJti: jti,
      sessionExpiresAt,
    });

    await this.redisStore.setSession(userId, sid, jti, ttlSeconds);

    return { sid, jti, sessionExpiresAt };
  }

  /**
   * Kiểm tra `sid` của Access Token ở mọi request API (O(1) qua Redis, fallback PostgreSQL).
   */
  async assertValidAccessSession(
    userId: string,
    tokenSid?: string,
  ): Promise<void> {
    if (!tokenSid) {
      this.throwSessionReplaced();
    }

    // 1. Tra nhanh trên Redis
    const cachedSid = await this.redisStore.getSid(userId);
    if (cachedSid !== null) {
      if (cachedSid === REVOKED_SENTINEL || cachedSid !== tokenSid) {
        this.throwSessionReplaced();
      }
      return;
    }

    // 2. Fallback PostgreSQL nếu Redis miss hoặc mất kết nối
    const user = await this.userRepo
      .createQueryBuilder('u')
      .select(['u.id', 'u.activeSessionId', 'u.sessionExpiresAt'])
      .where('u.id = :userId', { userId })
      .getOne();

    const now = Date.now();
    const expired =
      user?.sessionExpiresAt &&
      new Date(user.sessionExpiresAt).getTime() <= now;

    if (!user || !user.activeSessionId || expired) {
      this.throwSessionReplaced();
    }

    // Warm lại cache cho phiên hợp lệ hiện hành
    const remainingSec = user.sessionExpiresAt
      ? Math.max(
          1,
          Math.floor((new Date(user.sessionExpiresAt).getTime() - now) / 1000),
        )
      : DEFAULT_REFRESH_TTL_SEC;
    void this.redisStore.setSidOnly(userId, user.activeSessionId, remainingSec);

    if (user.activeSessionId !== tokenSid) {
      this.throwSessionReplaced();
    }
  }

  /**
   * Xoay vòng Refresh Token (Rotation + Reuse Detection) trong transaction có row-lock:
   * - Không khớp sid -> 401 SESSION_REPLACED
   * - Không khớp jti -> xóa trắng phiên (commit DB trước khi throw) -> 401 TOKEN_REUSE_DETECTED
   * - Khớp cả hai -> sinh jti mới, gia hạn sliding session
   */
  async rotateRefreshSession(
    userId: string,
    tokenSid: string,
    presentedJti: string,
    ttlSeconds = DEFAULT_REFRESH_TTL_SEC,
  ): Promise<{ sid: string; jti: string; user: User }> {
    const txOutcome = await this.dataSource.transaction(async (em) => {
      const repo = em.getRepository(User);
      const user = await repo
        .createQueryBuilder('u')
        .setLock('pessimistic_write')
        .select([
          'u.id',
          'u.email',
          'u.fullName',
          'u.role',
          'u.status',
          'u.banReason',
          'u.activeSessionId',
          'u.activeRefreshJti',
          'u.sessionExpiresAt',
        ])
        .where('u.id = :userId', { userId })
        .getOne();

      if (!user) {
        return { kind: 'NOT_FOUND' as const };
      }

      if (user.status === UserStatus.BANNED) {
        await repo.update(userId, {
          activeSessionId: null,
          activeRefreshJti: null,
          sessionExpiresAt: null,
        });
        return { kind: 'BANNED' as const, banReason: user.banReason };
      }

      const expired =
        user.sessionExpiresAt &&
        new Date(user.sessionExpiresAt).getTime() <= Date.now();

      if (!user.activeSessionId || expired || user.activeSessionId !== tokenSid) {
        return { kind: 'SESSION_REPLACED' as const };
      }

      if (!user.activeRefreshJti || user.activeRefreshJti !== presentedJti) {
        // Phát hiện reuse refresh token cũ -> hủy toàn bộ phiên ngay lập tức
        await repo.update(userId, {
          activeSessionId: null,
          activeRefreshJti: null,
          sessionExpiresAt: null,
        });
        return { kind: 'REUSE_DETECTED' as const };
      }

      const newJti = randomUUID();
      const newExpiresAt = new Date(Date.now() + ttlSeconds * 1000);
      await repo.update(userId, {
        activeRefreshJti: newJti,
        sessionExpiresAt: newExpiresAt,
      });

      return {
        kind: 'ROTATED' as const,
        sid: tokenSid,
        jti: newJti,
        user,
      };
    });

    if (txOutcome.kind === 'NOT_FOUND') {
      throw new UnauthorizedException('Người dùng không tồn tại.');
    }

    if (txOutcome.kind === 'BANNED') {
      await this.redisStore.markRevoked(userId);
      throw new UnauthorizedException({
        code: AUTH_ERROR_CODES.ACCOUNT_BANNED,
        message: `Tài khoản đã bị khóa. Lý do: ${txOutcome.banReason || 'Không xác định'}. Liên hệ admin.`,
      });
    }

    if (txOutcome.kind === 'SESSION_REPLACED') {
      this.throwSessionReplaced();
    }

    if (txOutcome.kind === 'REUSE_DETECTED') {
      await this.redisStore.markRevoked(userId);
      throw new UnauthorizedException({
        code: AUTH_ERROR_CODES.TOKEN_REUSE_DETECTED,
        message:
          'Phát hiện phiên đăng nhập bất thường ở nhiều thiết bị. Vui lòng đăng nhập lại.',
      });
    }

    await this.redisStore.setSession(
      userId,
      txOutcome.sid,
      txOutcome.jti,
      ttlSeconds,
    );

    return {
      sid: txOutcome.sid,
      jti: txOutcome.jti,
      user: txOutcome.user,
    };
  }

  /**
   * Thu hồi phiên khi Logout: CHỈ xóa nếu `callerSid` khớp với phiên đang active,
   * tránh việc Thiết bị A (đã bị đá) gọi /auth/logout làm mất phiên mới của Thiết bị B.
   */
  async revokeSessionIfMatch(userId: string, callerSid?: string): Promise<void> {
    if (!callerSid) return;

    const res = await this.userRepo
      .createQueryBuilder()
      .update(User)
      .set({
        activeSessionId: null,
        activeRefreshJti: null,
        sessionExpiresAt: null,
      })
      .where('id = :userId AND active_session_id = :callerSid', {
        userId,
        callerSid,
      })
      .execute();

    if (res.affected && res.affected > 0) {
      await this.redisStore.markRevoked(userId);
    }
  }

  async revokeAllUserSessions(userId: string): Promise<void> {
    await this.userRepo.update(userId, {
      activeSessionId: null,
      activeRefreshJti: null,
      sessionExpiresAt: null,
    });
    await this.redisStore.markRevoked(userId);
  }
}
