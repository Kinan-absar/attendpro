
import React, { useEffect, useMemo, useState } from 'react';
import Linkify from './Linkify';
import { AttendanceRecord, User, Project, Broadcast, EmployeeRequest, MaterialRequest } from '../types';
import { dataService } from '../services/dataService';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import * as ReactRouterDOM from 'react-router-dom';
import { RouteTrack } from './requests/RouteMotion';
import { SitePanel } from './world/SitePanel';
import { clock } from './world/sky';
import { hasWorkplaceFeatures } from '../utils/companyAccess';
import { MorningCard } from './workplace/MorningCard';
import { ShiftNudge } from './workplace/ShiftNudge';
import { SetupCard } from './workplace/SetupCard';
import { isDemo } from '../utils/demo';

const { Link } = ReactRouterDOM as any;

interface Props {
  user: User;
  history: AttendanceRecord[];
  onAction: () => Promise<void> | void;
  onRefreshUser?: () => void;
}

const Dashboard: React.FC<Props> = ({ user, history, onAction, onRefreshUser }) => {
  const { t, isRtl } = useLanguage();
  const { showAlert } = useDialog();
  const [processing, setProcessing] = useState(false);
  const [now, setNow] = useState(new Date());
  const [userProject, setUserProject] = useState<Project | null>(null);
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  const [userLocation, setUserLocation] = useState<GeolocationCoordinates | null>(null);
  const [locationErrorKey, setLocationErrorKey] = useState<'geolocationNotSupported' | 'locationAccessRequired' | null>(null);
  const [loading, setLoading] = useState(true);
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      
      dataService.getActiveBroadcasts().then(setBroadcasts).catch(e => console.error("Broadcasts load error:", e));

      try {
        const assigned = await dataService.getProjects(user.id);
        
        if (user.role === 'admin') {
          const all = await dataService.getProjects();
          setAllProjects(all);
          setUserProject(assigned.length > 0 ? assigned[0] : null);
        } else {
          setUserProject(assigned[0] || null);
        }
      } catch (err) {
        console.error("Projects load error:", err);
      } finally {
        setLoading(false);
      }
    };
    
    fetchData();
  }, [user.id, user.role]);

  useEffect(() => {
    if (!navigator.geolocation) {
      setLocationErrorKey('geolocationNotSupported');
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => { setUserLocation(pos.coords); setLocationErrorKey(null); },
      () => setLocationErrorKey('locationAccessRequired'),
      { enableHighAccuracy: true }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371e3;
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;
    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  };

  const currentDistance = useMemo(() => {
    if (!userLocation || !userProject?.geofence?.enabled) return null;
    return calculateDistance(userLocation.latitude, userLocation.longitude, userProject.geofence.lat, userProject.geofence.lng);
  }, [userLocation, userProject]);

  const isInsideZone = useMemo(() => {
    if (!userProject?.geofence?.enabled) return true;
    if (currentDistance === null) return false;
    // Add a 15-meter buffer to account for GPS jitter/accuracy
    const buffer = 15;
    return currentDistance <= (userProject.geofence.radius + buffer);
  }, [currentDistance, userProject]);

  const activeRecord = useMemo(() => {
    const record = history.find(r => r.checkIn && !r.checkOut);
    if (!record) return null;

    const checkInTime = new Date(record.checkIn).getTime();
    const diffHours = (now.getTime() - checkInTime) / 3600000;

    // Allow the record to stay active for up to 24 hours regardless of midnight crossing.
    // This supports night shifts.
    if (diffHours > 24) {
       return null; 
    }
    
    return record;
  }, [history, now]);

  const handleToggle = async () => {
    if (processing) return;

    if (!activeRecord && !isInsideZone && userProject?.geofence?.enabled) {
      await showAlert(t('geofenceError'), t('warning'), 'warning');
      return;
    }

    setProcessing(true);
    try {
      const loc = userLocation ? { lat: userLocation.latitude, lng: userLocation.longitude, accuracy: userLocation.accuracy } : undefined;
      
      if (activeRecord) {
        await dataService.checkOut(activeRecord.id, loc, !isInsideZone);
      } else {
        if (!userProject) {
            setProcessing(false);
            await showAlert(t('selectWorksiteError'), t('warning'), 'warning');
            return;
        }
        await dataService.checkIn(user, loc, userProject.id);
      }
      await onAction();
    } catch (err: any) {
      console.error("Action Error:", err);
      await showAlert(t('shiftActionFailed') + (err.message || ""), t('error'), 'error');
    } finally {
      setProcessing(false);
    }
  };

  const activeMs = activeRecord ? now.getTime() - new Date(activeRecord.checkIn).getTime() : 0;
  const safeActiveMs = activeMs < 0 || activeMs > 86400000 ? 0 : activeMs;
  const hours = Math.floor(safeActiveMs / 3600000);
  const minutes = Math.floor((safeActiveMs % 3600000) / 60000);

  const displayTime = activeRecord ? new Date(activeRecord.checkIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : t('shiftInactive');

  const clockHours = hours.toString().padStart(2, '0');
  const clockMinutes = minutes.toString().padStart(2, '0');
  const geofenceOn = Boolean(userProject?.geofence?.enabled);
  const clockInBlocked = !activeRecord && (!userProject || (!isInsideZone && geofenceOn));
  const hour = now.getHours() + now.getMinutes() / 60;
  const isAdmin = user.role === 'admin';
  const L = (en: string, ar: string) => (isRtl ? ar : en);
  const firstName = (user?.name || '').split(' ')[0];

  // Requests on their way, and who is on site (admins)
  const [requests, setRequests] = useState<(EmployeeRequest | MaterialRequest)[]>([]);
  const [onSite, setOnSite] = useState<AttendanceRecord[]>([]);
  useEffect(() => {
    let gone = false;
    Promise.all([dataService.getEmployeeRequests(), dataService.getMaterialRequests()])
      .then(([a, b]) => { if (!gone) setRequests([...a, ...b].filter((r) => r.status === 'pending').sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime())); })
      .catch((e) => console.error('Requests load error:', e));
    if (isAdmin) {
      dataService.getAttendanceForToday()
        .then((all) => { if (!gone) setOnSite(all.filter((r) => !r.checkOut && Date.now() - new Date(r.checkIn).getTime() < 86400000)); })
        .catch((e) => console.error('Attendance load error:', e));
    }
    return () => { gone = true; };
  }, [isAdmin, activeRecord?.id]);

  const people = isAdmin ? onSite.length : activeRecord ? 1 : 0;

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-10 pb-12 text-start">
      <SitePanel
        digits={activeRecord ? `${clockHours}:${clockMinutes}` : clock(hour)}
        hour={hour}
        people={people}
        zone={isInsideZone ? 1 : 0.25}
        pulseKey={activeRecord?.id || 'off'}
        wide={{ az: 0.32, el: 0.32, dist: 55, x: 0, y: 3.8, z: 0, ox: 0.17, oy: -0.1 }}
        tall={{ az: 0.32, el: 0.36, dist: 92, x: 0, y: 3.4, z: 0, ox: 0, oy: 0.1 }}
      >
        <div className="relative w-full flex flex-col justify-end p-5 md:p-9">
          <div className="copy md:!w-[30rem]">
            <h1 className="disp !text-4xl md:!text-6xl">
              {activeRecord ? t('shiftActive') : `${t('hello')}, ${firstName}`}
            </h1>
            <p className="!mt-3 !text-base">
              {activeRecord ? `${t('clockedInTime')} ${displayTime}. ` : ''}
              {userProject ? (isInsideZone ? t('insideSiteZone') : t('outsideSiteZone')) : !loading ? t('dbNoWorksiteSelected') : ''}
              {currentDistance !== null && !isInsideZone ? ` (${Math.round(currentDistance)} m)` : ''}
            </p>
            <div className="row !mt-5">
              <button
                type="button"
                data-tour="clock"
                onClick={handleToggle}
                disabled={processing || clockInBlocked}
                aria-busy={processing}
                className={`pill !min-h-[4rem] !px-10 !text-xl ${activeRecord ? '' : 'teal'}`}
              >
                {processing ? <i className="fa-solid fa-circle-notch fa-spin" aria-hidden="true" /> : (activeRecord ? t('clockOutBtn') : t('clockInBtn'))}
              </button>
              {isAdmin && allProjects.length > 0 ? (
                <select
                  value={userProject?.id || ''}
                  onChange={(e) => setUserProject(allProjects.find(p => p.id === e.target.value) || null)}
                  aria-label={t('dbSelectMonitoringSite')}
                  className="min-h-[4rem] px-6 bg-white text-slate-900 rounded-full text-base font-medium cursor-pointer max-w-full"
                >
                  <option value="">{t('dbSelectMonitoringSite')}</option>
                  {allProjects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              ) : userProject && <span className="text-lg font-semibold">{userProject.name}</span>}
            </div>
          </div>
        </div>
      </SitePanel>

      {locationErrorKey && (
        <div role="alert" className="px-5 py-4 bg-amber-50 rounded-2xl text-amber-900 text-base">{t(locationErrorKey)}</div>
      )}

      {hasWorkplaceFeatures(user.companyId) && !isDemo && <div className="empty:hidden"><SetupCard user={user} onRefreshUser={onRefreshUser} /></div>}

      {hasWorkplaceFeatures(user.companyId) && (isAdmin ? <MorningCard user={user} /> : <div className="empty:hidden"><ShiftNudge user={user} active={activeRecord} /></div>)}

      {broadcasts.map(b => (
        <article key={b.id} className={`rounded-3xl px-6 md:px-9 py-6 ${b.type === 'urgent' ? 'bg-rose-700 text-white' : b.type === 'warning' ? 'bg-amber-200 text-slate-900' : 'bg-brand-soft text-slate-900'}`}>
          <h2 className="text-xl md:text-2xl font-semibold">{b.title}</h2>
          <Linkify text={b.message} className="text-base leading-relaxed mt-1 block" />
        </article>
      ))}

      <div className={`grid grid-cols-1 gap-10 ${isAdmin ? 'lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]' : ''}`}>
        <section>
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-2xl md:text-3xl font-semibold text-brand">{L('On their way up', 'في طريقها للاعتماد')}</h2>
            <Link to="/requests" className="font-medium text-brand-accent-text underline underline-offset-4">{L('All requests', 'كل الطلبات')}</Link>
          </div>
          {requests.length === 0 ? (
            <p className="mt-5 text-base text-slate-600">{L('Nothing is waiting. New requests show up here with every signature they still need.', 'لا توجد طلبات معلّقة. ستظهر الطلبات الجديدة هنا مع كل توقيع متبقٍ.')}</p>
          ) : (
            <ul className="mt-5 space-y-3">
              {requests.slice(0, 5).map((r, i) => (
                <li key={r.id} className="rq-row" style={{ '--i': i } as React.CSSProperties}>
                  <Link to="/requests" className="block bg-white rounded-2xl p-5 hover:bg-brand-soft transition-colors">
                    <span className="flex items-baseline justify-between gap-4">
                      <span className="text-lg font-semibold text-slate-900 truncate">{r.title}</span>
                      <span className="text-sm text-slate-500 shrink-0">{r.requesterName}</span>
                    </span>
                    <span className="block mt-3"><RouteTrack steps={r.steps} status={r.status} /></span>
                    <span className="block mt-2 text-sm text-slate-600">{L('With', 'لدى')} {r.currentStepTitle || r.steps[r.currentStepIndex]?.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {isAdmin && (
          <section>
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-2xl md:text-3xl font-semibold text-brand">{L(`${onSite.length} at work now`, `${onSite.length} على رأس العمل`)}</h2>
              <Link to="/admin/active" className="font-medium text-brand-accent-text underline underline-offset-4">{L('See everyone', 'عرض الجميع')}</Link>
            </div>
            {onSite.length === 0 ? (
              <p className="mt-5 text-base text-slate-600">{L('Nobody is clocked in yet.', 'لم يسجل أحد حضوره بعد.')}</p>
            ) : (
              <ul className="mt-5 divide-y divide-slate-200">
                {onSite.slice(0, 7).map((r) => (
                  <li key={r.id} className="py-3.5 flex items-baseline justify-between gap-4 text-base">
                    <span className="min-w-0"><span className="font-medium text-slate-900">{r.userName}</span> <span className="text-slate-500">{allProjects.find((p) => p.id === r.projectId)?.name}</span></span>
                    <span className="tabular-nums text-slate-700 shrink-0" dir="ltr">{new Date(r.checkIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <details className="text-base text-slate-600">
        <summary className="font-medium text-brand underline underline-offset-4">{t('policyTitle')}</summary>
        <ul className="mt-3 space-y-1.5"><li>{t('policyRule1')}</li><li>{t('policyRule2')}</li><li>{t('policyRule3')}</li></ul>
      </details>
    </div>
  );
};

export default Dashboard;
