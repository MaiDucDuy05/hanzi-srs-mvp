import {
  Injectable,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { UserService } from '../user.service';
import { SessionService } from '../services/session.service';
import { Role } from '../../../common/enums/user.enums';
import { ACCESS_TOKEN_COOKIE, AUTH_ERROR_CODES } from '../auth.constants';

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  sid?: string;
  type?: 'access' | 'refresh';
  exp?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private userService: UserService,
    private sessionService: SessionService,
  ) {
    const secret = configService.get<string>('JWT_SECRET');
    const nodeEnv = configService.get<string>('NODE_ENV');

    if (!secret) {
      if (nodeEnv === 'production') {
        throw new InternalServerErrorException(
          'JWT_SECRET is required in production',
        );
      }
      throw new InternalServerErrorException('JWT_SECRET must be set');
    }

    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: Request) => req?.cookies?.[ACCESS_TOKEN_COOKIE] ?? null,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: JwtPayload): Promise<JwtPayload> {
    if (payload.type && payload.type !== 'access') {
      throw new UnauthorizedException('Loại token không hợp lệ.');
    }

    let user;
    try {
      user = await this.userService.findById(payload.sub);
    } catch {
      throw new UnauthorizedException(
        'Token không hợp lệ hoặc người dùng không tồn tại',
      );
    }

    if (user.status === 'BANNED') {
      throw new UnauthorizedException({
        code: AUTH_ERROR_CODES.ACCOUNT_BANNED,
        message: `Tài khoản đã bị khóa. Lý do: ${user.banReason || 'Không xác định'}. Liên hệ admin.`,
      });
    }

    // Kiểm tra 1 tài khoản - 1 thiết bị cho Học viên & Giáo viên (miễn trừ ADMIN)
    if (payload.role !== Role.ADMIN) {
      await this.sessionService.assertValidAccessSession(
        payload.sub,
        payload.sid,
      );
    }

    return {
      sub: payload.sub,
      email: payload.email,
      role: payload.role,
      sid: payload.sid,
      exp: payload.exp,
    };
  }
}
