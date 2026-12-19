import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '../services/dataService';
import { ApprovalWorkflow, Project, User } from '../types';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';

const AdminLocationSettings: React.FC = () => {
  const { t, isRtl } = useLanguage();
  const { showAlert, showConfirm } = useDialog();
  const [projects, setProjects] = useState<Project[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [workflows, setWorkflows] = useState<ApprovalWorkflow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingProject, setEditingProject] = useState<Partial<Project> | null>(null);
  const [saving, setSaving] = useState(false);
  const [userSearch, setUserSearch] = useState('');

  const fetch = async () => {
    setLoading(true);
    try {
      const [p, u, wf] = await Promise.all([
        dataService.getProjects(),
        dataService.getUsers(),
        dataService.getApprovalWorkflows(),
      ]);
      setProjects(p);
      setUsers(u);
      setWorkflows(wf);
    } catch (err: any) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetch();
  }, []);

  const employeeWorkflows = useMemo(
    () => workflows.filter((w) => w.active && (w.requestCategory === 'employee' || w.requestCategory === 'both')),
    [workflows]
  );

  const materialWorkflows = useMemo(
    () => workflows.filter((w) => w.active && (w.requestCategory === 'material' || w.requestCategory === 'both')),
    [workflows]
  );

  const defaultEmpWorkflow = useMemo(
    () => employeeWorkflows.find((w) => w.isDefault) || employeeWorkflows[0] || null,
    [employeeWorkflows]
  );

  const defaultMatWorkflow = useMemo(
    () => materialWorkflows.find((w) => w.isDefault) || materialWorkflows[0] || null,
    [materialWorkflows]
  );

  const resolveWorkflowName = (workflowId: string | undefined, category: 'employee' | 'material') => {
    if (workflowId) {
      const match = workflows.find((w) => w.id === workflowId && w.active);
      if (match) return match.name;
    }
    const def = category === 'employee' ? defaultEmpWorkflow : defaultMatWorkflow;
    return def ? `${def.name} (${t('defaultLabel')})` : t('useCompanyDefaultWorkflow');
  };

  const handleSave = async () => {
    if (!editingProject?.name) {
      await showAlert(t('provideValidName'), t('warning'), 'warning');
      return;
    }
    setSaving(true);
    try {
      const projectToSave: Partial<Project> = {
        ...editingProject,
        assignedUserIds: editingProject.assignedUserIds || [],
        employeeWorkflowId: editingProject.employeeWorkflowId || '',
        materialWorkflowId: editingProject.materialWorkflowId || '',
      };
      await dataService.saveProject(projectToSave);
      await fetch();
      setEditingProject(null);
    } catch (err: any) {
      await showAlert(err?.message || t('updateFailed'), t('error'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const isConfirmed = await showConfirm(t('confirmDeleteWorksite'), t('warning'), 'warning');
    if (!isConfirmed) return;
    try {
      await dataService.deleteProject(id);
      setProjects(projects.filter(p => p.id !== id));
    } catch (err: any) {
      await showAlert(err?.message || t('updateFailed'), t('error'), 'error');
    }
  };

  const captureLocation = async () => {
    if (!navigator.geolocation) {
      await showAlert(t('geolocationNotSupported'), t('error'), 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition((pos) => {
      setEditingProject(prev => ({
        ...prev,
        geofence: {
          ...(prev?.geofence || { enabled: true, radius: 100 }),
          lat: pos.coords.latitude,
          lng: pos.coords.longitude
        }
      }));
    });
  };

  const toggleUserAssignment = (userId: string) => {
    setEditingProject(prev => {
      const assigned = prev?.assignedUserIds || [];
      const newAssigned = assigned.includes(userId)
        ? assigned.filter(id => id !== userId)
        : [...assigned, userId];
      return { ...prev, assignedUserIds: newAssigned };
    });
  };

  const filteredUsersToAssign = useMemo(() => {
    const s = userSearch.toLowerCase();
    return users.filter(u => 
      (u?.name || '').toLowerCase().includes(s) || 
      (u?.employeeId || '').toLowerCase().includes(s)
    ).sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
  }, [users, userSearch]);

  if (loading) return (
    <div className="p-20 text-center">
      <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
      <p className="text-slate-400 font-black text-xs uppercase tracking-widest">{t('syncingWorksites')}</p>
    </div>
  );

  return (
    <div className="space-y-8 animate-fadeIn pb-20 text-start" dir={isRtl ? 'rtl' : 'ltr'}>
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="text-start">
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">{t('activeSites')}</h1>
          <p className="text-slate-500 mt-1">{t('manageSiteSub')}</p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <Link
            to="/admin/workflows"
            className="h-11 px-4 bg-white border border-slate-200 text-slate-700 rounded-2xl font-bold text-xs hover:bg-slate-50 transition-all inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <i className="fa-solid fa-diagram-project text-indigo-600"></i>
            <span>{t('manageWorkflowsBtn')}</span>
          </Link>
          <button 
            type="button"
            onClick={() => {
              setEditingProject({ 
                name: '', 
                geofence: { lat: 0, lng: 0, radius: 100, enabled: true },
                assignedUserIds: [],
                employeeWorkflowId: '',
                materialWorkflowId: '',
              });
              setUserSearch('');
            }}
            className="h-11 px-6 bg-indigo-600 text-white rounded-2xl font-black text-sm shadow-lg hover:bg-indigo-700 transition-all inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <i className="fa-solid fa-map-location-dot"></i>
            <span>{t('addNewSite')}</span>
          </button>
        </div>
      </div>

      {editingProject ? (
        <div className="max-w-4xl bg-white rounded-3xl border border-slate-100 shadow-xl p-6 md:p-8 space-y-8 animate-fadeIn">
          <div className="flex justify-between items-center gap-4">
            <h2 className="text-xl font-black text-slate-900">{editingProject.id ? t('editWorksite') : t('newWorksite')}</h2>
            <button type="button" onClick={() => setEditingProject(null)} className="text-slate-400 hover:text-slate-600">
              <i className="fa-solid fa-xmark text-xl"></i>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="space-y-6">
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 ms-1 text-start">{t('projectName')}</label>
                <input 
                  type="text"
                  value={editingProject.name || ''}
                  onChange={(e) => setEditingProject({ ...editingProject, name: e.target.value })}
                  placeholder={t('worksiteNamePlaceholder')}
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl font-bold outline-none focus:ring-2 focus:ring-indigo-500 text-start"
                />
              </div>

              {/* PROJECT APPROVAL WORKFLOWS */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 text-sm text-start flex items-center gap-2">
                    <i className="fa-solid fa-diagram-project text-indigo-600 text-xs"></i>
                    <span>{t('projectWorkflowsTitle')}</span>
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5 text-start">
                    {t('projectEmployeeWorkflowLabel')}
                  </label>
                  <select
                    value={editingProject.employeeWorkflowId || ''}
                    onChange={(e) => setEditingProject({ ...editingProject, employeeWorkflowId: e.target.value })}
                    className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 text-start"
                  >
                    <option value="">
                      {t('useCompanyDefaultWorkflow')}{defaultEmpWorkflow ? ` (${defaultEmpWorkflow.name})` : ''}
                    </option>
                    {employeeWorkflows.map((wf) => (
                      <option key={wf.id} value={wf.id}>
                        {wf.name} — {wf.steps.length} {t('approvalStepsCount')}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5 text-start">
                    {t('projectMaterialWorkflowLabel')}
                  </label>
                  <select
                    value={editingProject.materialWorkflowId || ''}
                    onChange={(e) => setEditingProject({ ...editingProject, materialWorkflowId: e.target.value })}
                    className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 text-start"
                  >
                    <option value="">
                      {t('useCompanyDefaultWorkflow')}{defaultMatWorkflow ? ` (${defaultMatWorkflow.name})` : ''}
                    </option>
                    {materialWorkflows.map((wf) => (
                      <option key={wf.id} value={wf.id}>
                        {wf.name} — {wf.steps.length} {t('approvalStepsCount')}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className={`p-4 rounded-2xl border ${editingProject.geofence?.enabled ? 'bg-indigo-50 border-indigo-100' : 'bg-slate-50 border-slate-200 opacity-70'}`}>
                <div className="flex items-center justify-between gap-3 mb-4">
                  <span className="font-bold text-slate-900 text-sm text-start">{t('geofenceBoundary')}</span>
                  <button 
                    type="button"
                    onClick={() => setEditingProject({
                      ...editingProject,
                      geofence: { ...editingProject.geofence!, enabled: !editingProject.geofence?.enabled }
                    })}
                    className={`w-12 h-6 rounded-full relative transition-all shrink-0 ${editingProject.geofence?.enabled ? 'bg-indigo-600' : 'bg-slate-300'}`}
                  >
                    <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${editingProject.geofence?.enabled ? 'start-7' : 'start-1'}`}></div>
                  </button>
                </div>

                {editingProject.geofence?.enabled && (
                  <div className="space-y-4 animate-fadeIn">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 text-start">{t('latitudeLabel')}</label>
                        <input type="number" step="any" dir="ltr" value={editingProject.geofence?.lat ?? 0} onChange={(e) => setEditingProject({...editingProject, geofence: {...editingProject.geofence!, lat: parseFloat(e.target.value) || 0}})} className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-start" />
                      </div>
                      <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 text-start">{t('longitudeLabel')}</label>
                        <input type="number" step="any" dir="ltr" value={editingProject.geofence?.lng ?? 0} onChange={(e) => setEditingProject({...editingProject, geofence: {...editingProject.geofence!, lng: parseFloat(e.target.value) || 0}})} className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-start" />
                      </div>
                    </div>
                    <button type="button" onClick={captureLocation} className="w-full py-2.5 bg-white border border-slate-200 rounded-lg text-[10px] font-black uppercase tracking-widest hover:bg-slate-50">{t('captureMyGps')}</button>
                    <div>
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 text-start">{t('radius')}: {editingProject.geofence?.radius}m</label>
                      <input type="range" min="10" max="1000" step="10" value={editingProject.geofence?.radius ?? 100} onChange={(e) => setEditingProject({...editingProject, geofence: {...editingProject.geofence!, radius: parseInt(e.target.value)}})} className="w-full h-2 bg-indigo-200 rounded-lg appearance-none cursor-pointer accent-indigo-600" />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col">
              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 ms-1 text-start">{t('assignStaff')}</label>
              
              <div className="mb-3 relative group">
                 <i className="fa-solid fa-magnifying-glass absolute start-3 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-indigo-500 transition-colors"></i>
                 <input 
                  type="text" 
                  placeholder={t('findStaffPlaceholder')} 
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  className="w-full ps-9 pe-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:ring-2 focus:ring-indigo-500 outline-none text-start"
                 />
              </div>

              <div className="flex-1 overflow-y-auto max-h-[380px] border border-slate-100 rounded-2xl bg-slate-50 p-2 space-y-1 no-scrollbar shadow-inner">
                {filteredUsersToAssign.length === 0 ? (
                  <div className="py-10 text-center opacity-40">
                    <p className="text-[10px] font-black uppercase tracking-widest">{t('noMatchingStaff')}</p>
                  </div>
                ) : filteredUsersToAssign.map(user => {
                  const isAssigned = editingProject.assignedUserIds?.includes(user.id);
                  return (
                    <button
                      type="button"
                      key={user.id}
                      onClick={() => toggleUserAssignment(user.id)}
                      className={`w-full flex items-center justify-between p-3 rounded-xl transition-all ${
                        isAssigned ? 'bg-indigo-600 text-white shadow-lg' : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <img src={user.avatar || `https://ui-avatars.com/api/?name=${user.name}`} className="w-6 h-6 rounded-full border border-white/20 shrink-0" alt="" />
                        <div className="text-start min-w-0">
                          <p className="text-xs font-bold leading-none truncate">{user.name}</p>
                          <p className={`text-[9px] font-bold mt-1 ${isAssigned ? 'text-indigo-200' : 'text-slate-400'}`}>{user.employeeId}</p>
                        </div>
                      </div>
                      {isAssigned && <i className="fa-solid fa-check text-[10px] shrink-0"></i>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-100 flex gap-4">
            <button type="button" onClick={() => setEditingProject(null)} className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-black text-xs uppercase tracking-widest hover:bg-slate-200 transition-all">{t('cancel')}</button>
            <button type="button" onClick={handleSave} disabled={saving} className="flex-[2] py-4 bg-indigo-600 text-white rounded-2xl font-black text-sm shadow-xl shadow-indigo-100 hover:bg-indigo-700 disabled:opacity-50 transition-all">
              {saving ? <i className="fa-solid fa-circle-notch fa-spin"></i> : t('applyChanges')}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {projects.map(project => (
            <div key={project.id} className="bg-white rounded-[2rem] border border-slate-100 p-6 shadow-sm hover:shadow-md transition-all group relative overflow-hidden flex flex-col text-start">
              <div className="flex justify-between items-start mb-4">
                <div className={`relative w-12 h-12 rounded-2xl flex items-center justify-center ${project.geofence.enabled ? 'bg-indigo-50 text-indigo-600' : 'bg-emerald-50 text-emerald-600'}`}>
                  <i className={`fa-solid ${project.geofence.enabled ? 'fa-building-shield' : 'fa-globe'} text-xl`}></i>
                  {project.geofence.enabled && (
                    <span className="status-dot-live w-2.5 h-2.5 text-emerald-500 ring-2 ring-white absolute -top-0.5 -end-0.5" aria-hidden="true"></span>
                  )}
                </div>
                <div className="flex gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all">
                  <button type="button" onClick={() => setEditingProject(project)} className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-indigo-600 transition-colors">
                    <i className="fa-solid fa-pen-to-square text-xs"></i>
                  </button>
                  <button type="button" onClick={() => handleDelete(project.id)} className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-rose-600 transition-colors">
                    <i className="fa-solid fa-trash-can text-xs"></i>
                  </button>
                </div>
              </div>
              <h3 className="text-xl font-black text-slate-900 mb-1 text-start">{project.name}</h3>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4 text-start">
                {project.geofence.enabled ? `${project.geofence.radius}m ${t('safeZoneLabel')}` : t('flexibleSiteZone')}
              </p>

              <div className="space-y-1.5 mb-5 p-3 rounded-xl bg-slate-50 border border-slate-100 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-400 shrink-0">{t('employeeRequestBadge')}:</span>
                  <span className={`font-bold truncate ${project.employeeWorkflowId ? 'text-indigo-700' : 'text-slate-500'}`}>
                    {resolveWorkflowName(project.employeeWorkflowId, 'employee')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-400 shrink-0">{t('materialRequestBadge')}:</span>
                  <span className={`font-bold truncate ${project.materialWorkflowId ? 'text-indigo-700' : 'text-slate-500'}`}>
                    {resolveWorkflowName(project.materialWorkflowId, 'material')}
                  </span>
                </div>
              </div>

              <div className="mt-auto pt-4 border-t border-slate-50 flex items-center justify-between">
                <div className="flex -space-x-2 rtl:space-x-reverse">
                  {(project.assignedUserIds || []).slice(0, 4).map(uid => {
                    const u = users.find(user => user.id === uid);
                    return u ? <img key={uid} src={u.avatar || `https://ui-avatars.com/api/?name=${u.name}`} className="w-6 h-6 rounded-full border-2 border-white shadow-sm object-cover" alt="" /> : null;
                  })}
                </div>
                <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                  {(project.assignedUserIds || []).length} {t('personnel')}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default AdminLocationSettings;

