import React from 'react';
import { useLanguage } from '../utils/LanguageContext';

export const APP_NAME = 'TeamFlow';
export const APP_NAME_AR = 'تيم فلو';

export type BrandLogoVariant = 'full' | 'compact';
export type BrandLogoTheme = 'light' | 'dark' | 'monochrome';
export type BrandLogoSize = 'sm' | 'md' | 'lg';
export type BrandLogoLocale = 'auto' | 'en' | 'ar';

export interface BrandLogoProps {
  variant?: BrandLogoVariant;
  theme?: BrandLogoTheme;
  size?: BrandLogoSize;
  framed?: boolean;
  locale?: BrandLogoLocale;
  className?: string;
}

// Two connected paths forming a minimal geometric "T":
// 1) Team intake path flowing from left bar smoothly down the central approval stem
// 2) Approval progression path connecting from the stem smoothly outward to the right
const PRIMARY_FLOW_PATH = 'M 6 8 H 14.4 Q 16 8 16 9.6 V 24';
const APPROVAL_FLOW_PATH = 'M 16 16.5 V 9.6 Q 16 8 17.6 8 H 26';

const UNFRAMED_SVG_CLASSES: Record<BrandLogoSize, string> = {
  sm: 'w-6 h-6', // 24px
  md: 'w-8 h-8', // 32px
  lg: 'w-11 h-11', // 44px
};

const FRAMED_BOX_CLASSES: Record<BrandLogoSize, string> = {
  sm: 'w-8 h-8 rounded-lg p-1.5',
  md: 'w-10 h-10 rounded-xl p-2',
  lg: 'w-14 h-14 rounded-2xl p-3',
};

const WORDMARK_CLASSES: Record<BrandLogoSize, string> = {
  sm: 'text-[17px] leading-none',
  md: 'text-xl leading-none',
  lg: 'text-2xl leading-none',
};

const GAP_CLASSES: Record<BrandLogoSize, string> = {
  sm: 'gap-2',
  md: 'gap-2.5',
  lg: 'gap-3',
};

export const BrandLogo: React.FC<BrandLogoProps> = ({
  variant = 'full',
  theme = 'light',
  size = 'md',
  framed = false,
  locale = 'auto',
  className = '',
}) => {
  const { language } = useLanguage();
  const isArabic = locale === 'ar' || (locale === 'auto' && language === 'ar');
  const wordmark = isArabic ? APP_NAME_AR : APP_NAME;

  const isMonochrome = theme === 'monochrome';
  const isDark = theme === 'dark';

  const primaryStroke = isMonochrome
    ? 'currentColor'
    : framed || isDark
      ? '#FFFFFF'
      : '#142D4E';

  const accentStroke = isMonochrome ? 'currentColor' : '#14B8A6';

  const wordmarkColor = isMonochrome
    ? 'text-current'
    : isDark
      ? 'text-white'
      : 'text-[#142D4E]';

  const symbolSvg = (
    <svg
      viewBox="0 0 32 32"
      className={framed ? 'w-full h-full' : `${UNFRAMED_SVG_CLASSES[size]} shrink-0`}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d={PRIMARY_FLOW_PATH}
        stroke={primaryStroke}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={APPROVAL_FLOW_PATH}
        stroke={accentStroke}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

  const symbolNode = framed ? (
    <span
      className={`inline-flex items-center justify-center shrink-0 ${
        isMonochrome ? 'border border-current bg-transparent' : 'bg-[#142D4E]'
      } ${FRAMED_BOX_CLASSES[size]}`}
    >
      {symbolSvg}
    </span>
  ) : (
    symbolSvg
  );

  if (variant === 'compact') {
    return (
      <span
        role="img"
        aria-label={wordmark}
        className={`inline-flex items-center justify-center shrink-0 ${className}`}
      >
        {symbolNode}
      </span>
    );
  }

  return (
    <span
      dir={isArabic ? 'rtl' : 'ltr'}
      className={`inline-flex items-center ${GAP_CLASSES[size]} select-none shrink-0 ${className}`}
    >
      {symbolNode}
      <span
        className={`font-sans font-bold ${
          isArabic ? 'tracking-normal' : 'tracking-tight'
        } whitespace-nowrap ${WORDMARK_CLASSES[size]} ${wordmarkColor}`}
      >
        {wordmark}
      </span>
    </span>
  );
};

export default BrandLogo;
