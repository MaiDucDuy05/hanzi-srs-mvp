'use client';

import { useEffect, useState } from 'react';
import { Search, RefreshCw } from 'lucide-react';
import { adminPaymentsApi } from '@/lib/api/endpoints/payment';
import type { PaymentOrder, PaymentOrderStatus } from '@/lib/api/types';
import { Badge } from '@/features/ui/components/badge';
import { Button } from '@/features/ui/components/button';

function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
  }).format(amount);
}

function statusBadge(status: PaymentOrderStatus) {
  switch (status) {
    case 'PAID':
      return <Badge tone="green">Đã thanh toán</Badge>;
    case 'PENDING':
      return <Badge tone="amber">Chờ quét QR</Badge>;
    case 'UNDERPAID':
      return <Badge tone="amber">Chuyển thiếu</Badge>;
    case 'EXPIRED':
      return <Badge tone="gray">Hết hạn</Badge>;
    case 'CANCELLED':
      return <Badge tone="red">Đã hủy</Badge>;
    case 'REFUNDED':
      return <Badge tone="red">Hoàn tiền</Badge>;
    default:
      return <Badge tone="gray">{status}</Badge>;
  }
}

export function SepayOrdersTable() {
  const [orders, setOrders] = useState<PaymentOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<PaymentOrderStatus | ''>('');
  const [search, setSearch] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const res = await adminPaymentsApi.listOrders({
        limit: 50,
        status: status || undefined,
        search: search.trim() || undefined,
      });
      setOrders(res.data || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [status]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
          className="flex items-center gap-2"
        >
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã đơn, email, tên..."
              className="h-10 pl-9 pr-4 rounded-xl border border-gray-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#aadd4a]"
            />
          </div>
          <Button type="submit" size="sm" variant="outline">
            Tìm
          </Button>
        </form>

        <div className="flex items-center gap-2">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as PaymentOrderStatus | '')}
            className="h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm focus:outline-none"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="PAID">Đã thanh toán</option>
            <option value="PENDING">Chờ quét QR</option>
            <option value="UNDERPAID">Chuyển thiếu</option>
            <option value="EXPIRED">Hết hạn</option>
            <option value="CANCELLED">Đã hủy</option>
          </select>

          <Button size="sm" variant="ghost" onClick={() => void load()}>
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-3xl border border-light-bamboo bg-white shadow-soft">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-gray-50 border-b border-light-bamboo text-sm">
              <th className="px-5 py-3 font-semibold text-gray-600">Mã đơn</th>
              <th className="px-5 py-3 font-semibold text-gray-600">Học viên</th>
              <th className="px-5 py-3 font-semibold text-gray-600">Gói</th>
              <th className="px-5 py-3 font-semibold text-gray-600">Đã nhận / Cần thu</th>
              <th className="px-5 py-3 font-semibold text-gray-600">Trạng thái</th>
              <th className="px-5 py-3 font-semibold text-gray-600">Thời gian</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-sm text-gray-500">
                  Đang tải đơn hàng...
                </td>
              </tr>
            ) : orders.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-sm text-gray-500">
                  Chưa có đơn hàng nào.
                </td>
              </tr>
            ) : (
              orders.map((ord) => (
                <tr
                  key={ord.id}
                  className="border-b border-light-bamboo last:border-0 hover:bg-gray-50/50 text-sm"
                >
                  <td className="px-5 py-4 font-mono font-bold text-[#11321e]">
                    {ord.orderCode}
                  </td>
                  <td className="px-5 py-4">
                    <div className="font-medium text-gray-900">
                      {ord.userName || '—'}
                    </div>
                    <div className="text-xs text-gray-500">{ord.userEmail}</div>
                  </td>
                  <td className="px-5 py-4">
                    <Badge tone="gray">{ord.plan}</Badge>
                  </td>
                  <td className="px-5 py-4 font-semibold text-gray-900">
                    <span className="text-emerald-700">
                      {formatVnd(ord.paidAmount)}
                    </span>{' '}
                    / {formatVnd(ord.amount)}
                  </td>
                  <td className="px-5 py-4">{statusBadge(ord.status)}</td>
                  <td className="px-5 py-4 text-xs text-gray-600">
                    <div>
                      Tạo: {new Date(ord.createdAt).toLocaleString('vi-VN')}
                    </div>
                    {ord.paidAt && (
                      <div className="text-emerald-700 font-medium">
                        TT: {new Date(ord.paidAt).toLocaleString('vi-VN')}
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
