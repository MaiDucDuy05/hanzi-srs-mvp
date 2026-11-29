import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Role } from '../../../common/enums/user.enums';
import { AdminPaymentService } from '../services/admin-payment.service';
import {
  AdminPaymentOrdersQueryDto,
  AdminTransactionsQueryDto,
  ManualReconcileDto,
} from '../dto/payment.dto';

function ok(data: any, message: string) {
  return data?.meta ? { ...data, message } : { data, message };
}

@Controller('admin/payments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminPaymentController {
  constructor(private readonly adminPaymentService: AdminPaymentService) {}

  @Get('orders')
  async listOrders(@Query() q: AdminPaymentOrdersQueryDto) {
    return ok(
      await this.adminPaymentService.listOrders(q),
      'Danh sách đơn thanh toán',
    );
  }

  @Get('transactions')
  async listTransactions(@Query() q: AdminTransactionsQueryDto) {
    return ok(
      await this.adminPaymentService.listTransactions(q),
      'Danh sách giao dịch ngân hàng SePay',
    );
  }

  @Post('transactions/:txId/reconcile')
  @HttpCode(HttpStatus.OK)
  async reconcileTransaction(
    @Param('txId') txId: string,
    @Body() dto: ManualReconcileDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return ok(
      await this.adminPaymentService.manualReconcileTransaction(
        txId,
        dto,
        adminId,
      ),
      'Đối soát và kích hoạt VIP thành công',
    );
  }
}
