import React, { useEffect, useState } from 'react';
import { NotificationCapabilities, User } from '../types';
import { dataService } from '../services/dataService';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import {
  disableOptionalPush,
  enableOptionalPush,
  getCurrentPushSubscriptionKeys,
  getOptionalPushStatus,
  PushStatusResult,
  syncExistingPushSubscription,
} from '../utils/pushClient';

interface Props {
  user: User;
  onRefreshUser: () => void;
}

const Settings: React.FC<Props> = ({ user, onRefreshUser }) => {
  const { t, isRtl } = useLanguage();
  const { showAlert, showConfirm } = useDialog();
  
  const [name, setName] = useState(user.name || '');
  const [department] = useState(user.department || 'Operations');
  const [avatar, setAvatar] = useState(user.avatar || '');
  
  // Banking information
  const [iqamaNumber, setIqamaNumber] = useState(user.iqamaNumber || '');
  const [bankCode, setBankCode] = useState(user.bankCode || '');
  const [ibanNumber, setIbanNumber] = useState(user.ibanNumber || '');

  // Password fields
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Company details (Admin only)
  const [companyId, setCompanyId] = useState(user.companyId || '');
  const [companyName, setCompanyName] = useState(user.company || '');
  const [savingCompany, setSavingCompany] = useState(false);
  const [companyMessage, setCompanyMessage] = useState<{ text: string; isError: boolean } | null>(null);

  // Multi-company switching (Admin only)
  const [linkCompanyId, setLinkCompanyId] = useState('');
  const [linkingCompany, setLinkingCompany] = useState(false);
  const [linkMessage, setLinkMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const handleLinkCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkMessage(null);
    const cid = linkCompanyId.trim().toUpperCase();
    if (!cid) return;

    setLinkingCompany(true);
    try {
      await dataService.linkAdditionalCompany(cid);
      setLinkMessage({ text: t('companyLinkedSuccess'), isError: false });
      setLinkCompanyId('');
      onRefreshUser();
    } catch (err: any) {
      console.error(err);
      setLinkMessage({ text: err.message || t('companyLinkFailed'), isError: true });
    } finally {
      setLinkingCompany(false);
    }
  };

  const handleSwitchCompanyContext = async (cid: string) => {
    try {
      await dataService.switchActiveCompany(cid);
      onRefreshUser();
    } catch (err: any) {
      await showAlert(err.message || t('companySwitchFailed'), t('error'), 'error');
    }
  };

  const handleUnlinkCompany = async (cid: string) => {
    const isConfirmed = await showConfirm(t('unlinkConfirm'), t('warning'), 'warning');
    if (!isConfirmed) return;
    try {
      await dataService.unlinkCompany(cid);
      onRefreshUser();
    } catch (err: any) {
      await showAlert(err.message || t('companyUnlinkFailed'), t('error'), 'error');
    }
  };

  // UI state
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [profileMessage, setProfileMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [passwordMessage, setPasswordMessage] = useState<{ text: string; isError: boolean } | null>(null);

  // Notifications & Optional Push preferences
  const [notifCapabilities, setNotifCapabilities] = useState<NotificationCapabilities | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatusResult | null>(null);
  const [loadingNotifs, setLoadingNotifs] = useState(true);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [sendingTestPush, setSendingTestPush] = useState(false);
  const [togglingPush, setTogglingPush] = useState(false);
  const [notifFeedback, setNotifFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const caps = await dataService.getNotificationCapabilities();
        if (!active) return;
        setNotifCapabilities(caps);
        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted' &&
          localStorage.getItem('attendancepro_optional_push') === 'enabled'
        ) {
          await syncExistingPushSubscription(caps.vapidPublicKey);
        }
        const status = await getOptionalPushStatus(caps.vapidPublicKey);
        if (active) setPushStatus(status);
      } catch {
        const status = await getOptionalPushStatus(null);
        if (active) setPushStatus(status);
      } finally {
        if (active) setLoadingNotifs(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [user.id]);

  const handleSendTestEmail = async () => {
    setNotifFeedback(null);
    setSendingTestEmail(true);
    try {
      const res = await dataService.sendTestEmailAlert();
      setNotifFeedback({
        text: `${t('testEmailSentSuccess')} (${res.sentTo})`,
        isError: false,
      });
    } catch (err: any) {
      setNotifFeedback({
        text: err?.message || t('testEmailFailedError'),
        isError: true,
      });
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleToggleOptionalPush = async () => {
    setNotifFeedback(null);
    setTogglingPush(true);
    try {
      const currentlyEnabled = Boolean(
        pushStatus?.permission === 'granted' && pushStatus.subscribed
      );

      let resolvedVapidKey = notifCapabilities?.vapidPublicKey || null;
      if (currentlyEnabled) {
        await disableOptionalPush();
        localStorage.removeItem('attendancepro_optional_push');
        setNotifFeedback({ text: t('pushDisabledNote'), isError: false });
      } else {
        const res = await enableOptionalPush(async () => {
          if (resolvedVapidKey) return resolvedVapidKey;
          const caps = await dataService.getNotificationCapabilities();
          setNotifCapabilities(caps);
          resolvedVapidKey = caps?.vapidPublicKey || null;
          return resolvedVapidKey;
        });
        if (res.permission === 'granted') {
          localStorage.setItem('attendancepro_optional_push', 'enabled');
          if (res.subscribedToWebPush) {
            setNotifFeedback({ text: t('pushEnabledNote'), isError: false });
          } else {
            setNotifFeedback({
              text: res.pushError || t('pushResyncNeededNote'),
              isError: true,
            });
          }
        } else {
          setNotifFeedback({
            text: pushStatus?.inIframe ? t('pushIframeBlockedHint') : t('pushPermissionDeniedNote'),
            isError: true,
          });
        }
      }
      const next = await getOptionalPushStatus(resolvedVapidKey);
      setPushStatus(next);
    } catch (err: any) {
      setNotifFeedback({ text: err?.message || t('pushUnsupportedNote'), isError: true });
    } finally {
      setTogglingPush(false);
    }
  };

  const handleSendTestPush = async () => {
    setNotifFeedback(null);
    setSendingTestPush(true);
    try {
      let caps = notifCapabilities;
      if (!caps?.vapidPublicKey) {
        caps = await dataService.getNotificationCapabilities();
        setNotifCapabilities(caps);
      }
      await syncExistingPushSubscription(caps?.vapidPublicKey || null);
      const keys = await getCurrentPushSubscriptionKeys();
      if (!keys) {
        throw new Error(t('pushResyncNeededNote'));
      }
      await dataService.sendTestPushAlert(keys, 5);
      setNotifFeedback({ text: t('testPushSentSuccess'), isError: false });
    } catch (err: any) {
      if (err?.stale && notifCapabilities?.vapidPublicKey) {
        await enableOptionalPush(notifCapabilities.vapidPublicKey).catch(() => {});
      }
      setNotifFeedback({
        text: err?.message || t('testPushFailedError'),
        isError: true,
      });
    } finally {
      setSendingTestPush(false);
    }
  };

  // System resetting state
  const [resetting, setResetting] = useState(false);

  const handleSystemReset = async () => {
    const confirm1 = await showConfirm(
      t('resetConfirm1Body'),
      t('resetConfirm1Title'),
      'error'
    );
    if (!confirm1) return;

    const confirm2 = await showConfirm(
      t('resetConfirm2Body'),
      t('resetConfirm2Title'),
      'error'
    );
    if (!confirm2) return;

    setResetting(true);
    try {
      await dataService.resetAllSystemData();
      await showAlert(t('resetSuccessMsg'), t('success'), 'success');
      window.location.reload();
    } catch (err: any) {
      console.error(err);
      await showAlert(`${t('resetFailMsg')}: ${err.message || err}`, t('error'), 'error');
    } finally {
      setResetting(false);
    }
  };

  // Suggested preset avatars list
  const presetAvatars = [
    `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'User')}&background=random`,
    `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(name || 'User')}`,
    `https://api.dicebear.com/7.x/identicon/svg?seed=${encodeURIComponent(name || 'User')}`,
    `https://api.dicebear.com/7.x/pixel-art/svg?seed=${encodeURIComponent(name || 'User')}`
  ];

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMessage(null);
    
    if (!name.trim()) {
      setProfileMessage({ text: t('fullNameRequiredError'), isError: true });
      return;
    }

    setSavingProfile(true);
    try {
      await dataService.updateOwnProfile(user.id, {
        name,
        department,
        avatar,
        iqamaNumber,
        bankCode,
        ibanNumber
      });
      setProfileMessage({ text: t('profileUpdatedSuccess'), isError: false });
      onRefreshUser();
    } catch (err: any) {
      console.error(err);
      setProfileMessage({ text: err.message || t('profileUpdateFailed'), isError: true });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMessage(null);

    if (!newPassword) {
      setPasswordMessage({ text: t('enterNewPassError'), isError: true });
      return;
    }

    if (newPassword.length < 6) {
      setPasswordMessage({ text: t('passMinLengthError'), isError: true });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordMessage({ text: t('passwordsMismatchError'), isError: true });
      return;
    }

    setSavingPassword(true);
    try {
      await dataService.changeOwnPassword(newPassword);
      setPasswordMessage({ text: t('passUpdatedSuccess'), isError: false });
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      console.error(err);
      setPasswordMessage({ text: err.message || t('passUpdateFailed'), isError: true });
    } finally {
      setSavingPassword(false);
    }
  };

  const handleUpdateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setCompanyMessage(null);

    const newId = companyId.trim().toUpperCase();
    const newName = companyName.trim();

    if (!newId) {
      setCompanyMessage({ text: t('companyIdEmptyError'), isError: true });
      return;
    }
    if (!newName) {
      setCompanyMessage({ text: t('companyNameEmptyError'), isError: true });
      return;
    }

    setSavingCompany(true);
    try {
      await dataService.updateCompanyDetails(user.companyId || '', newId, newName);
      setCompanyMessage({ text: t('companyUpdatedSuccess'), isError: false });
      onRefreshUser();
    } catch (err: any) {
      console.error(err);
      setCompanyMessage({ text: err.message || t('companyUpdateFailed'), isError: true });
    } finally {
      setSavingCompany(false);
    }
  };

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-8 pb-10 text-start">
      {/* HEADER SECTION */}
      <div className="bg-white p-8 rounded-[2.5rem] border border-slate-200/80 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6 animate-fadeIn">
        <div className="text-start">
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">{t('settingsHeader')}</h1>
          <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-1">{t('settingsSub')}</p>
        </div>
        <div className="px-6 py-4 bg-brand-soft/60 rounded-3xl border border-brand/10 flex items-center gap-4 self-start md:self-auto">
          <div className="w-10 h-10 bg-brand rounded-2xl flex items-center justify-center text-white shrink-0">
            <i className="fa-solid fa-building text-lg"></i>
          </div>
          <div className="text-start">
            <p className="text-[9px] font-black text-brand-accent-text uppercase tracking-widest">{t('activeCompany')}</p>
            <p className="text-sm font-black text-slate-800 tracking-tight">{user.company || 'Absar Alomran Co.'}</p>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              {t('companyIdFieldLabel')}{' '}
              <span className="font-black text-brand select-all bg-brand-soft/60 px-1.5 py-0.5 rounded" dir="ltr">{user.companyId || 'ABSAR'}</span>
            </p>
          </div>
        </div>
      </div>

      {/* EDIT GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        
        {/* LEFT AVATAR SELECTION PANEL */}
        <div className="bg-white p-8 rounded-[2.5rem] border border-slate-200/80 shadow-sm space-y-6">
          <div className="flex flex-col items-center text-center space-y-4">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest w-full text-start ms-1">{t('profilePhotoLabel')}</p>
            <div className="relative group">
              <img 
                src={avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'User')}`} 
                className="w-32 h-32 rounded-[2.5rem] object-cover border-4 border-slate-50 shadow-md transition-transform group-hover:scale-105 duration-300"
                alt="Profile avatar" 
                referrerPolicy="no-referrer"
              />
              <div className="absolute inset-0 bg-black/40 rounded-[2.5rem] opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity cursor-pointer duration-300">
                <i className="fa-solid fa-camera text-white text-xl"></i>
              </div>
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-800 tracking-tight">{user.name}</h2>
              <p className="text-[10px] font-black text-brand-accent-text uppercase tracking-widest mt-0.5">{user.role === 'admin' ? t('admin') : t('employee')}</p>
              <p className="text-xs font-bold font-mono text-slate-400 mt-1 select-all" dir="ltr">{user.email}</p>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5 space-y-3">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest text-start ms-1">{t('selectPresetAvatar')}</p>
            <div className="grid grid-cols-4 gap-3">
              {presetAvatars.map((url, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setAvatar(url)}
                  className={`relative p-1 rounded-2xl border transition-all duration-300 hover:scale-110 overflow-hidden ${
                    avatar === url ? 'border-brand bg-brand-soft/50 shadow-md shadow-brand/10' : 'border-slate-100 hover:border-slate-200 bg-slate-50'
                  }`}
                >
                  <img src={url} className="w-full h-10 rounded-xl object-contain" alt={`preset-${i}`} referrerPolicy="no-referrer" />
                  {avatar === url && (
                    <div className="absolute top-0 end-0 w-3.5 h-3.5 bg-brand text-white flex items-center justify-center rounded-es-lg text-[7px]">
                      <i className="fa-solid fa-check"></i>
                    </div>
                  )}
                </button>
              ))}
            </div>

            <div className="pt-3">
              <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('customPhotoUrl')}</label>
              <input 
                type="url" 
                dir="ltr"
                placeholder="https://example.com/avatar.jpg"
                value={avatar.startsWith('http') && !presetAvatars.includes(avatar) ? avatar : ''}
                onChange={(e) => setAvatar(e.target.value)}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-xs focus:ring-2 focus:ring-brand/25 outline-none transition-all text-slate-700 text-start"
              />
            </div>
          </div>
        </div>

        {/* RIGHT EDIT SECTIONS COLUMN */}
        <div className="lg:col-span-2 space-y-8">
          
          {/* PROFILE FORM */}
          <form onSubmit={handleUpdateProfile} className="bg-white p-8 rounded-[2.5rem] border border-slate-200/80 shadow-sm space-y-6 text-start">
            <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-3">
              <i className="fa-solid fa-circle-user text-brand"></i>
              <span>{t('personalInfoTitle')}</span>
            </h2>

            {profileMessage && (
              <div className={`p-4 rounded-2xl border text-xs font-bold flex items-center gap-3 animate-fadeIn ${
                profileMessage.isError ? 'bg-rose-50 border-rose-100 text-rose-600' : 'bg-emerald-50 border-emerald-100 text-emerald-600'
              }`}>
                <i className={`fa-solid ${profileMessage.isError ? 'fa-circle-exclamation' : 'fa-circle-check'} text-base shrink-0`}></i>
                <span>{profileMessage.text}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('fullNameLabel')}</label>
                <input 
                  type="text" 
                  value={name} 
                  onChange={(e) => setName(e.target.value)} 
                  className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold focus:ring-2 focus:ring-brand/25 outline-none transition-all text-slate-700 text-start" 
                />
              </div>
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('deptLabel')}</label>
                <input 
                  type="text" 
                  value={department} 
                  readOnly 
                  disabled 
                  className="w-full px-5 py-3.5 bg-slate-100 border border-slate-200 rounded-2xl font-bold text-slate-500 cursor-not-allowed outline-none select-none text-start" 
                />
              </div>
            </div>

            {/* Banking & Payroll details */}
            <div className="border-t border-slate-100 pt-6 space-y-4">
              <h3 className="text-[10px] font-black text-emerald-600 uppercase tracking-widest flex items-center gap-2">
                <i className="fa-solid fa-building-columns"></i>
                <span>{t('bankingPayrollDetails')}</span>
              </h3>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('iqamaLabel')}</label>
                  <input
                    type="text"
                    dir="ltr"
                    maxLength={10}
                    value={iqamaNumber}
                    onChange={(e) => setIqamaNumber(e.target.value.replace(/\D/g, ''))}
                    placeholder="1023456789"
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-mono font-bold focus:ring-2 focus:ring-emerald-500 outline-none transition-all text-start"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('bankCodeLabel')}</label>
                  <select
                    value={bankCode}
                    onChange={(e) => setBankCode(e.target.value)}
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold outline-none cursor-pointer focus:ring-2 focus:ring-emerald-500 transition-all text-slate-700"
                  >
                    <option value="">{t('selectBank')}</option>
                    <option value="RJHI">Al Rajhi Bank (RJHI)</option>
                    <option value="SNB">Saudi National Bank (SNB)</option>
                    <option value="INMA">Alinma Bank (INMA)</option>
                    <option value="RIBL">Riyad Bank (RIBL)</option>
                    <option value="ALBI">Bank Albilad (ALBI)</option>
                    <option value="ANB">Arab National Bank (ANB)</option>
                    <option value="BSF">Banque Saudi Fransi (BSF)</option>
                    <option value="SAB">SAB / Alawwal (SAB)</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('ibanLabel')}</label>
                  <input
                    type="text"
                    dir="ltr"
                    maxLength={24}
                    value={ibanNumber}
                    onChange={(e) => setIbanNumber(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    placeholder="SA1234567890123456789012"
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-mono font-bold focus:ring-2 focus:ring-emerald-500 outline-none transition-all text-start"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end border-t border-slate-100 pt-5">
              <button
                type="submit"
                disabled={savingProfile}
                className="px-8 py-3.5 bg-brand text-white font-black text-xs uppercase tracking-widest rounded-2xl hover:bg-brand-hover transition-all shadow-xl shadow-brand/10 disabled:opacity-50 flex items-center gap-2"
              >
                {savingProfile ? (
                  <>
                    <i className="fa-solid fa-circle-notch fa-spin"></i>
                    <span>{t('loading')}</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-circle-check"></i>
                    <span>{t('saveProfileBtn')}</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* COMPANY SETTINGS FORM (Admin Only) */}
          {user.role === 'admin' && (
            <form onSubmit={handleUpdateCompany} className="bg-white p-8 rounded-[2.5rem] border border-slate-200/80 shadow-sm space-y-6 animate-fadeIn text-start">
              <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-3">
                <i className="fa-solid fa-building text-brand"></i>
                <span>{t('companyProfileTitle')}</span>
              </h2>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest -mt-4 ms-1 text-start">
                {t('companyProfileSub')}
              </p>

              {companyMessage && (
                <div className={`p-4 rounded-2xl border text-xs font-bold flex items-center gap-3 animate-fadeIn ${
                  companyMessage.isError ? 'bg-rose-50 border-rose-100 text-rose-600' : 'bg-emerald-50 border-emerald-100 text-emerald-600'
                }`}>
                  <i className={`fa-solid ${companyMessage.isError ? 'fa-circle-exclamation' : 'fa-circle-check'} text-base shrink-0`}></i>
                  <span>{companyMessage.text}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('companyDisplayName')}</label>
                  <input 
                    type="text" 
                    value={companyName} 
                    onChange={(e) => setCompanyName(e.target.value)} 
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold focus:ring-2 focus:ring-brand/25 outline-none transition-all text-slate-700 text-start" 
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('companyRegId')}</label>
                  <input 
                    type="text" 
                    dir="ltr"
                    value={companyId} 
                    onChange={(e) => setCompanyId(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} 
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold font-mono focus:ring-2 focus:ring-brand/25 outline-none transition-all text-slate-700 text-start" 
                  />
                  <p className="text-[9px] text-slate-400 mt-1.5 ms-1 leading-relaxed text-start">
                    <span className="font-bold text-amber-500">{t('warning')}:</span> {t('companyWarning')}
                  </p>
                </div>
              </div>

              <div className="flex justify-end border-t border-slate-100 pt-5">
                <button
                  type="submit"
                  disabled={savingCompany}
                  className="px-8 py-3.5 bg-brand text-white font-black text-xs uppercase tracking-widest rounded-2xl hover:bg-brand-hover transition-all shadow-xl shadow-brand/10 disabled:opacity-50 flex items-center gap-2"
                >
                  {savingCompany ? (
                    <>
                      <i className="fa-solid fa-circle-notch fa-spin"></i>
                      <span>{t('savingCompany')}</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-floppy-disk"></i>
                      <span>{t('saveCompanyBtn')}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* MULTI-COMPANY MANAGER (Admin Only) */}
          {user.role === 'admin' && (
            <div className="bg-white p-8 rounded-[2.5rem] border border-slate-200/80 shadow-sm space-y-6 animate-fadeIn text-start">
              <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-3">
                <i className="fa-solid fa-arrows-spin text-emerald-600"></i>
                <span>{t('multiCompanyTitle')}</span>
              </h2>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest -mt-4 ms-1 text-start">
                {t('multiCompanySub')}
              </p>

              {/* Company list / Context switch */}
              <div className="space-y-3">
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 ms-1 text-start">{t('linkedCompanies')}</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Active Company */}
                  <div className="p-4 bg-emerald-50/60 border border-emerald-100/80 rounded-2xl flex items-center justify-between gap-3">
                    <div className="text-start min-w-0">
                      <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 bg-emerald-100 text-emerald-700 text-[8px] font-black rounded uppercase tracking-widest mb-1 animate-badgeIn">
                        <span className="status-dot-live w-1.5 h-1.5 text-emerald-500" aria-hidden="true"></span>
                        {t('activeContext')}
                      </span>
                      <p className="font-bold text-xs text-slate-800 truncate">{user.company || 'Main Company'}</p>
                      <p className="text-[10px] font-mono font-bold text-slate-400 mt-0.5" dir="ltr">{user.companyId}</p>
                    </div>
                    <span className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
                      <i className="fa-solid fa-check"></i>
                    </span>
                  </div>

                  {/* Linked inactive companies */}
                  {(user.allowedCompanies || []).filter(cid => cid !== user.companyId).map(cid => (
                    <div
                      key={cid}
                      className="p-4 bg-slate-50/80 hover:bg-slate-100/80 border border-slate-200/50 hover:border-slate-300 rounded-2xl flex items-center justify-between gap-3 group transition-all"
                    >
                      <button
                        type="button"
                        onClick={() => handleSwitchCompanyContext(cid)}
                        className="flex-1 text-start outline-none min-w-0"
                      >
                        <span className="inline-flex px-1.5 py-0.5 bg-slate-200 text-slate-600 text-[8px] font-black rounded uppercase tracking-widest mb-1">{t('clickToSwitch')}</span>
                        <p className="font-bold text-xs text-slate-800 font-mono truncate">{cid}</p>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSwitchCompanyContext(cid)}
                          title={t('clickToSwitch')}
                          className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-brand-soft flex items-center justify-center text-slate-400 hover:text-brand transition-all"
                        >
                          <i className="fa-solid fa-right-left text-xs"></i>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUnlinkCompany(cid)}
                          title={t('unlinkBtn')}
                          className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-rose-50 flex items-center justify-center text-slate-400 hover:text-rose-600 transition-all"
                        >
                          <i className="fa-solid fa-link-slash text-xs"></i>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Form to link a new company */}
              <form onSubmit={handleLinkCompany} className="border-t border-slate-100 pt-6 space-y-4">
                <h3 className="text-[10px] font-black text-brand uppercase tracking-widest flex items-center gap-2">
                  <i className="fa-solid fa-circle-plus"></i>
                  <span>{t('linkAnotherCompany')}</span>
                </h3>

                {linkMessage && (
                  <div className={`p-4 rounded-2xl border text-xs font-bold flex items-center gap-3 animate-fadeIn ${
                    linkMessage.isError ? 'bg-rose-50 border-rose-100 text-rose-600' : 'bg-emerald-50 border-emerald-100 text-emerald-600'
                  }`}>
                    <i className={`fa-solid ${linkMessage.isError ? 'fa-circle-exclamation' : 'fa-circle-check'} text-base shrink-0`}></i>
                    <span>{linkMessage.text}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('companyIdFieldLinkLabel')}</label>
                    <input
                      type="text"
                      dir="ltr"
                      placeholder="COMPANY2"
                      value={linkCompanyId}
                      onChange={(e) => setLinkCompanyId(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                      className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold font-mono text-xs focus:ring-2 focus:ring-brand/25 outline-none transition-all text-slate-700 text-start"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={linkingCompany || !linkCompanyId.trim()}
                    className="w-full px-6 py-3.5 bg-brand text-white font-black text-xs uppercase tracking-widest rounded-2xl hover:bg-brand-hover transition-all shadow-xl shadow-brand/10 disabled:opacity-40 flex items-center justify-center gap-2"
                  >
                    {linkingCompany ? (
                      <>
                        <i className="fa-solid fa-circle-notch fa-spin"></i>
                        <span>{t('linking')}</span>
                      </>
                    ) : (
                      <>
                        <i className="fa-solid fa-link"></i>
                        <span>{t('linkBtn')}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* NOTIFICATIONS & ALERT PREFERENCES */}
          <div className="bg-white p-8 rounded-[2.5rem] border border-slate-200/80 shadow-sm space-y-6 animate-fadeIn text-start">
            <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-3">
              <i className="fa-solid fa-bell text-brand"></i>
              <span>{t('notificationSettingsTitle')}</span>
            </h2>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest -mt-4 ms-1 text-start">
              {t('notificationSettingsSub')}
            </p>

            {notifFeedback && (
              <div
                className={`p-4 rounded-2xl border text-xs font-bold flex items-center gap-3 animate-fadeIn ${
                  notifFeedback.isError
                    ? 'bg-rose-50 border-rose-100 text-rose-600'
                    : 'bg-emerald-50 border-emerald-100 text-emerald-600'
                }`}
              >
                <i
                  className={`fa-solid ${
                    notifFeedback.isError ? 'fa-circle-exclamation' : 'fa-circle-check'
                  } text-base shrink-0`}
                ></i>
                <span>{notifFeedback.text}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Primary Email Alerts Card */}
              <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900 flex items-center gap-2">
                      <i className="fa-solid fa-envelope text-brand"></i>
                      <span>{t('emailPrimaryTitle')}</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold animate-badgeIn ${
                        notifCapabilities?.emailConfigured
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {!loadingNotifs && notifCapabilities?.emailConfigured && (
                        <span className="status-dot-live w-1.5 h-1.5 text-emerald-500" aria-hidden="true"></span>
                      )}
                      {loadingNotifs
                        ? '...'
                        : notifCapabilities?.emailConfigured
                          ? t('active')
                          : t('emailSetupPendingShort')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{t('emailPrimaryDesc')}</p>
                </div>
                <button
                  type="button"
                  onClick={handleSendTestEmail}
                  disabled={sendingTestEmail || loadingNotifs}
                  className="h-9 px-4 bg-brand text-white rounded-xl font-bold text-xs hover:bg-brand-hover transition-all disabled:opacity-50 inline-flex items-center justify-center gap-2 self-start"
                >
                  <i className={`fa-solid ${sendingTestEmail ? 'fa-circle-notch fa-spin' : 'fa-paper-plane'}`}></i>
                  <span>{t('sendTestEmailBtn')}</span>
                </button>
              </div>

              {/* Optional Browser Push Card */}
              <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900 flex items-center gap-2">
                      <i className="fa-solid fa-mobile-screen-button text-slate-700"></i>
                      <span>{t('optionalPushTitle')}</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold animate-badgeIn ${
                        pushStatus?.permission === 'granted' && pushStatus.subscribed
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {!loadingNotifs && pushStatus?.permission === 'granted' && pushStatus.subscribed && (
                        <span className="status-dot-live w-1.5 h-1.5 text-emerald-500" aria-hidden="true"></span>
                      )}
                      {loadingNotifs
                        ? '...'
                        : pushStatus?.permission === 'granted' && pushStatus.subscribed
                          ? t('active')
                          : t('optionalLabel')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{t('optionalPushDesc')}</p>
                  {pushStatus?.iosNeedsInstall && (
                    <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                      {t('pushIosInstallHint')}
                    </p>
                  )}
                  {!pushStatus?.iosNeedsInstall &&
                    pushStatus?.permission === 'granted' &&
                    !pushStatus.subscribed &&
                    pushStatus?.pushApiSupported && (
                      <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                        {t('pushResyncNeededNote')}
                      </p>
                    )}
                  {user.role === 'admin' &&
                    notifCapabilities &&
                    notifCapabilities.pushPersistent === false &&
                    pushStatus?.subscribed && (
                      <p className="text-[11px] font-medium text-slate-500">
                        {t('pushTempKeysNote')}
                      </p>
                    )}
                </div>
                {pushStatus?.supported === false ? (
                  <p className="text-[11px] font-semibold text-slate-500">{t('pushUnsupportedNote')}</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleOptionalPush}
                      disabled={togglingPush || loadingNotifs || sendingTestPush}
                      className={`h-9 px-4 rounded-xl font-bold text-xs border transition-all disabled:opacity-50 inline-flex items-center justify-center gap-2 ${
                        pushStatus?.permission === 'granted' && pushStatus.subscribed
                          ? 'bg-white border-rose-200 text-rose-600 hover:bg-rose-50'
                          : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
                      }`}
                    >
                      <i className="fa-solid fa-bell"></i>
                      <span>
                        {pushStatus?.permission === 'granted' && pushStatus.subscribed
                          ? t('disablePushBtn')
                          : t('enablePushBtn')}
                      </span>
                    </button>

                    {pushStatus?.permission === 'granted' && pushStatus.subscribed && (
                      <button
                        type="button"
                        onClick={handleSendTestPush}
                        disabled={sendingTestPush || togglingPush || loadingNotifs}
                        className="h-9 px-4 rounded-xl font-bold text-xs bg-brand text-white hover:bg-brand-hover transition-all disabled:opacity-50 inline-flex items-center justify-center gap-2"
                      >
                        <i className={`fa-solid ${sendingTestPush ? 'fa-circle-notch fa-spin' : 'fa-paper-plane'}`}></i>
                        <span>{sendingTestPush ? t('testingPushBtn') : t('sendTestPushBtn')}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* PASSWORD RESET FORM */}
          <form onSubmit={handleUpdatePassword} className="bg-white p-8 rounded-[2.5rem] border border-slate-200/80 shadow-sm space-y-6 text-start">
            <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-3">
              <i className="fa-solid fa-shield-halved text-rose-500"></i>
              <span>{t('passResetTitle')}</span>
            </h2>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest -mt-4 ms-1 text-start">{t('passResetSub')}</p>

            {passwordMessage && (
              <div className={`p-4 rounded-2xl border text-xs font-bold flex items-center gap-3 animate-fadeIn ${
                passwordMessage.isError ? 'bg-rose-50 border-rose-100 text-rose-600' : 'bg-emerald-50 border-emerald-100 text-emerald-600'
              }`}>
                <i className={`fa-solid ${passwordMessage.isError ? 'fa-circle-exclamation' : 'fa-circle-check'} text-base shrink-0`}></i>
                <span>{passwordMessage.text}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('newPassLabel')}</label>
                <input 
                  type="password" 
                  placeholder={t('min6CharsHint')}
                  value={newPassword} 
                  onChange={(e) => setNewPassword(e.target.value)} 
                  className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold focus:ring-2 focus:ring-rose-500 outline-none transition-all text-start" 
                />
              </div>
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ms-1 text-start">{t('confirmPassLabel')}</label>
                <input 
                  type="password" 
                  placeholder={t('repeatPasswordHint')}
                  value={confirmPassword} 
                  onChange={(e) => setConfirmPassword(e.target.value)} 
                  className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-bold focus:ring-2 focus:ring-rose-500 outline-none transition-all text-start" 
                />
              </div>
            </div>

            <div className="flex justify-end border-t border-slate-100 pt-5">
              <button
                type="submit"
                disabled={savingPassword}
                className="px-8 py-3.5 bg-rose-500 text-white font-black text-xs uppercase tracking-widest rounded-2xl hover:bg-rose-600 transition-all shadow-xl shadow-rose-100 disabled:opacity-50 flex items-center gap-2"
              >
                {savingPassword ? (
                  <>
                    <i className="fa-solid fa-circle-notch fa-spin"></i>
                    <span>{t('savingPass')}</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-key"></i>
                    <span>{t('savePassBtn')}</span>
                  </>
                )}
              </button>
            </div>
          </form>

        </div>

      </div>

      {/* PAYROLL POLICY QUICK LINK (Admin Only) */}
      {user.role === 'admin' && (
        <div className="mt-8 p-6 bg-white border border-slate-200 rounded-[2rem] flex flex-col md:flex-row md:items-center justify-between gap-4 text-start shadow-sm">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-soft text-brand flex items-center justify-center shrink-0">
              <i className="fa-solid fa-scale-balanced"></i>
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900">
                {isRtl ? 'إعدادات سياسة الرواتب' : 'Payroll Policy Settings'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isRtl
                  ? 'اضبط دورة الرواتب، أيام العمل، قاسم الساعة واليوم، الغياب، والعمل الإضافي لكل شركة بشكل مستقل.'
                  : 'Configure payroll cycle, working days, hourly/daily rate divisors, absence rules, and overtime per company.'}
              </p>
            </div>
          </div>
          <a
            href="#/admin/payroll-settings"
            className="px-5 py-2.5 bg-brand text-white text-xs font-black rounded-xl hover:bg-brand-hover transition-all whitespace-nowrap self-start md:self-auto inline-flex items-center gap-2"
          >
            <i className="fa-solid fa-sliders"></i>
            <span>{isRtl ? 'فتح سياسة الرواتب' : 'Open Payroll Policy'}</span>
          </a>
        </div>
      )}

      {/* DANGER ZONE (Admin Only) */}
      {user.role === 'admin' && (
        <div className="mt-8 p-8 bg-rose-50/40 border border-rose-100 rounded-[2.5rem] space-y-6 text-start">
          <div>
            <h2 className="text-xl font-black text-rose-950 tracking-tight flex items-center gap-2">
              <i className="fa-solid fa-triangle-exclamation text-rose-600"></i>
              <span>{t('dangerZoneTitle')}</span>
            </h2>
            <p className="text-rose-700/80 text-xs font-semibold mt-1 text-start">
              {t('dangerZoneSub')}
            </p>
          </div>

          <div className="flex flex-col md:flex-row md:items-center justify-between p-6 bg-white border border-rose-100 rounded-2xl gap-4 shadow-sm">
            <div className="space-y-1 text-start">
              <h3 className="font-bold text-slate-950 text-sm">{t('resetSystemTitle')}</h3>
              <p className="text-slate-500 text-xs max-w-xl leading-relaxed">
                {t('resetSystemSub')}
              </p>
            </div>
            <button
              onClick={handleSystemReset}
              disabled={resetting}
              className="px-6 py-3 bg-rose-600 hover:bg-rose-700 text-white font-black text-xs uppercase tracking-widest rounded-xl shadow-lg shadow-rose-100 transition-all flex-shrink-0 disabled:opacity-50"
            >
              {resetting ? (
                <span className="flex items-center gap-2">
                  <i className="fa-solid fa-circle-notch fa-spin"></i>
                  <span>{t('resettingText')}</span>
                </span>
              ) : (
                t('resetDbBtn')
              )}
            </button>
          </div>
        </div>
      )}

    </div>
  );
};

export default Settings;
