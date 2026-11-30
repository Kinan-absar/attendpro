import React, { useState, useRef, useEffect } from 'react';
import { useLanguage, LanguageType } from '../utils/LanguageContext';

const languages: { code: LanguageType; name: string; nativeCode: string }[] = [
  { code: 'en', name: 'English', nativeCode: 'EN' },
  { code: 'ar', name: 'العربية', nativeCode: 'AR' },
];

export const LanguageSelector: React.FC<{
  light?: boolean;
  align?: 'start' | 'end';
  fullWidth?: boolean;
}> = ({
  light = false,
  align = 'start',
  fullWidth = false,
}) => {
  const { language, setLanguage, isRtl } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const activeLang = languages.find((l) => l.code === language) || languages[0];

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const dropdownAlignClass =
    align === 'end'
      ? isRtl
        ? 'left-0 origin-top-left'
        : 'right-0 origin-top-right'
      : isRtl
        ? 'right-0 origin-top-right'
        : 'left-0 origin-top-left';

  return (
    <div
      className={`relative text-start ${fullWidth ? 'flex-1 min-w-0' : 'inline-block shrink-0'}`}
      ref={containerRef}
      id="lang-selector-container"
    >
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`h-9 flex items-center justify-between gap-2 px-3 rounded-xl border text-xs font-bold transition-all outline-none select-none whitespace-nowrap ${
          fullWidth ? 'w-full' : ''
        } ${
          light
            ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
            : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200 shadow-sm'
        }`}
        id="lang-selector-btn"
      >
        <span className="flex items-center gap-2 min-w-0">
          <i className="fa-solid fa-globe text-[11px] opacity-70 shrink-0"></i>
          <span className="truncate">{activeLang.name}</span>
        </span>
        <i className={`fa-solid fa-chevron-down text-[9px] shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}></i>
      </button>

      {isOpen && (
        <div
          className={`absolute z-[200] mt-1.5 w-40 rounded-xl bg-white border border-slate-200 shadow-xl py-1.5 animate-fadeIn ${dropdownAlignClass}`}
          id="lang-selector-dropdown"
        >
          {languages.map((lang) => (
            <button
              key={lang.code}
              type="button"
              onClick={() => {
                setLanguage(lang.code);
                setIsOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3.5 py-2 text-xs font-bold transition-colors ${
                language === lang.code
                  ? 'bg-indigo-50 text-indigo-600'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
              dir={lang.code === 'ar' ? 'rtl' : 'ltr'}
            >
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono font-black px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                  {lang.nativeCode}
                </span>
                <span>{lang.name}</span>
              </div>
              {language === lang.code && (
                <i className="fa-solid fa-check text-[10px] text-indigo-600"></i>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
