/** Các nhà cung cấp thanh toán được hỗ trợ (Payment Provider Strategy). */
export enum PaymentProvider {
  SEPAY_VIETQR = 'SEPAY_VIETQR',
  SEPAY_PG = 'SEPAY_PG',
  MANUAL = 'MANUAL',
}

/** Trạng thái vòng đời của một đơn thanh toán nâng cấp VIP. */
export enum PaymentOrderStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  UNDERPAID = 'UNDERPAID',
  EXPIRED = 'EXPIRED',
  CANCELLED = 'CANCELLED',
  REFUNDED = 'REFUNDED',
}

/** Trạng thái đối soát của bản ghi giao dịch webhook từ ngân hàng / SePay. */
export enum TransactionReconcileStatus {
  MATCHED = 'MATCHED',
  UNMATCHED = 'UNMATCHED',
  UNDERPAID = 'UNDERPAID',
  OVERPAID = 'OVERPAID',
  IGNORED = 'IGNORED',
  MANUAL_MATCHED = 'MANUAL_MATCHED',
}
