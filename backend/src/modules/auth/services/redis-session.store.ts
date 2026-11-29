import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { REVOKED_SENTINEL } from '../auth.constants';

/**
 * Tầng cache Redis cho trạng thái phiên đăng nhập đơn thiết bị:
 *   user:{id}:sid          -> session_id hiện hành (hoặc __REVOKED__)
 *   user:{id}:refresh_jti  -> jti của refresh token hợp lệ
 *
 * Thiết kế fail-open về tầng cache (fail-safe về PostgreSQL):
 * Nếu Redis chưa bật ở dev hoặc mất kết nối tạm thời, trả `null` ngay lập tức
 * để `SessionService` tự động fallback đọc/ghi từ bảng `users` trong PostgreSQL.
 */
@Injectable()
export class RedisSessionStore implements OnModuleDestroy {
  private readonly logger = new Logger(RedisSessionStore.name);
  private readonly client: Redis | null = null;
  private isReady = false;

  constructor(private readonly configService: ConfigService) {
    const redisUrl = this.configService.get<string>('REDIS_URL', '').trim();
    const isTest = this.configService.get<string>('NODE_ENV') === 'test';

    if (!redisUrl || isTest) {
      return;
    }

    try {
      const redis = new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 1500,
        commandTimeout: 1000,
        enableOfflineQueue: false,
        retryStrategy: (times) => Math.min(times * 2000, 15000),
      });

      redis.on('ready', () => {
        this.isReady = true;
        this.logger.log('Đã kết nối Redis cho Single-Device Session Cache.');
      });

      redis.on('end', () => {
        this.isReady = false;
      });

      redis.on('error', (err) => {
        if (this.isReady) {
          this.logger.warn(
            `Redis session cache gián đoạn, chuyển sang PostgreSQL fallback: ${err.message}`,
          );
        }
        this.isReady = false;
      });

      this.client = redis;
      void redis.connect().catch(() => {
        this.isReady = false;
      });
    } catch (err: any) {
      this.logger.warn(`Không khởi tạo được Redis client: ${err?.message}`);
    }
  }

  private sidKey(userId: string): string {
    return `user:${userId}:sid`;
  }

  private refreshJtiKey(userId: string): string {
    return `user:${userId}:refresh_jti`;
  }

  async getSid(userId: string): Promise<string | null> {
    if (!this.client || !this.isReady) return null;
    try {
      return await this.client.get(this.sidKey(userId));
    } catch {
      return null;
    }
  }

  async setSession(
    userId: string,
    sid: string,
    jti: string,
    ttlSeconds: number,
  ): Promise<void> {
    if (!this.client || !this.isReady) return;
    try {
      const ttl = Math.max(1, Math.floor(ttlSeconds));
      await this.client
        .pipeline()
        .set(this.sidKey(userId), sid, 'EX', ttl)
        .set(this.refreshJtiKey(userId), jti, 'EX', ttl)
        .exec();
    } catch {
      // Fallback an toàn về PostgreSQL
    }
  }

  async setSidOnly(
    userId: string,
    sid: string,
    ttlSeconds: number,
  ): Promise<void> {
    if (!this.client || !this.isReady) return;
    try {
      const ttl = Math.max(1, Math.floor(ttlSeconds));
      await this.client.set(this.sidKey(userId), sid, 'EX', ttl);
    } catch {
      // Ignore cache warm error
    }
  }

  async markRevoked(userId: string, sentinelTtlSec = 3600): Promise<void> {
    if (!this.client || !this.isReady) return;
    try {
      await this.client
        .pipeline()
        .set(this.sidKey(userId), REVOKED_SENTINEL, 'EX', sentinelTtlSec)
        .del(this.refreshJtiKey(userId))
        .exec();
    } catch {
      // Ignore Redis error; PostgreSQL source-of-truth is already updated
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      try {
        await this.client.quit();
      } catch {
        this.client.disconnect();
      }
    }
  }
}
