'use client';

import { useState, useEffect } from 'react';
import {
  adminSubscriptionsApi,
  VipRequest,
  VipStats,
} from '@/lib/api/endpoints/admin-subscriptions';
import { VipStatsCards } from '@/features/admin/components/vip-stats-cards';
import { VipRequestsTable } from '@/features/admin/components/vip-requests-table';
import { VipActionModal } from '@/features/admin/components/vip-modals';
import { SepayOrdersTable } from '@/features/admin/components/sepay-orders-table';
import { SepayTransactionsTable } from '@/features/admin/components/sepay-transactions-table';

type AdminPaymentTab = 'sepay_orders' | 'sepay_txs' | 'manual_requests';

export default function AdminSubscriptionsPage() {
  const [activeTab, setActiveTab] = useState<AdminPaymentTab>('sepay_orders');
  const [stats, setStats] = useState<VipStats | null>(null);
  const [requests, setRequests] = useState<VipRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [activeRequest, setActiveRequest] = useState<VipRequest | null>(null);
  const [modalType, setModalType] = useState<
    'approve' | 'reject' | 'extend' | 'cancel' | null
  >(null);
  const [isProcessing, setIsProcessing] = useState(false);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [statsRes, requestsRes] = await Promise.all([
        adminSubscriptionsApi.getStats(),
        adminSubscriptionsApi.getRequests(
          statusFilter !== 'ALL' ? { status: statusFilter } : {},
        ),
      ]);
      setStats(statsRes.data);
      setRequests(requestsRes.data);
    } catch {
      alert('Không thể tải dữ liệu VIP');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchData();
  }, [statusFilter]);

  const handleAction = async (data: any) => {
    if (!activeRequest) return;
    setIsProcessing(true);
    try {
      if (modalType === 'approve') {
        await adminSubscriptionsApi.approveRequest(activeRequest.id);
        alert('Đã duyệt yêu cầu VIP');
      } else if (modalType === 'reject') {
        await adminSubscriptionsApi.rejectRequest(activeRequest.id, data.note);
        alert('Đã từ chối yêu cầu');
      } else if (modalType === 'extend') {
        await adminSubscriptionsApi.extendSubscription(
          activeRequest.userId,
          data.days,
          data.note,
        );
        alert('Đã gia hạn gói VIP');
      } else if (modalType === 'cancel') {
        await adminSubscriptionsApi.cancelSubscription(
          activeRequest.userId,
          data.note,
        );
        alert('Đã hủy gói VIP');
      }
      setModalType(null);
      void fetchData();
    } catch (error: any) {
      alert(error.message || 'Có lỗi xảy ra');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto py-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          Quản lý Thanh toán & VIP
        </h1>
        <p className="text-gray-500 mt-2">
          Theo dõi đơn hàng SePay VietQR tự động, đối soát giao dịch ngân hàng và xét duyệt gói VIP.
        </p>
      </div>

      <VipStatsCards stats={stats} loading={loading} />

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-3">
        {[
          { id: 'sepay_orders' as const, label: 'Đơn hàng SePay (QR Online)' },
          { id: 'sepay_txs' as const, label: 'Giao dịch & Đối soát Webhook' },
          {
            id: 'manual_requests' as const,
            label: `Yêu cầu thủ công (${stats?.pendingRequests ?? 0})`,
          },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2 rounded-xl text-sm font-bold transition-colors ${
              activeTab === tab.id
                ? 'bg-[#11321e] text-white shadow-sm'
                : 'bg-white text-gray-600 hover:bg-gray-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'sepay_orders' && <SepayOrdersTable />}

      {activeTab === 'sepay_txs' && (
        <SepayTransactionsTable onReconciled={() => void fetchData()} />
      )}

      {activeTab === 'manual_requests' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold text-foreground">
              Danh sách yêu cầu thủ công
            </h2>
            <div className="w-48">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="flex h-10 w-full items-center justify-between rounded-md border border-light-bamboo bg-white px-3 py-2 text-sm focus:outline-none"
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="PENDING">Chờ duyệt</option>
                <option value="APPROVED">Đã duyệt</option>
                <option value="REJECTED">Từ chối</option>
              </select>
            </div>
          </div>

          <VipRequestsTable
            requests={requests}
            loading={loading}
            onApprove={(r) => {
              setActiveRequest(r);
              setModalType('approve');
            }}
            onReject={(r) => {
              setActiveRequest(r);
              setModalType('reject');
            }}
            onExtend={(r) => {
              setActiveRequest(r);
              setModalType('extend');
            }}
            onCancel={(r) => {
              setActiveRequest(r);
              setModalType('cancel');
            }}
          />
        </div>
      )}

      <VipActionModal
        open={modalType === 'approve'}
        onOpenChange={(o) => !o && setModalType(null)}
        title="Duyệt yêu cầu VIP"
        description={`Bạn có chắc chắn muốn duyệt yêu cầu nâng cấp VIP cho ${activeRequest?.userEmail}? Hệ thống sẽ tự động gửi email thông báo.`}
        confirmText="Duyệt ngay"
        onConfirm={handleAction}
        loading={isProcessing}
      />

      <VipActionModal
        open={modalType === 'reject'}
        onOpenChange={(o) => !o && setModalType(null)}
        title="Từ chối yêu cầu VIP"
        description={`Vui lòng nhập lý do từ chối yêu cầu của ${activeRequest?.userEmail}.`}
        confirmText="Từ chối"
        variant="destructive"
        requireNote
        onConfirm={handleAction}
        loading={isProcessing}
      />

      <VipActionModal
        open={modalType === 'extend'}
        onOpenChange={(o) => !o && setModalType(null)}
        title="Gia hạn VIP"
        description={`Gia hạn thêm ngày sử dụng cho ${activeRequest?.userEmail}.`}
        confirmText="Gia hạn"
        requireDays
        requireNote
        onConfirm={handleAction}
        loading={isProcessing}
      />

      <VipActionModal
        open={modalType === 'cancel'}
        onOpenChange={(o) => !o && setModalType(null)}
        title="Hủy gói VIP"
        description={`Bạn có chắc chắn muốn hủy gói VIP của ${activeRequest?.userEmail}?`}
        confirmText="Hủy VIP"
        variant="destructive"
        requireNote
        onConfirm={handleAction}
        loading={isProcessing}
      />
    </div>
  );
}
