import React, { createContext, useContext, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from './LanguageContext';

interface DialogConfig {
  id: string;
  title?: string;
  message: string;
  type: 'alert' | 'confirm';
  severity?: 'info' | 'warning' | 'error' | 'success';
  resolve: (value: boolean) => void;
}

interface DialogContextProps {
  showAlert: (message: string, title?: string, severity?: 'info' | 'warning' | 'error' | 'success') => Promise<void>;
  showConfirm: (message: string, title?: string, severity?: 'info' | 'warning' | 'error' | 'success') => Promise<boolean>;
}

const DialogContext = createContext<DialogContextProps | undefined>(undefined);

export const DialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [dialog, setDialog] = useState<DialogConfig | null>(null);
  const { t, isRtl } = useLanguage();

  const showAlert = useCallback((message: string, title?: string, severity: 'info' | 'warning' | 'error' | 'success' = 'info') => {
    return new Promise<void>((resolve) => {
      setDialog({
        id: Math.random().toString(),
        title,
        message,
        type: 'alert',
        severity,
        resolve: () => {
          setDialog(null);
          resolve();
        }
      });
    });
  }, []);

  const showConfirm = useCallback((message: string, title?: string, severity: 'info' | 'warning' | 'error' | 'success' = 'warning') => {
    return new Promise<boolean>((resolve) => {
      setDialog({
        id: Math.random().toString(),
        title,
        message,
        type: 'confirm',
        severity,
        resolve: (val) => {
          setDialog(null);
          resolve(val);
        }
      });
    });
  }, []);

  return (
    <DialogContext.Provider value={{ showAlert, showConfirm }}>
      {children}
      {dialog && typeof document !== 'undefined' && createPortal(
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6 bg-slate-950/45 backdrop-blur-[2px] animate-backdropIn"
          style={{
            paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
        >
          <div className="w-full max-w-md max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] bg-white rounded-2xl shadow-2xl border border-slate-200/80 overflow-hidden flex flex-col animate-scaleIn text-start">
            <div className="p-5 sm:p-6 overflow-y-auto overscroll-contain flex-1 min-h-0">
              {/* Severity Icon */}
              <div className="flex items-start gap-3.5">
                <div className={`w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 ${
                  dialog.severity === 'error' ? 'bg-rose-50 text-rose-600' :
                  dialog.severity === 'success' ? 'bg-emerald-50 text-emerald-600' :
                  dialog.severity === 'warning' ? 'bg-amber-50 text-amber-600' :
                  'bg-brand-soft text-brand'
                }`}>
                  <i className={`fa-solid text-lg ${
                    dialog.severity === 'error' ? 'fa-triangle-exclamation' :
                    dialog.severity === 'success' ? 'fa-circle-check' :
                    dialog.severity === 'warning' ? 'fa-circle-exclamation' :
                    'fa-circle-info'
                  }`}></i>
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-black text-slate-900 text-base leading-snug">
                    {dialog.title || (
                      dialog.severity === 'error' ? t('error') :
                      dialog.severity === 'success' ? t('success') :
                      dialog.severity === 'warning' ? t('warning') :
                      t('info')
                    )}
                  </h3>
                  <p className="mt-1.5 text-xs font-semibold text-slate-500 leading-relaxed whitespace-pre-wrap break-words">{dialog.message}</p>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className={`px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-5 bg-slate-50/70 border-t border-slate-100 shrink-0 ${dialog.type === 'confirm' ? 'grid grid-cols-2 gap-2.5' : 'flex'}`}>
              {dialog.type === 'confirm' && (
                <button
                  type="button"
                  onClick={() => dialog.resolve(false)}
                  className="h-11 sm:h-10 px-4 bg-white hover:bg-slate-100 active:bg-slate-200 border border-slate-200 rounded-xl font-black text-xs text-slate-600 uppercase tracking-wider transition-all"
                >
                  {t('cancel')}
                </button>
              )}
              <button
                type="button"
                onClick={() => dialog.resolve(true)}
                className={`${dialog.type === 'confirm' ? '' : 'w-full'} h-11 sm:h-10 px-4 text-white font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-sm ${
                  dialog.severity === 'error' ? 'bg-rose-600 hover:bg-rose-700' :
                  dialog.severity === 'warning' ? 'bg-amber-500 hover:bg-amber-600' :
                  dialog.severity === 'success' ? 'bg-emerald-600 hover:bg-emerald-700' :
                  'bg-brand hover:bg-brand-hover'
                }`}
              >
                {dialog.type === 'confirm' ? t('confirm') : t('ok')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </DialogContext.Provider>
  );
};

export const useDialog = () => {
  const context = useContext(DialogContext);
  if (!context) throw new Error('useDialog must be used within a DialogProvider');
  return context;
};
