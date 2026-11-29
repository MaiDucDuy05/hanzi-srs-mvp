import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../auth/decorators/public.decorator';
import { SepayWebhookGuard } from '../guards/sepay-webhook.guard';
import { SepayWebhookService } from '../services/sepay-webhook.service';
import { SepayWebhookPayloadDto } from '../dto/payment.dto';

/**
 * Endpoint nhận Webhook tự động từ SePay (`POST /api/v1/payments/sepay/webhook`).
 * Phải trả HTTP 200 kèm `{ success: true }` trong vòng < 30 giây theo chuẩn SePay.
 */
@Controller('payments/sepay')
@SkipThrottle()
export class SepayWebhookController {
  constructor(private readonly webhookService: SepayWebhookService) {}

  @Public()
  @UseGuards(SepayWebhookGuard)
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async handleWebhook(@Body() payload: SepayWebhookPayloadDto) {
    return this.webhookService.processWebhook(payload);
  }
}
