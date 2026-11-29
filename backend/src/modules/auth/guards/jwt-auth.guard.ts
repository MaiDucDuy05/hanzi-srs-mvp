import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AUTH_ERROR_CODES } from '../auth.constants';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return super.canActivate(context);
  }

  handleRequest<TUser = any>(err: any, user: TUser, info: any): TUser {
    if (err) {
      throw err;
    }
    if (!user) {
      if (info?.name === 'TokenExpiredError') {
        throw new UnauthorizedException({
          code: AUTH_ERROR_CODES.TOKEN_EXPIRED,
          message: 'Phiên truy cập tạm thời đã hết hạn.',
        });
      }
      throw new UnauthorizedException('Chưa đăng nhập hoặc phiên không hợp lệ.');
    }
    return user;
  }
}
