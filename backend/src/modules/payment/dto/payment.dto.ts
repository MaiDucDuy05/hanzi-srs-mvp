import {
  IsDefined,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PaginationQueryDto } from '../../../common/pagination.dto';
import { VipPackagePlan } from '../../../common/enums/subscription.enums';
import {
  PaymentOrderStatus,
  TransactionReconcileStatus,
} from '../../../common/enums/payment.enums';

export class CreatePaymentOrderDto {
  @IsEnum(VipPackagePlan)
  plan: VipPackagePlan;
}

export class MyPaymentOrdersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(PaymentOrderStatus)
  status?: PaymentOrderStatus;
}

/**
 * Payload chuẩn từ SePay Webhook (sự kiện Có tiền vào / biến động số dư).
 * Tài liệu: https://docs.sepay.vn
 */
export class SepayWebhookPayloadDto {
  @IsDefined()
  id: number | string;

  @IsOptional()
  @IsString()
  gateway?: string;

  @IsOptional()
  @IsString()
  transactionDate?: string;

  @IsOptional()
  @IsString()
  accountNumber?: string;

  @IsOptional()
  @IsString()
  subAccount?: string | null;

  @IsOptional()
  @IsString()
  code?: string | null;

  @IsOptional()
  @IsString()
  content?: string | null;

  @IsString()
  transferType: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  transferAmount: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  accumulated?: number;

  @IsOptional()
  @IsString()
  referenceCode?: string | null;

  @IsOptional()
  @IsString()
  description?: string | null;
}

export class AdminPaymentOrdersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(PaymentOrderStatus)
  status?: PaymentOrderStatus;

  @IsOptional()
  @IsEnum(VipPackagePlan)
  plan?: VipPackagePlan;

  @IsOptional()
  @IsString()
  search?: string;
}

export class AdminTransactionsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(TransactionReconcileStatus)
  reconcileStatus?: TransactionReconcileStatus;

  @IsOptional()
  @IsString()
  search?: string;
}

export class ManualReconcileDto {
  @IsOptional()
  @IsString()
  orderCode?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsEnum(VipPackagePlan)
  plan?: VipPackagePlan;

  @IsOptional()
  @IsString()
  note?: string;
}
