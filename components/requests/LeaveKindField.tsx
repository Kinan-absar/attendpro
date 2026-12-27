import React from 'react';
import { useLanguage } from '../../utils/LanguageContext';
import { dataService } from '../../services/dataService';
import { hasWorkplaceFeatures } from '../../utils/companyAccess';
import { LEAVE_KINDS } from '../../utils/workday';
import { BRAND_INPUT_CLS, FieldLabel } from './RequestDesignPrimitives';

/** Kind of leave. There is no default, because it decides whether the days are paid. */
export const LeaveKindField: React.FC<{ id: string; value: string; onChange: (val: string) => void }> = ({ id, value, onChange }) => {
  const { isRtl } = useLanguage();
  if (!hasWorkplaceFeatures(dataService.getCurrentUser()?.companyId)) return null;
  const known = !value || LEAVE_KINDS.some((k) => k.value === value);
  return (
    <div className="min-w-0">
      <FieldLabel htmlFor={id} required>{isRtl ? 'نوع الإجازة' : 'Kind of leave'}</FieldLabel>
      <select
        id={id}
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${BRAND_INPUT_CLS} h-11 sm:h-10 px-3 font-medium cursor-pointer min-w-0`}
      >
        <option value="" disabled>{isRtl ? 'اختر النوع' : 'Choose one'}</option>
        {!known && <option value={value}>{value}</option>}
        {LEAVE_KINDS.map((k) => <option key={k.value} value={k.value}>{isRtl ? k.ar : k.en}</option>)}
      </select>
      {value === 'unpaid' && (
        <p className="mt-1.5 text-xs text-amber-800">{isRtl ? 'ستُخصم هذه الأيام من الراتب عند اعتماد الطلب.' : 'These days are taken off your pay once approved.'}</p>
      )}
    </div>
  );
};
