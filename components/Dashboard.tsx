
import React, { useEffect, useMemo, useState } from 'react';
import Linkify from './Linkify';
import { AttendanceRecord, User, Project, Broadcast } from '../types';
import { dataService } from '../services/dataService';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';

interface Props {
  user: User;
  history: AttendanceRecord[];
  onAction: () => Promise<void> | void;
}

const Dashboard: React.FC<Props> = ({ user, history, onAction }) => {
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

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-8 animate-fadeIn pb-12 text-start">
      <div className="flex flex-col md:flex-row justify-between gap-4">
        <div className="text-start">
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">
            {activeRecord ? t('shiftActive') : `${t('hello')}, ${(user?.name || '').split(' ')[0]}!`}
          </h1>
          <p className="text-slate-500">{t('dbSub')}</p>
        </div>

        <div className="flex flex-col md:items-end gap-2">
          {user.role === 'admin' && allProjects.length > 0 && (
            <select 
              value={userProject?.id || ''} 
              onChange={(e) => setUserProject(allProjects.find(p => p.id === e.target.value) || null)}
              className="px-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-black uppercase tracking-wider text-slate-600 outline-none shadow-sm cursor-pointer"
            >
              <option key="default" value="">{t('dbSelectMonitoringSite')}</option>
              {allProjects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <div className="bg-white px-6 py-4 rounded-3xl border flex items-center gap-4 shadow-sm">
            <div className="text-end">
              <p className="font-black text-slate-900 tabular-nums" dir="ltr">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</p>
            </div>
            <div className="w-10 h-10 rounded-2xl bg-brand flex items-center justify-center text-brand-accent-light shrink-0"><i className="fa-solid fa-clock" /></div>
          </div>
        </div>
      </div>

      {locationErrorKey && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-3 text-amber-800 text-xs font-bold">
          <i className="fa-solid fa-location-crosshairs text-amber-600"></i>
          <span>{t(locationErrorKey)}</span>
        </div>
      )}

      {broadcasts.length > 0 && (
        <div className="space-y-3">
          {broadcasts.map(b => (
            <div key={b.id} className={`p-5 rounded-3xl border flex items-start gap-4 transition-all animate-fadeIn ${
              b.type === 'urgent' ? 'bg-rose-50 border-rose-100 text-rose-800' :
              b.type === 'warning' ? 'bg-amber-50 border-amber-100 text-amber-800' :
              'bg-brand-soft border-brand/15 text-brand'
            }`}>
              <div className={`mt-1 w-10 h-10 rounded-2xl flex items-center justify-center flex-shrink-0 ${
                b.type === 'urgent' ? 'bg-rose-500 text-white shadow-lg animate-statusPulse' :
                b.type === 'warning' ? 'bg-amber-500 text-white shadow-lg' :
                'bg-brand text-white shadow-lg'
              }`}>
                <i className={`fa-solid ${b.type === 'urgent' ? 'fa-triangle-exclamation' : b.type === 'warning' ? 'fa-circle-info' : 'fa-bullhorn'}`}></i>
              </div>
              <div className="flex-1 min-w-0 text-start">
                <p className="font-black text-sm uppercase tracking-tight">{b.title}</p>
                <Linkify text={b.message} className="text-xs font-medium opacity-80 leading-relaxed mt-1 block" />
              </div>
            </div>
          ))}
        </div>
      )}

      {userProject ? (
        <div className={`p-5 rounded-3xl border flex items-center justify-between gap-4 animate-fadeIn transition-colors ${
          !userProject.geofence.enabled ? 'bg-brand-soft border-brand/15 text-brand' :
          isInsideZone ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 
          'bg-rose-50 border-rose-100 text-rose-700'
        }`}>
          <div className="flex items-center gap-4 min-w-0">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-xl shrink-0 transition-colors ${
              isInsideZone ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white shadow-lg animate-statusPulse'
            }`}>
              <i className={`fa-solid ${isInsideZone ? 'fa-location-dot' : 'fa-location-crosshairs'}`}></i>
            </div>
            <div className="min-w-0 text-start">
              <p className="text-[10px] font-black uppercase tracking-widest opacity-70 truncate">{userProject.name}</p>
              <p className="text-sm font-bold">
                {isInsideZone ? t('insideSiteZone') : t('outsideSiteZone')}
              </p>
            </div>
          </div>
          {currentDistance !== null && (
            <div className="text-end shrink-0">
              <p className="font-black text-lg tabular-nums" dir="ltr">{Math.round(currentDistance)}m</p>
              <p className="text-[9px] font-black uppercase opacity-60">{t('distanceLabel')}</p>
            </div>
          )}
        </div>
      ) : (
        <div className="p-5 bg-slate-100 border border-slate-200 rounded-3xl flex items-center gap-4 text-slate-500">
          <i className="fa-solid fa-circle-info text-lg"></i>
          <p className="text-xs font-black uppercase tracking-widest">{t('dbNoWorksiteSelected')}</p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-3xl p-10 border border-slate-100 shadow-xl flex flex-col items-center justify-center min-h-[400px]">
          <div className={`w-28 h-28 mb-8 rounded-full flex items-center justify-center text-4xl shadow-inner transition-all ${
            activeRecord ? 'bg-brand-accent-soft text-brand-accent-text ring-8 ring-brand-accent/15 animate-statusPulse' : 'bg-slate-50 text-slate-300 ring-8 ring-slate-50/30'
          }`}>
            <i className={`fa-solid ${activeRecord ? 'fa-hourglass-start fa-spin' : 'fa-power-off'}`} />
          </div>
          <div className="text-7xl font-black mb-2 tracking-tighter text-slate-900 tabular-nums" dir="ltr">
            {hours.toString().padStart(2, '0')}.{minutes.toString().padStart(2, '0')}
          </div>
          <p className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mb-12 text-center inline-flex items-center justify-center gap-2 animate-badgeIn">
            {activeRecord && <span className="status-dot-live w-2 h-2 text-emerald-500" aria-hidden="true"></span>}
            <span>{activeRecord ? `${t('clockedInTime')} ${displayTime}` : t('shiftInactive')}</span>
          </p>
          <button
            onClick={handleToggle}
            disabled={processing || (!activeRecord && !isInsideZone && userProject?.geofence?.enabled) || (!activeRecord && !userProject)}
            className={`w-full max-w-xs py-5 rounded-2xl text-xl font-black tracking-tight transition-all shadow-xl active:scale-95 ${
              activeRecord ? 'bg-rose-500 hover:bg-rose-600' : 'bg-brand hover:bg-brand-hover'
            } text-white disabled:opacity-30 disabled:grayscale`}
          >
            {processing ? <i className="fa-solid fa-circle-notch fa-spin" /> : (activeRecord ? t('clockOutBtn') : t('clockInBtn'))}
          </button>
          {!activeRecord && !userProject && (
             <p className="text-brand text-[10px] font-black uppercase mt-4 flex items-center gap-1.5">
               <i className="fa-solid fa-hand-pointer"></i>
               <span>{t('dbChooseSite')}</span>
             </p>
          )}
        </div>

        <div className="space-y-6">
          <div className="bg-slate-900 text-white p-8 rounded-3xl shadow-xl text-start">
            <h3 className="text-brand-accent-light text-[10px] font-black uppercase tracking-widest mb-4 flex items-center gap-2">
              <i className="fa-solid fa-shield-halved"></i>
              <span>{t('policyTitle')}</span>
            </h3>
            <ul className="space-y-4">
              <li className="flex items-start gap-3 text-xs">
                <i className="fa-solid fa-check text-brand-accent-text mt-1 shrink-0"></i>
                <p>{t('policyRule1')}</p>
              </li>
              <li className="flex items-start gap-3 text-xs">
                <i className="fa-solid fa-check text-brand-accent-text mt-1 shrink-0"></i>
                <p>{t('policyRule2')}</p>
              </li>
              <li className="flex items-start gap-3 text-xs">
                <i className="fa-solid fa-check text-brand-accent-text mt-1 shrink-0"></i>
                <p>{t('policyRule3')}</p>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
