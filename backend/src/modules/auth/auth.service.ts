import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  NotFoundException,
  Inject,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHmac } from 'crypto';
import * as bcrypt from 'bcrypt';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { User } from './entities/user.entity';
import {
  RegisterDto,
  LoginDto,
  UpdateMeDto,
  ChangePasswordDto,
} from './dto/auth.dto';
import { Role, UserStatus } from '../../common/enums/user.enums';
import { Subscription } from '../subscription/entities/subscription.entity';
import {
  SubscriptionPlan,
  SubscriptionStatus,
} from '../../common/enums/subscription.enums';
import { MailService } from '../mail/mail.service';
import { SessionService } from './services/session.service';
import {
  AUTH_ERROR_CODES,
  DEFAULT_REFRESH_TTL_SEC,
} from './auth.constants';

export interface IssuedAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  user: User;
  exp: number;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private userRepo: Repository<User>,
    private jwtService: JwtService,
    @InjectRepository(Subscription)
    private subRepo: Repository<Subscription>,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private mailService: MailService,
    @Optional() private sessionService?: SessionService,
    @Optional() private configService?: ConfigService,
  ) {}

  private getRefreshSecret(): string {
    const explicit = this.configService
      ?.get<string>('JWT_REFRESH_SECRET', '')
      .trim();
    if (explicit) return explicit;
    const base =
      this.configService?.get<string>('JWT_SECRET', 'dev-fallback') ||
      'dev-fallback';
    return createHmac('sha256', base)
      .update('hanzi-single-device-refresh-secret')
      .digest('hex');
  }

  private getAccessExpiresIn(role: string): string {
    if (role === Role.ADMIN) return '1d';
    return this.configService?.get<string>('JWT_ACCESS_TTL', '10m') || '10m';
  }

  private getRefreshExpiresIn(): string {
    return this.configService?.get<string>('JWT_REFRESH_TTL', '7d') || '7d';
  }

  private async issueSessionTokens(user: User): Promise<IssuedAuthTokens> {
    if (user.role === Role.ADMIN || !this.sessionService) {
      const accessToken = this.jwtService.sign(
        { sub: user.id, email: user.email, role: user.role, type: 'access' },
        { expiresIn: this.getAccessExpiresIn(user.role) as any },
      );
      const decoded = this.jwtService.decode(accessToken) as any;
      return { accessToken, refreshToken: null, user, exp: decoded?.exp ?? 0 };
    }

    const { sid, jti } = await this.sessionService.issueNewSession(
      user.id,
      DEFAULT_REFRESH_TTL_SEC,
    );

    const accessToken = this.jwtService.sign(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        sid,
        type: 'access',
      },
      { expiresIn: this.getAccessExpiresIn(user.role) as any },
    );

    const refreshToken = this.jwtService.sign(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        sid,
        jti,
        type: 'refresh',
      },
      {
        secret: this.getRefreshSecret(),
        expiresIn: this.getRefreshExpiresIn() as any,
      },
    );

    const decoded = this.jwtService.decode(accessToken) as any;
    return { accessToken, refreshToken, user, exp: decoded?.exp ?? 0 };
  }

  async requestRegisterOtp(dto: RegisterDto): Promise<void> {
    const existing = await this.userRepo.findOne({
      where: { email: dto.email },
    });
    if (existing) throw new ConflictException('Email already exists');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    await this.cacheManager.set(
      `register_otp:${dto.email}`,
      { ...dto, passwordHash, otp },
      300000,
    );
    await this.mailService.sendRegistrationOtp(dto.email, otp);
  }

  async verifyRegisterOtp(
    email: string,
    otp: string,
  ): Promise<IssuedAuthTokens> {
    const cachedData = await this.cacheManager.get<any>(`register_otp:${email}`);
    if (!cachedData || cachedData.otp !== otp) {
      throw new BadRequestException(
        'Mã xác thực không hợp lệ hoặc đã hết hạn.',
      );
    }

    const existing = await this.userRepo.findOne({ where: { email } });
    if (existing) {
      await this.cacheManager.del(`register_otp:${email}`);
      throw new ConflictException('Email already exists');
    }

    const user = this.userRepo.create({
      email: cachedData.email,
      fullName: cachedData.fullName,
      passwordHash: cachedData.passwordHash,
      role: Role.FREE,
    });
    const saved = await this.userRepo.save(user);
    await this.cacheManager.del(`register_otp:${email}`);

    return this.issueSessionTokens(saved);
  }

  async requestForgotPasswordOtp(email: string): Promise<void> {
    const user = await this.userRepo.findOne({ where: { email } });
    if (!user)
      throw new NotFoundException('Không tìm thấy tài khoản với email này.');

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    await this.cacheManager.set(`forgot_pwd_otp:${email}`, { otp }, 300000);
    await this.mailService.sendForgotPasswordOtp(email, otp);
  }

  async verifyForgotPasswordOtp(email: string, otp: string): Promise<void> {
    const cachedData = await this.cacheManager.get<any>(
      `forgot_pwd_otp:${email}`,
    );
    if (!cachedData || cachedData.otp !== otp) {
      throw new BadRequestException(
        'Mã xác thực không hợp lệ hoặc đã hết hạn.',
      );
    }
  }

  async resetPassword(
    email: string,
    otp: string,
    newPassword: string,
  ): Promise<IssuedAuthTokens> {
    const cachedData = await this.cacheManager.get<any>(
      `forgot_pwd_otp:${email}`,
    );
    if (!cachedData || cachedData.otp !== otp) {
      throw new BadRequestException(
        'Mã xác thực không hợp lệ hoặc đã hết hạn.',
      );
    }

    const user = await this.userRepo.findOne({ where: { email } });
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản.');

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    await this.userRepo.save(user);
    await this.cacheManager.del(`forgot_pwd_otp:${email}`);

    return this.issueSessionTokens(user);
  }

  async login(dto: LoginDto): Promise<IssuedAuthTokens> {
    const user = await this.userRepo
      .createQueryBuilder('user')
      .where('user.email = :email', { email: dto.email })
      .addSelect('user.passwordHash')
      .getOne();
    if (!user) throw new UnauthorizedException('Invalid email or password');

    if (user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException({
        code: AUTH_ERROR_CODES.ACCOUNT_BANNED,
        message: 'Account has been suspended',
      });
    }

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) throw new UnauthorizedException('Invalid email or password');

    const sub = await this.subRepo.findOne({
      where: {
        userId: user.id,
        status: SubscriptionStatus.ACTIVE,
        plan: SubscriptionPlan.VIP,
      },
      order: { expiresAt: 'DESC' },
    });
    Object.assign(user, { vipValidUntil: sub?.expiresAt || null });

    return this.issueSessionTokens(user);
  }

  async refreshTokens(rawRefreshToken?: string) {
    if (!rawRefreshToken || !this.sessionService) {
      throw new UnauthorizedException({
        code: AUTH_ERROR_CODES.TOKEN_EXPIRED,
        message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
      });
    }

    let decoded: any;
    try {
      decoded = this.jwtService.verify(rawRefreshToken, {
        secret: this.getRefreshSecret(),
      });
    } catch {
      throw new UnauthorizedException({
        code: AUTH_ERROR_CODES.TOKEN_EXPIRED,
        message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
      });
    }

    if (
      decoded?.type !== 'refresh' ||
      !decoded.sub ||
      !decoded.sid ||
      !decoded.jti
    ) {
      throw new UnauthorizedException('Refresh token không hợp lệ.');
    }

    const rotated = await this.sessionService.rotateRefreshSession(
      decoded.sub,
      decoded.sid,
      decoded.jti,
      DEFAULT_REFRESH_TTL_SEC,
    );

    const accessToken = this.jwtService.sign(
      {
        sub: rotated.user.id,
        email: rotated.user.email,
        role: rotated.user.role,
        sid: rotated.sid,
        type: 'access',
      },
      { expiresIn: this.getAccessExpiresIn(rotated.user.role) as any },
    );

    const nextRefreshToken = this.jwtService.sign(
      {
        sub: rotated.user.id,
        email: rotated.user.email,
        role: rotated.user.role,
        sid: rotated.sid,
        jti: rotated.jti,
        type: 'refresh',
      },
      {
        secret: this.getRefreshSecret(),
        expiresIn: this.getRefreshExpiresIn() as any,
      },
    );

    const accessDecoded = this.jwtService.decode(accessToken) as any;
    return {
      accessToken,
      refreshToken: nextRefreshToken,
      role: rotated.user.role,
      exp: accessDecoded?.exp ?? 0,
    };
  }

  async logoutSession(accessToken?: string, refreshToken?: string) {
    if (!this.sessionService) return;
    const token = refreshToken || accessToken;
    if (!token) return;
    const decoded = this.jwtService.decode(token) as any;
    if (decoded?.sub && decoded?.sid) {
      await this.sessionService.revokeSessionIfMatch(decoded.sub, decoded.sid);
    }
  }

  sanitizeUser(user: User): Omit<User, 'passwordHash'> {
    const { passwordHash: _, ...safeUser } = user;
    return safeUser;
  }

  async validateUser(id: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { id } });
  }

  async updateMe(userId: string, dto: UpdateMeDto): Promise<User> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (dto.fullName !== undefined) user.fullName = dto.fullName;
    if (dto.dailyGoal !== undefined) user.dailyGoal = dto.dailyGoal;
    return this.userRepo.save(user);
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
  ): Promise<IssuedAuthTokens> {
    const user = await this.userRepo
      .createQueryBuilder('user')
      .where('user.id = :userId', { userId })
      .addSelect('user.passwordHash')
      .getOne();

    if (!user) throw new NotFoundException('User not found');

    const valid = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!valid) {
      throw new BadRequestException('Mật khẩu hiện tại không đúng');
    }

    user.passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.userRepo.save(user);

    return this.issueSessionTokens(user);
  }
}
