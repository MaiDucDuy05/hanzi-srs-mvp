/**
 * HTML Email Templates cho luồng thanh toán & quản lý gói VIP (Mầm Tre Hoa Ngữ).
 */

function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
  }).format(amount);
}

function formatViDate(date: Date): string {
  return new Date(date).toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function buildVipActivatedHtml(params: {
  fullName: string;
  planLabel: string;
  amount?: number;
  expiresAt: Date;
  orderCode?: string;
}): string {
  const { fullName, planLabel, amount, expiresAt, orderCode } = params;
  return `
    <div style="font-family: Arial, sans-serif; padding: 24px; color: #1f2937; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #1a472a; margin-bottom: 12px;">Chúc mừng ${fullName}, gói VIP đã được kích hoạt!</h2>
      <p>Cảm ơn bạn đã đồng hành cùng <strong>Mầm Tre Hoa Ngữ</strong>. Tài khoản của bạn hiện đã mở khóa toàn bộ quyền lợi thành viên VIP.</p>
      <div style="background-color: #fbfbe9; border: 1px solid #dde8a6; border-radius: 12px; padding: 16px; margin: 20px 0;">
        <p style="margin: 6px 0;"><strong>Gói đăng ký:</strong> ${planLabel}</p>
        ${orderCode ? `<p style="margin: 6px 0;"><strong>Mã đơn hàng:</strong> ${orderCode}</p>` : ''}
        ${typeof amount === 'number' && amount > 0 ? `<p style="margin: 6px 0;"><strong>Số tiền thanh toán:</strong> ${formatVnd(amount)}</p>` : ''}
        <p style="margin: 6px 0;"><strong>Hiệu lực đến hết ngày:</strong> ${formatViDate(expiresAt)}</p>
      </div>
      <p>Chúc bạn học tiếng Trung hiệu quả và chinh phục mục tiêu HSK/YCT!</p>
      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
      <p style="font-size: 12px; color: #6b7280;">Email tự động từ hệ thống Mầm Tre Hoa Ngữ.</p>
    </div>
  `;
}

export function buildVipUnderpaidHtml(params: {
  fullName: string;
  orderCode: string;
  paidAmount: number;
  remainingAmount: number;
}): string {
  const { fullName, orderCode, paidAmount, remainingAmount } = params;
  return `
    <div style="font-family: Arial, sans-serif; padding: 24px; color: #1f2937; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #b45309; margin-bottom: 12px;">Thông báo đơn hàng chưa đủ số tiền</h2>
      <p>Chào ${fullName}, hệ thống đã ghi nhận khoản chuyển khoản cho đơn hàng <strong>${orderCode}</strong> nhưng số tiền hiện chưa đủ để kích hoạt gói VIP:</p>
      <div style="background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 12px; padding: 16px; margin: 20px 0;">
        <p style="margin: 6px 0;"><strong>Đã nhận:</strong> ${formatVnd(paidAmount)}</p>
        <p style="margin: 6px 0;"><strong>Số tiền còn thiếu:</strong> ${formatVnd(remainingAmount)}</p>
        <p style="margin: 6px 0;"><strong>Nội dung chuyển bù:</strong> ${orderCode}</p>
      </div>
      <p>Bạn có thể chuyển bổ sung đúng số tiền còn thiếu với nội dung <strong>${orderCode}</strong> để hệ thống tự động kích hoạt ngay, hoặc liên hệ bộ phận hỗ trợ.</p>
    </div>
  `;
}

export function buildVipRejectedHtml(params: {
  fullName: string;
  reason: string;
}): string {
  return `
    <div style="font-family: Arial, sans-serif; padding: 24px; color: #1f2937; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #991b1b;">Thông báo về yêu cầu nâng cấp VIP</h2>
      <p>Chào ${params.fullName}, yêu cầu nâng cấp VIP của bạn chưa được phê duyệt với lý do:</p>
      <div style="background-color: #fef2f2; border-left: 4px solid #dc2626; padding: 14px; margin: 16px 0;">
        ${params.reason}
      </div>
      <p>Nếu bạn đã thanh toán, vui lòng phản hồi qua mục Liên hệ để đội ngũ hỗ trợ kiểm tra ngay.</p>
    </div>
  `;
}

export function buildVipExpiringReminderHtml(params: {
  fullName: string;
  expiresAt: Date;
}): string {
  return `
    <div style="font-family: Arial, sans-serif; padding: 24px; color: #1f2937; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #1a472a;">Gói VIP của bạn sắp hết hạn</h2>
      <p>Chào ${params.fullName}, gói VIP tại Mầm Tre Hoa Ngữ của bạn sẽ hết hạn vào ngày <strong>${formatViDate(params.expiresAt)}</strong>.</p>
      <p>Hãy gia hạn sớm để duy trì chuỗi học tập không giới hạn nhé!</p>
    </div>
  `;
}

export function buildVipExpiredHtml(params: { fullName: string }): string {
  return `
    <div style="font-family: Arial, sans-serif; padding: 24px; color: #1f2937; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #1a472a;">Gói VIP của bạn đã hết hạn</h2>
      <p>Chào ${params.fullName}, gói VIP của bạn đã hết thời hạn sử dụng và tài khoản đã chuyển về gói Miễn phí.</p>
      <p>Bạn có thể gia hạn bất cứ lúc nào tại trang Nâng cấp VIP với thanh toán QR tự động trong vài giây.</p>
    </div>
  `;
}
