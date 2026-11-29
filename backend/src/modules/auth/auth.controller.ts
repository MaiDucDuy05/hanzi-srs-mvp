import {
  Controller,
  Post,
  Patch,
  Body,
  Get,
  HttpCode,
  HttpStatus,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { UserService } from './user.service';
import {
  RegisterDto,
  LoginDto,
  UpdateMeDto,
  ChangePasswordDto,
} from './dto/auth.dto';
import { Public } from './decorators/public.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import type { JwtPayload } from './strategies/jwt.strategy';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from './auth.constants';

export { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE };

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly userService: UserService,
    private readonly configService: ConfigService,
  ) {}

  @Public()
  @Post('register/request-otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  async requestRegisterOtp(@Body() dto: RegisterDto) {
    await this.authService.requestRegisterOtp(dto);
    return { data: null, message: 'OTP has been sent to your email' };
  }

  @Public()
  @Post('register/verify-otp')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  async verifyRegisterOtp(
    @Body('email') email: string,
    @Body('otp') otp: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, refreshToken, user, exp } =
      await this.authService.verifyRegisterOtp(email, otp);
    this.setAuthCookies(res, accessToken, refreshToken, user.role);
    return {
      data: { user: this.authService.sanitizeUser(user), exp },
      message: 'Registered successfully',
    };
  }

  @Public()
  @Post('forgot-password/request-otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  async requestForgotPasswordOtp(@Body('email') email: string) {
    await this.authService.requestForgotPasswordOtp(email);
    return { data: null, message: 'OTP has been sent to your email' };
  }

  @Public()
  @Post('forgot-password/verify-otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  async verifyForgotPasswordOtp(
    @Body('email') email: string,
    @Body('otp') otp: string,
  ) {
    await this.authService.verifyForgotPasswordOtp(email, otp);
    return { data: null, message: 'OTP is valid' };
  }

  @Public()
  @Post('forgot-password/reset')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 100, ttl: 60000 } })
  async resetPassword(
    @Body('email') email: string,
    @Body('otp') otp: string,
    @Body('newPassword') newPassword: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, refreshToken, user, exp } =
      await this.authService.resetPassword(email, otp, newPassword);
    this.setAuthCookies(res, accessToken, refreshToken, user.role);
    return {
      data: { user: this.authService.sanitizeUser(user), exp },
      message: 'Password reset successfully',
    };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 1000000, ttl: 60000 } })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, refreshToken, user, exp } =
      await this.authService.login(dto);
    this.setAuthCookies(res, accessToken, refreshToken, user.role);
    return {
      data: { user: this.authService.sanitizeUser(user), exp },
      message: 'Logged in successfully',
    };
  }

  /**
   * Xoay vòng Refresh Token (Rotation + Reuse Detection) cấp lại Access Token mới.
   * Nếu phiên bị thay thế (SESSION_REPLACED) hoặc reuse (TOKEN_REUSE_DETECTED),
   * tự động xóa sạch cookies để trình duyệt cũ không bị kẹt ở proxy redirect.
   */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const rawRefresh = req.cookies?.[REFRESH_TOKEN_COOKIE];
      const { accessToken, refreshToken, role, exp } =
        await this.authService.refreshTokens(rawRefresh);
      this.setAuthCookies(res, accessToken, refreshToken, role);
      return { data: { exp }, message: 'Token refreshed' };
    } catch (err) {
      this.clearAuthCookies(res);
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logoutSession(
      req.cookies?.[ACCESS_TOKEN_COOKIE],
      req.cookies?.[REFRESH_TOKEN_COOKIE],
    );
    this.clearAuthCookies(res);
    return { data: null, message: 'Logged out successfully' };
  }

  @Get('me')
  async me(@CurrentUser() current: JwtPayload) {
    const user = await this.userService.findById(current.sub);
    return {
      data: { user: this.authService.sanitizeUser(user), exp: current.exp },
      message: 'Profile retrieved successfully',
    };
  }

  @Patch('me')
  async updateMe(@CurrentUser() current: JwtPayload, @Body() dto: UpdateMeDto) {
    const user = await this.authService.updateMe(current.sub, dto);
    return {
      data: this.authService.sanitizeUser(user),
      message: 'Profile updated successfully',
    };
  }

  @Patch('change-password')
  async changePassword(
    @CurrentUser() current: JwtPayload,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, refreshToken, user } =
      await this.authService.changePassword(current.sub, dto);
    this.setAuthCookies(res, accessToken, refreshToken, user.role);
    return { data: null, message: 'Password changed successfully' };
  }

  private setAuthCookies(
    res: Response,
    accessToken: string,
    refreshToken: string | null,
    role: string,
  ) {
    res.cookie(ACCESS_TOKEN_COOKIE, accessToken, this.cookieOptions(role));
    if (refreshToken) {
      res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, this.cookieOptions(role));
    } else {
      res.clearCookie(REFRESH_TOKEN_COOKIE, this.baseCookieOptions());
    }
  }

  private clearAuthCookies(res: Response) {
    const base = this.baseCookieOptions();
    res.clearCookie(ACCESS_TOKEN_COOKIE, base);
    res.clearCookie(REFRESH_TOKEN_COOKIE, base);
  }

  private baseCookieOptions() {
    return {
      httpOnly: true,
      secure: this.configService.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax' as const,
      path: '/',
    };
  }

  private cookieOptions(role?: string) {
    const maxAge =
      role === 'ADMIN'
        ? 24 * 60 * 60 * 1000
        : 7 * 24 * 60 * 60 * 1000;
    return {
      ...this.baseCookieOptions(),
      maxAge,
    };
  }
}
