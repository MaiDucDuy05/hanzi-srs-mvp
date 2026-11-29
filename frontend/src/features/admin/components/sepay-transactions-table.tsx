'use client';

import { useEffect, useState } from 'react';
import { CheckCircle, RefreshCw } from 'lucide-react';
import { adminPaymentsApi } from '@/lib/api/endpoints/payment';
import type {
  PaymentTransaction,
  TransactionReconcileStatus,
  VipPackagePlan,
} from '@/lib/api/types';
import { Badge } from '@/features/ui/components/badge';
import { Button } from '@/features/ui/components/button';
import { Modal } from '@/features/ui/components/modal';

function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
  }).format(amount);
}

function reconcileBadge(status: TransactionReconcileStatus) {
  switch (status) {
    case 'MATCHED':
    case 'MANUAL_MATCHED':
      return <Badge tone="green">{status === 'MATCHED' ? 'Tự động khớp' : 'Khớp thủ công'}</Badge>;
    case 'UNMATCHED':
      return <Badge tone="red">Chưa khớp đơn</Badge>;
    case 'UNDERPAID':
      return <Badge tone="amber">Thiếu tiền</Badge>;
    case 'OVERPAID':
      return <Badge tone="amber">Dư tiền</Badge>;
    default:
      return <Badge tone="gray">{status}</Badge>;
  }
}

export function SepayTransactionsTable({
  onReconciled,
}: {
  onReconciled?: () => void;
}) {
  const [txs, setTxs] = useState<PaymentTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<
    TransactionReconcileStatus | ''
  >('');

  const [selectedTx, setSelectedTx] = useState<PaymentTransaction | null>(null);
  const [orderCode, setOrderCode] = useState('');
  const [userId, setUserId] = useState('');
  const [plan, setPlan] = useState<VipPackagePlan>('1_MONTH');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await adminPaymentsApi.listTransactions({
        limit: 50,
        reconcileStatus: filterStatus || undefined,
      });
      setTxs(res.data || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [filterStatus]);

  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTx) return;
    setSubmitting(true);
    try {
      await adminPaymentsApi.reconcileTransaction(selectedTx.id, {
        orderCode: orderCode.trim() || undefined,
        userId: userId.trim() || undefined,
        plan,
        note: note.trim() || undefined,
      });
      setSelectedTx(null);
      setOrderCode('');
      setUserId('');
      setNote('');
      await load();
      onReconciled?.();
    } catch (err: any) {
      alert(err?.message || 'Đối soát thất bại');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-gray-500">
          Sổ cái webhook nhận từ SePay. Các giao dịch khách ghi sai nội dung CK
          sẽ nằm ở trạng thái <strong>Chưa khớp đơn</strong> để Admin đối soát.
        </p>
        <div className="flex items-center gap-2">
          <select
            value={filterStatus}
            onChange={(e) =>
              setFilterStatus(e.target.value as TransactionReconcileStatus | '')
            }
            className="h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm"
          >
            <option value="">Tất cả đối soát</option>
            <option value="UNMATCHED">Chưa khớp đơn</option>
            <option value="UNDERPAID">Thiếu tiền</option>
            <option value="OVERPAID">Dư tiền</option>
            <option value="MATCHED">Tự động khớp</option>
            <option value="MANUAL_MATCHED">Khớp thủ công</option>
          </select>
          <Button size="sm" variant="ghost" onClick={() => void load()}>
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-3xl border border-light-bamboo bg-white shadow-soft">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-gray-50 border-b border-light-bamboo">
              <th className="px-5 py-3 font-semibold text-gray-600">SePay ID / Ngân hàng</th>
              <th className="px-5 py-3 font-semibold text-gray-600">Số tiền</th>
              <th className="px-5 py-3 font-semibold text-gray-600">Nội dung CK</th>
              <th className="px-5 py-3 font-semibold text-gray-600">Trạng thái</th>
              <th className="px-5 py-3 font-semibold text-gray-600">Thời gian</th>
              <th className="px-5 py-3 font-semibold text-gray-600 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-gray-500">
                  Đang tải giao dịch...
                </td>
              </tr>
            ) : txs.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-gray-500">
                  Chưa có giao dịch webhook nào.
                </td>
              </tr>
            ) : (
              txs.map((tx) => {
                const canReconcile =
                  tx.reconcileStatus === 'UNMATCHED' ||
                  tx.reconcileStatus === 'UNDERPAID';
                return (
                  <tr
                    key={tx.id}
                    className="border-b border-light-bamboo last:border-0 hover:bg-gray-50/50"
                  >
                    <td className="px-5 py-4">
                      <div className="font-mono font-bold text-[#11321e]">
                        #{tx.providerTxId}
                      </div>
                      <div className="text-xs text-gray-500">
                        {tx.gatewayBank || '—'} · {tx.referenceCode || ''}
                      </div>
                    </td>
                    <td className="px-5 py-4 font-bold text-emerald-700">
                      {formatVnd(tx.transferAmount)}
                    </td>
                    <td className="px-5 py-4 max-w-xs truncate" title={tx.content || ''}>
                      <div>{tx.content || '—'}</div>
                      {tx.order?.orderCode && (
                        <div className="text-xs font-mono text-gray-500">
                          Đơn: {tx.order.orderCode}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-4">{reconcileBadge(tx.reconcileStatus)}</td>
                    <td className="px-5 py-4 text-xs text-gray-600">
                      {new Date(
                        tx.transactionDate || tx.processedAt,
                      ).toLocaleString('vi-VN')}
                    </td>
                    <td className="px-5 py-4 text-right">
                      {canReconcile && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSelectedTx(tx);
                            setOrderCode(tx.order?.orderCode || tx.orderCodeExtracted || '');
                          }}
                        >
                          <CheckCircle className="w-4 h-4 mr-1" />
                          Đối soát
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={Boolean(selectedTx)}
        onClose={() => setSelectedTx(null)}
        className="max-w-md p-6 rounded-3xl"
      >
        {selectedTx && (
          <form onSubmit={handleReconcile} className="space-y-4">
            <h3 className="text-lg font-black text-[#11321e]">
              Đối soát giao dịch #{selectedTx.providerTxId}
            </h3>
            <p className="text-xs text-gray-500">
              Số tiền nhận: <strong>{formatVnd(selectedTx.transferAmount)}</strong>
              <br />
              Nội dung gốc: <em>{selectedTx.content || '—'}</em>
            </p>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Mã đơn hàng cần khớp (ưu tiên)
              </label>
              <input
                type="text"
                value={orderCode}
                onChange={(e) => setOrderCode(e.target.value)}
                placeholder="VD: MTVIP8K3N9P2Q"
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Hoặc UUID Học viên (nếu chưa tạo đơn)
              </label>
              <input
                type="text"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="UUID người dùng"
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Gói VIP kích hoạt
              </label>
              <select
                value={plan}
                onChange={(e) => setPlan(e.target.value as VipPackagePlan)}
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm bg-white"
              >
                <option value="1_MONTH">VIP 1 Tháng</option>
                <option value="6_MONTHS">VIP 6 Tháng</option>
                <option value="1_YEAR">VIP 1 Năm</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Ghi chú đối soát
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Lý do đối soát thủ công..."
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setSelectedTx(null)}
              >
                Đóng
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Đang xử lý...' : 'Xác nhận & Kích hoạt VIP'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
