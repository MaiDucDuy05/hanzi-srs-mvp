import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Public } from '../../auth/decorators/public.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { PaymentPlanService } from '../services/payment-plan.service';
import { PaymentOrderService } from '../services/payment-order.service';
import {
  CreatePaymentOrderDto,
  MyPaymentOrdersQueryDto,
} from '../dto/payment.dto';

function ok(data: any, message: string) {
  return data?.meta ? { ...data, message } : { data, message };
}

@Controller('payments')
export class PaymentController {
  constructor(
    private readonly planService: PaymentPlanService,
    private readonly orderService: PaymentOrderService,
  ) {}

  @Public()
  @Get('plans')
  async getPlans() {
    return ok(
      await this.planService.getPlansOverview(),
      'Danh sách gói VIP được tải thành công',
    );
  }

  @Post('orders')
  @HttpCode(HttpStatus.CREATED)
  async createOrder(
    @CurrentUser('sub') userId: string,
    @Body() dto: CreatePaymentOrderDto,
  ) {
    return ok(
      await this.orderService.createOrReuseOrder(userId, dto),
      'Khởi tạo đơn thanh toán thành công',
    );
  }

  @Get('orders/my')
  async getMyOrders(
    @CurrentUser('sub') userId: string,
    @Query() q: MyPaymentOrdersQueryDto,
  ) {
    return ok(
      await this.orderService.getMyOrders(userId, q),
      'Lịch sử đơn hàng của bạn',
    );
  }

  @Get('orders/:orderCode/status')
  async getOrderStatus(
    @Param('orderCode') orderCode: string,
    @CurrentUser('sub') userId: string,
  ) {
    return ok(
      await this.orderService.getOrderStatusForUser(orderCode, userId),
      'Trạng thái đơn hàng',
    );
  }

  @Post('orders/:orderCode/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelOrder(
    @Param('orderCode') orderCode: string,
    @CurrentUser('sub') userId: string,
  ) {
    return ok(
      await this.orderService.cancelMyOrder(orderCode, userId),
      'Đã hủy đơn hàng',
    );
  }
}
