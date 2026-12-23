import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../utils/LanguageContext';
import { useDialog } from '../../utils/DialogContext';
import { saasApi, type PlatformOverviewResponse } from '../../services/saasApi';
import type { PlanId, SubscriptionStatus } from '../../types';

export const PlatformOwnerDashboard: React.FC = () => {
  const { language, isRtl } = useLanguage();
  const isAr = language === 'ar';
  const { showAlert } = useDialog();

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PlatformOverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tab, setTab] = useState<'companies' | 'provisioning' | 'webhooks' | 'audit'>('companies');

  const [editingCompany, setEditingCompany] = useState<{
    companyId: string;
    companyName: string;
    status: SubscriptionStatus;
    planId: PlanId | 'internal';
    maxActiveUsers: number;
    isInternal: boolean;
    notes: string;
  } | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await saasApi.getPlatformOverview();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Access denied or failed to load platform overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleRetryProvisioning = async (intentId: string) => {
    setBusyId(intentId);
    try {
      const res = await saasApi.retryProvisioning(intentId);
      await showAlert(res.message, isAr ? 'نتيجة المعالجة' : 'Provisioning Result', 'success');
      await load();
    } catch (err: any) {
      await showAlert(err?.message || 'Retry failed', isAr ? 'خطأ' : 'Error', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSeedAbsar = async () => {
    setBusyId('absar');
    try {
      await saasApi.seedAbsarInternal();
      await showAlert(
        isAr ? 'تم تأكيد حماية ABSAR كشركة داخلية معفاة من الفوترة.' : 'ABSAR internal grandfathered entitlement confirmed.',
        'ABSAR',
        'success'
      );
      await load();
    } catch (err: any) {
      await showAlert(err?.message || 'Failed', isAr ? 'خطأ' : 'Error', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEntitlement = async () => {
    if (!editingCompany) return;
    setBusyId(editingCompany.companyId);
    try {
      await saasApi.updateManualEntitlement({
        companyId: editingCompany.companyId,
        status: editingCompany.status,
        planId: editingCompany.planId,
        maxActiveUsers: editingCompany.maxActiveUsers,
        isInternal: editingCompany.isInternal,
        notes: editingCompany.notes,
      });
      setEditingCompany(null);
      await showAlert(
        isAr ? 'تم حفظ الاستحقاق اليدوي وتوثيقه في سجل التدقيق.' : 'Manual entitlement saved and audit-logged.',
        isAr ? 'تم الحفظ' : 'Saved',
        'success'
      );
      await load();
    } catch (err: any) {
      await showAlert(err?.message || 'Update failed', isAr ? 'خطأ' : 'Error', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center">
        <i className="fa-solid fa-circle-notch fa-spin text-2xl text-[#142D4E]"></i>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-rose-50 border border-rose-200 rounded-3xl p-8 text-center space-y-3">
        <i className="fa-solid fa-shield-halved text-3xl text-rose-600"></i>
        <h2 className="text-lg font-black text-rose-900">
          {isAr ? 'صلاحية مالك المنصة مطلوبة' : 'Platform Owner Access Required'}
        </h2>
        <p className="text-xs font-bold text-rose-700">{error}</p>
      </div>
    );
  }

  const m = data.metrics;

  return (
    <div className="space-y-6 pb-20" dir={isRtl ? 'rtl' : 'ltr'}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-[#142D4E]">
            {isAr ? 'لوحة مالك منصة تيم فلو' : 'Platform Owner SaaS Console'}
          </h1>
          <p className="text-xs text-slate-500 font-medium mt-1">
            PayPal Env: <strong className="uppercase">{data.paypalConfig.env}</strong> ·{' '}
            {data.paypalConfig.configured ? (
              <span className="text-emerald-700 font-bold">Configured</span>
            ) : (
              <span className="text-amber-700 font-bold">
                Missing env vars ({data.paypalConfig.missingVars.length})
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busyId === 'absar'}
            onClick={handleSeedAbsar}
            className="px-4 py-2.5 rounded-xl bg-brand-soft border border-brand/20 text-brand text-xs font-bold hover:bg-brand-soft"
          >
            {isAr ? 'تأكيد حماية ABSAR' : 'Ensure ABSAR Internal'}
          </button>
          <button
            type="button"
            onClick={load}
            className="px-4 py-2.5 rounded-xl bg-[#142D4E] text-white text-xs font-black hover:bg-[#1e3e69]"
          >
            <i className="fa-solid fa-rotate me-1.5"></i>
            {isAr ? 'تحديث' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
          <p className="text-[11px] font-bold text-slate-500 uppercase">{isAr ? 'إجمالي الشركات' : 'Total Companies'}</p>
          <p className="text-2xl font-black text-[#142D4E] mt-1 tabular-nums">{m.totalCompanies}</p>
          <p className="text-[11px] text-slate-500 mt-1">
            {m.commercialCompanies} commercial · {m.internalCompanies} internal
          </p>
        </div>
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
          <p className="text-[11px] font-bold text-slate-500 uppercase">{isAr ? 'الاشتراكات النشطة' : 'Active Subs'}</p>
          <p className="text-2xl font-black text-emerald-700 mt-1 tabular-nums">{m.activeSubscriptions}</p>
          <p className="text-[11px] text-slate-500 mt-1">
            {m.gracePeriodSubscriptions} grace · {m.cancelledSubscriptions} cancelled
          </p>
        </div>
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
          <p className="text-[11px] font-bold text-slate-500 uppercase">{isAr ? 'الإيراد الشهري MRR' : 'Est. MRR / ARR'}</p>
          <p className="text-2xl font-black text-[#142D4E] mt-1 tabular-nums" dir="ltr">${m.estimatedMrrUsd}</p>
          <p className="text-[11px] text-slate-500 mt-1" dir="ltr">ARR: ${m.estimatedArrUsd}</p>
        </div>
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
          <p className="text-[11px] font-bold text-slate-500 uppercase">{isAr ? 'إجمالي المستخدمين' : 'Total Active Users'}</p>
          <p className="text-2xl font-black text-[#0F766E] mt-1 tabular-nums">{m.totalActiveUsers}</p>
          <p className="text-[11px] text-rose-600 font-bold mt-1">
            {m.failedProvisioning} retry · {m.pendingCheckouts} pending
          </p>
        </div>
      </div>

      {/* Plan Breakdown */}
      <div className="bg-white rounded-2xl border border-slate-200 px-5 py-3 flex flex-wrap items-center gap-4 text-xs font-bold text-slate-700">
        <span>Free: <strong className="text-[#0F766E] tabular-nums">{m.planBreakdown.free || 0}</strong></span>
        <span>Starter: <strong className="text-[#142D4E] tabular-nums">{m.planBreakdown.starter || 0}</strong></span>
        <span>Basic: <strong className="text-[#142D4E] tabular-nums">{m.planBreakdown.basic || 0}</strong></span>
        <span>Standard: <strong className="text-[#142D4E] tabular-nums">{m.planBreakdown.standard || 0}</strong></span>
        <span>Pro: <strong className="text-[#142D4E] tabular-nums">{m.planBreakdown.pro || 0}</strong></span>
        <span>Business: <strong className="text-[#142D4E] tabular-nums">{m.planBreakdown.business || 0}</strong></span>
        <span>Growth (Legacy): <strong className="text-slate-600 tabular-nums">{m.planBreakdown.growth || 0}</strong></span>
        <span>Internal: <strong className="text-brand tabular-nums">{m.planBreakdown.internal || 0}</strong></span>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'companies', label: isAr ? 'الشركات' : `Companies (${data.companies.length})` },
            { id: 'provisioning', label: isAr ? 'قائمة التفعيل' : `Provisioning (${data.provisioningQueue.length})` },
            { id: 'webhooks', label: isAr ? 'Webhooks' : `Webhooks (${data.webhookEvents.length})` },
            { id: 'audit', label: isAr ? 'سجل التدقيق' : `Audit Logs (${data.auditLogs.length})` },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-4 py-2 rounded-xl text-xs font-black transition-all ${
              tab === item.id
                ? 'bg-[#142D4E] text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Companies Table */}
      {tab === 'companies' && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-xs text-start">
            <thead className="bg-slate-50 text-[11px] font-black uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3 text-start">Company</th>
                <th className="px-5 py-3 text-start">Plan</th>
                <th className="px-5 py-3 text-start">Status</th>
                <th className="px-5 py-3 text-start">Seats</th>
                <th className="px-5 py-3 text-start">PayPal Ref</th>
                <th className="px-5 py-3 text-end">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.companies.map((c) => (
                <tr key={c.companyId}>
                  <td className="px-5 py-3.5">
                    <div className="font-black text-slate-900">{c.companyName}</div>
                    <div className="text-[11px] font-mono text-slate-500">{c.companyId}</div>
                  </td>
                  <td className="px-5 py-3.5 font-bold uppercase text-slate-700">{c.planId}</td>
                  <td className="px-5 py-3.5">
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-black uppercase text-[10px]">
                      {c.status}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 font-bold tabular-nums" dir="ltr">
                    {c.activeUserCount} / {c.isInternal ? '∞' : c.maxActiveUsers}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-[11px] text-slate-500" dir="ltr">
                    {c.paypalSubscriptionId || '—'}
                  </td>
                  <td className="px-5 py-3.5 text-end">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingCompany({
                          companyId: c.companyId,
                          companyName: c.companyName,
                          status: c.status,
                          planId: c.planId,
                          maxActiveUsers: c.isInternal ? 999999 : c.maxActiveUsers,
                          isInternal: c.isInternal,
                          notes: '',
                        })
                      }
                      className="px-3 py-1.5 rounded-lg border border-slate-200 font-bold text-[#142D4E] hover:bg-slate-50"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Provisioning Queue */}
      {tab === 'provisioning' && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-x-auto">
          {data.provisioningQueue.length === 0 ? (
            <div className="p-8 text-center text-xs font-bold text-slate-400">No pending or failed checkouts.</div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[11px] font-black uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3 text-start">Company / Owner</th>
                  <th className="px-5 py-3 text-start">Plan</th>
                  <th className="px-5 py-3 text-start">Status</th>
                  <th className="px-5 py-3 text-start">Error</th>
                  <th className="px-5 py-3 text-end">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.provisioningQueue.map((item) => (
                  <tr key={item.id}>
                    <td className="px-5 py-3.5">
                      <div className="font-black text-slate-900">{item.companyName}</div>
                      <div className="text-[11px] text-slate-500">{item.ownerEmail}</div>
                    </td>
                    <td className="px-5 py-3.5 font-bold uppercase">{item.planId} ({item.billingInterval})</td>
                    <td className="px-5 py-3.5 font-bold">{item.status} / {item.provisioningStatus}</td>
                    <td className="px-5 py-3.5 text-rose-600 max-w-xs truncate">{item.provisioningError || '—'}</td>
                    <td className="px-5 py-3.5 text-end">
                      {item.paypalSubscriptionId && (
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => handleRetryProvisioning(item.id)}
                          className="px-3 py-1.5 rounded-lg bg-[#142D4E] text-white font-bold disabled:opacity-50"
                        >
                          {busyId === item.id ? 'Retrying...' : 'Verify & Retry'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Webhook Log */}
      {tab === 'webhooks' && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-x-auto">
          {data.webhookEvents.length === 0 ? (
            <div className="p-8 text-center text-xs font-bold text-slate-400">No webhook events received yet.</div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[11px] font-black uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3 text-start">Event</th>
                  <th className="px-5 py-3 text-start">Company</th>
                  <th className="px-5 py-3 text-start">Status</th>
                  <th className="px-5 py-3 text-start">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.webhookEvents.map((ev) => (
                  <tr key={ev.eventId}>
                    <td className="px-5 py-3.5 font-mono text-[11px] font-bold">{ev.eventType}</td>
                    <td className="px-5 py-3.5 font-mono">{ev.companyId || '—'}</td>
                    <td className="px-5 py-3.5 font-bold uppercase">{ev.processingStatus}</td>
                    <td className="px-5 py-3.5 text-slate-600">{ev.error || ev.summary || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Audit Log */}
      {tab === 'audit' && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-x-auto">
          {data.auditLogs.length === 0 ? (
            <div className="p-8 text-center text-xs font-bold text-slate-400">No audit entries yet.</div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[11px] font-black uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3 text-start">Time</th>
                  <th className="px-5 py-3 text-start">Action</th>
                  <th className="px-5 py-3 text-start">Company</th>
                  <th className="px-5 py-3 text-start">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-5 py-3.5 font-mono text-[11px]" dir="ltr">{log.createdAt.slice(0, 19).replace('T', ' ')}</td>
                    <td className="px-5 py-3.5 font-bold text-slate-800">{log.action}</td>
                    <td className="px-5 py-3.5 font-mono">{log.companyId || '—'}</td>
                    <td className="px-5 py-3.5 text-slate-600">{log.actorEmail || log.actorType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Manual Entitlement Modal */}
      {editingCompany && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[220] bg-slate-950/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 animate-backdropIn"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && busyId !== editingCompany.companyId) setEditingCompany(null);
          }}
        >
          <div className="bg-white w-full max-w-md max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col animate-scaleIn">
            <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-slate-100 shrink-0">
              <h3 className="text-base font-black text-[#142D4E] break-words">
                Manual Entitlement: {editingCompany.companyName} ({editingCompany.companyId})
              </h3>
            </div>
            <div className="p-4 sm:p-6 space-y-3.5 text-xs overflow-y-auto overscroll-contain flex-1 min-h-0">
              <label className="block">
                <span className="font-bold text-slate-600">Status</span>
                <select
                  value={editingCompany.status}
                  onChange={(e) => setEditingCompany({ ...editingCompany, status: e.target.value as SubscriptionStatus })}
                  className="mt-1 w-full h-11 sm:h-10 px-3 rounded-xl border border-slate-200 bg-slate-50"
                >
                  {['internal', 'active', 'grace_period', 'past_due', 'suspended', 'cancelled', 'expired', 'pending'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="font-bold text-slate-600">Plan</span>
                <select
                  value={editingCompany.planId}
                  onChange={(e) => setEditingCompany({ ...editingCompany, planId: e.target.value as PlanId | 'internal' })}
                  className="mt-1 w-full h-11 sm:h-10 px-3 rounded-xl border border-slate-200 bg-slate-50"
                >
                  {['internal', 'free', 'starter', 'basic', 'standard', 'pro', 'business', 'growth'].map((p) => (
                    <option key={p} value={p}>{p === 'growth' ? 'growth (legacy)' : p}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="font-bold text-slate-600">Max Active Users</span>
                <input
                  type="number"
                  min={1}
                  value={editingCompany.maxActiveUsers}
                  onChange={(e) => setEditingCompany({ ...editingCompany, maxActiveUsers: Number(e.target.value) })}
                  className="mt-1 w-full h-11 sm:h-10 px-3 rounded-xl border border-slate-200 bg-slate-50"
                />
              </label>
              <label className="flex items-center gap-2 font-bold text-slate-700 py-1">
                <input
                  type="checkbox"
                  checked={editingCompany.isInternal}
                  onChange={(e) => setEditingCompany({ ...editingCompany, isInternal: e.target.checked })}
                />
                <span>Internal / Grandfathered (exempt from PayPal)</span>
              </label>
              <label className="block">
                <span className="font-bold text-slate-600">Audit Note</span>
                <input
                  type="text"
                  value={editingCompany.notes}
                  onChange={(e) => setEditingCompany({ ...editingCompany, notes: e.target.value })}
                  placeholder="Reason for manual update"
                  className="mt-1 w-full h-11 sm:h-10 px-3 rounded-xl border border-slate-200 bg-slate-50"
                />
              </label>
            </div>
            <div className="px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 bg-slate-50 border-t border-slate-100 grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setEditingCompany(null)}
                className="h-11 sm:h-10 sm:px-4 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === editingCompany.companyId}
                onClick={handleSaveEntitlement}
                className="h-11 sm:h-10 sm:px-4 rounded-xl bg-[#142D4E] text-white text-xs font-black disabled:opacity-50"
              >
                Save Audited Change
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
