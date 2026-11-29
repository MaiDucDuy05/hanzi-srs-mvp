import { Module, InternalServerErrorException } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { User } from './entities/user.entity';
import { Subscription } from '../subscription/entities/subscription.entity';
import { TestAttempt } from '../test/entities/test-attempt.entity';
import { UserVocabularyProgress } from '../srs/entities/user-vocabulary-progress.entity';
import { UserActivity } from '../achievements/entities/user-activity.entity';
import { UserLessonProgress } from '../student/entities/user-lesson-progress.entity';
import { Lesson } from '../curriculum/entities/lesson.entity';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { UserService } from './user.service';
import { UserController } from './user.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { RedisSessionStore } from './services/redis-session.store';
import { SessionService } from './services/session.service';

import { MailModule } from '../mail/mail.module';
import { CacheModule } from '@nestjs/cache-manager';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Subscription, TestAttempt, UserVocabularyProgress, UserActivity, UserLessonProgress, Lesson]),
    CacheModule.register(),
    MailModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const secret = configService.get<string>('JWT_SECRET');
        const nodeEnv = configService.get<string>('NODE_ENV');

        if (!secret) {
          if (nodeEnv === 'production') {
            throw new InternalServerErrorException('JWT_SECRET is required in production');
          }
          throw new InternalServerErrorException('JWT_SECRET must be set');
        }

        return {
          secret,
          signOptions: { expiresIn: '7d' },
        };
      },
    }),
  ],
  controllers: [AuthController, UserController],
  providers: [
    AuthService,
    UserService,
    RedisSessionStore,
    SessionService,
    JwtStrategy,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [
    JwtAuthGuard,
    RolesGuard,
    AuthService,
    UserService,
    SessionService,
    TypeOrmModule,
  ],
})
export class AuthModule { }
