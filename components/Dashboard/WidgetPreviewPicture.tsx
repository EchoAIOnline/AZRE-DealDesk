import React from 'react';
import { DashboardWidgetType } from '../../types';

interface WidgetPreviewPictureProps {
  type: DashboardWidgetType;
  accentColor: string;
}

export const WidgetPreviewPicture: React.FC<WidgetPreviewPictureProps> = ({
  type,
  accentColor,
}) => {
  switch (type) {
    case 'welcome-greeting':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="12" y="16" width="116" height="52" rx="10" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.5" />
          <circle cx="30" cy="36" r="8" fill="#6366F1" fillOpacity="0.18" />
          <path d="M30 30.5L31.4 33.8L35 34.2L32.2 36.6L33 40L30 38.1L27 40L27.8 36.6L25 34.2L28.6 33.8L30 30.5Z" fill="#6366F1" />
          <rect x="44" y="30" width="38" height="6" rx="3" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="85" y="30" width="28" height="6" rx="3" fill="url(#welcomeGrad)" />
          <rect x="44" y="42" width="66" height="4" rx="2" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="44" y="50" width="46" height="4" rx="2" className="fill-gray-200 dark:fill-gray-700" />
          <defs>
            <linearGradient id="welcomeGrad" x1="85" y1="30" x2="113" y2="36" gradientUnits="userSpaceOnUse">
              <stop stopColor="#3B82F6" />
              <stop offset="1" stopColor="#9333EA" />
            </linearGradient>
          </defs>
        </svg>
      );

    case 'total-deals':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="16" y="12" width="108" height="60" rx="10" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.5" />
          <rect x="26" y="21" width="18" height="18" rx="5" fill="#3B82F6" fillOpacity="0.18" />
          <rect x="30" y="27" width="10" height="7" rx="1.5" stroke="#3B82F6" strokeWidth="1.6" />
          <path d="M33 27V25.5C33 24.9 33.4 24.5 34 24.5H36C36.6 24.5 37 24.9 37 25.5V27" stroke="#3B82F6" strokeWidth="1.4" />
          <rect x="49" y="27" width="40" height="5" rx="2.5" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="26" y="45" width="28" height="10" rx="3" className="fill-gray-800 dark:fill-gray-100" />
          <path d="M74 56L84 48L93 52L108 38" stroke="#10B981" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M102 38H108V44" stroke="#10B981" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="26" y="59" width="24" height="3.5" rx="1.75" fill="#10B981" fillOpacity="0.65" />
        </svg>
      );

    case 'under-contract':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="28" y="10" width="60" height="64" rx="8" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.5" />
          <rect x="38" y="21" width="28" height="4.5" rx="2.25" fill="#10B981" />
          <rect x="38" y="31" width="40" height="3.5" rx="1.75" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="38" y="39" width="34" height="3.5" rx="1.75" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="38" y="47" width="26" height="3.5" rx="1.75" className="fill-gray-200 dark:fill-gray-700" />
          <path d="M38 60C42 56 46 62 50 58C53 55 56 60 60 58" stroke="#10B981" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="96" cy="52" r="16" fill="#10B981" />
          <path d="M89.5 52L94 56.5L102.5 47.5" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'potential-revenue':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="16" y="12" width="108" height="60" rx="10" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.5" />
          <circle cx="40" cy="36" r="14" fill="#F59E0B" fillOpacity="0.18" />
          <circle cx="40" cy="36" r="10" fill="#F59E0B" />
          <path d="M40 30V42M43 32.5C43 31.4 41.7 30.8 40 30.8C38.3 30.8 37.2 31.5 37.2 32.6C37.2 33.8 38.4 34.3 40 34.7C41.6 35.1 43 35.7 43 37C43 38.2 41.7 39 40 39C38.3 39 37 38.2 37 37.1" stroke="white" strokeWidth="1.7" strokeLinecap="round" />
          <rect x="64" y="45" width="9" height="15" rx="2.5" fill="#FDE68A" />
          <rect x="77" y="38" width="9" height="22" rx="2.5" fill="#FBBF24" />
          <rect x="90" y="29" width="9" height="31" rx="2.5" fill="#F59E0B" />
          <rect x="103" y="21" width="9" height="39" rx="2.5" fill="#D97706" />
          <rect x="26" y="57" width="28" height="4.5" rx="2.25" className="fill-gray-700 dark:fill-gray-200" />
        </svg>
      );

    case 'closed-deals':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <path d="M26 42L52 20L78 42V66C78 68.2 76.2 70 74 70H30C27.8 70 26 68.2 26 66V42Z" className="fill-white dark:fill-gray-800 stroke-gray-300 dark:stroke-gray-600" strokeWidth="1.6" />
          <path d="M22 43L52 17L82 43" stroke="#A855F7" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="44" y="49" width="16" height="21" rx="2.5" fill="#A855F7" fillOpacity="0.22" stroke="#A855F7" strokeWidth="1.4" />
          <circle cx="98" cy="48" r="16" fill="#A855F7" />
          <path d="M91.5 48L96 52.5L104.5 43.5" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'deals-overview':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <line x1="20" y1="20" x2="122" y2="20" className="stroke-gray-200 dark:stroke-gray-700" strokeDasharray="2.5 2.5" />
          <line x1="20" y1="36" x2="122" y2="36" className="stroke-gray-200 dark:stroke-gray-700" strokeDasharray="2.5 2.5" />
          <line x1="20" y1="52" x2="122" y2="52" className="stroke-gray-200 dark:stroke-gray-700" strokeDasharray="2.5 2.5" />
          <line x1="20" y1="64" x2="122" y2="64" className="stroke-gray-300 dark:stroke-gray-600" strokeWidth="1.2" />
          <path d="M22 58C38 56 46 36 62 39C78 42 90 20 120 16" stroke="#3B82F6" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M22 60C42 54 56 48 74 44C92 40 104 30 120 27" stroke="#10B981" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M22 61C48 61 72 56 92 50C104 46 112 43 120 42" stroke="#A855F7" strokeWidth="2" strokeLinecap="round" />
          <circle cx="62" cy="39" r="2.8" fill="#3B82F6" />
          <circle cx="120" cy="16" r="2.8" fill="#3B82F6" />
          <circle cx="28" cy="73" r="2.5" fill="#3B82F6" />
          <rect x="33" y="71.5" width="16" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
          <circle cx="58" cy="73" r="2.5" fill="#10B981" />
          <rect x="63" y="71.5" width="16" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
          <circle cx="88" cy="73" r="2.5" fill="#A855F7" />
          <rect x="93" y="71.5" width="16" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
        </svg>
      );

    case 'upcoming-tasks':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="14" y="10" width="112" height="64" rx="7" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.4" />
          <path d="M14 17C14 13.1 17.1 10 21 10H119C122.9 10 126 13.1 126 17V22H14V17Z" fill="#6366F1" />
          <circle cx="25" cy="32" r="4" fill="#10B981" />
          <path d="M23.3 32L24.5 33.2L26.8 30.8" stroke="white" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="34" y="30" width="54" height="4" rx="2" className="fill-gray-600 dark:fill-gray-300" />
          <rect x="96" y="29.5" width="20" height="5" rx="2.5" fill="#6366F1" fillOpacity="0.2" />
          <circle cx="25" cy="46" r="4" className="stroke-blue-500" strokeWidth="1.5" />
          <rect x="34" y="44" width="46" height="4" rx="2" className="fill-gray-400 dark:fill-gray-500" />
          <rect x="96" y="43.5" width="20" height="5" rx="2.5" fill="#3B82F6" fillOpacity="0.2" />
          <circle cx="25" cy="60" r="4" className="stroke-gray-400 dark:stroke-gray-500" strokeWidth="1.5" />
          <rect x="34" y="58" width="52" height="4" rx="2" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="96" y="57.5" width="20" height="5" rx="2.5" fill="#F59E0B" fillOpacity="0.22" />
        </svg>
      );

    case 'recent-deals':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="12" y="14" width="54" height="56" rx="8" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.4" />
          <rect x="16" y="18" width="46" height="24" rx="4" fill="#3B82F6" fillOpacity="0.18" />
          <path d="M29 34L39 25L49 34V39H29V34Z" fill="#3B82F6" />
          <rect x="18" y="47" width="34" height="4" rx="2" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="18" y="54" width="22" height="3.5" rx="1.75" fill="#10B981" />
          <rect x="18" y="61" width="28" height="3" rx="1.5" className="fill-gray-300 dark:fill-gray-600" />

          <rect x="74" y="14" width="54" height="56" rx="8" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.4" />
          <rect x="78" y="18" width="46" height="24" rx="4" fill="#6366F1" fillOpacity="0.18" />
          <path d="M91 34L101 25L111 34V39H91V34Z" fill="#6366F1" />
          <rect x="80" y="47" width="36" height="4" rx="2" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="80" y="54" width="24" height="3.5" rx="1.75" fill="#3B82F6" />
          <rect x="80" y="61" width="30" height="3" rx="1.5" className="fill-gray-300 dark:fill-gray-600" />
        </svg>
      );

    case 'activity-feed':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="18" y="10" width="104" height="64" rx="9" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.4" />
          <line x1="34" y1="24" x2="34" y2="62" className="stroke-gray-300 dark:stroke-gray-600" strokeWidth="1.6" />
          <circle cx="34" cy="24" r="5" fill="#3B82F6" />
          <circle cx="34" cy="43" r="5" fill="#10B981" />
          <circle cx="34" cy="61" r="5" fill="#64748B" />
          <rect x="46" y="20" width="56" height="4" rx="2" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="46" y="26.5" width="30" height="3" rx="1.5" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="46" y="39" width="62" height="4" rx="2" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="46" y="45.5" width="36" height="3" rx="1.5" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="46" y="57" width="48" height="4" rx="2" className="fill-gray-500 dark:fill-gray-400" />
          <rect x="46" y="63" width="24" height="3" rx="1.5" className="fill-gray-300 dark:fill-gray-600" />
        </svg>
      );

    case 'pipeline-deals-added':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="24" y="16" width="62" height="10" rx="3" fill="#06B6D4" fillOpacity="0.35" />
          <rect x="24" y="16" width="44" height="10" rx="3" fill="#06B6D4" />
          <rect x="24" y="31" width="62" height="10" rx="3" fill="#06B6D4" fillOpacity="0.28" />
          <rect x="24" y="31" width="54" height="10" rx="3" fill="#0EA5E9" />
          <rect x="24" y="46" width="62" height="10" rx="3" fill="#06B6D4" fillOpacity="0.22" />
          <rect x="24" y="46" width="34" height="10" rx="3" fill="#3B82F6" />
          <rect x="24" y="61" width="62" height="10" rx="3" fill="#06B6D4" fillOpacity="0.18" />
          <rect x="24" y="61" width="22" height="10" rx="3" fill="#6366F1" />
          <circle cx="106" cy="42" r="16" fill="#00D4FF" fillOpacity="0.2" stroke="#06B6D4" strokeWidth="1.6" />
          <path d="M106 35V49M99 42H113" stroke="#06B6D4" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );

    case 'total-lois-sent':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="20" y="20" width="74" height="48" rx="8" className="fill-white dark:fill-gray-800 stroke-emerald-500" strokeWidth="1.8" />
          <path d="M22 23L57 47L92 23" stroke="#10B981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="104" cy="30" r="15" fill="#10B981" />
          <path d="M97 30L109 25L104 37L102 32L97 30Z" fill="white" />
          <rect x="30" y="54" width="32" height="4" rx="2" fill="#10B981" fillOpacity="0.4" />
        </svg>
      );

    case 'loi-sent-by-user':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <circle cx="32" cy="24" r="7" fill="#A855F7" />
          <rect x="44" y="19" width="68" height="10" rx="3" fill="#A855F7" fillOpacity="0.2" />
          <rect x="44" y="19" width="52" height="10" rx="3" fill="#A855F7" />

          <circle cx="32" cy="43" r="7" fill="#3B82F6" />
          <rect x="44" y="38" width="68" height="10" rx="3" fill="#3B82F6" fillOpacity="0.2" />
          <rect x="44" y="38" width="38" height="10" rx="3" fill="#3B82F6" />

          <circle cx="32" cy="62" r="7" fill="#10B981" />
          <rect x="44" y="57" width="68" height="10" rx="3" fill="#10B981" fillOpacity="0.2" />
          <rect x="44" y="57" width="60" height="10" rx="3" fill="#10B981" />
        </svg>
      );

    case 'total-agent-texts':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="20" y="16" width="68" height="38" rx="10" fill="#DB2777" />
          <path d="M32 54L26 64L42 54H32Z" fill="#DB2777" />
          <rect x="31" y="27" width="44" height="4.5" rx="2.25" fill="white" fillOpacity="0.92" />
          <rect x="31" y="36" width="30" height="4.5" rx="2.25" fill="white" fillOpacity="0.72" />
          <rect x="66" y="40" width="54" height="28" rx="9" className="fill-white dark:fill-gray-800 stroke-pink-500" strokeWidth="1.6" />
          <circle cx="83" cy="54" r="3" fill="#DB2777" />
          <circle cx="93" cy="54" r="3" fill="#DB2777" fillOpacity="0.65" />
          <circle cx="103" cy="54" r="3" fill="#DB2777" fillOpacity="0.35" />
        </svg>
      );

    case 'agent-texts-by-user':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="26" y="34" width="16" height="36" rx="4" fill="#4F46E5" />
          <rect x="50" y="20" width="16" height="50" rx="4" fill="#6366F1" />
          <rect x="74" y="42" width="16" height="28" rx="4" fill="#818CF8" />
          <rect x="98" y="26" width="16" height="44" rx="4" fill="#EC4899" />
          <circle cx="34" cy="24" r="5" fill="#4F46E5" fillOpacity="0.25" stroke="#4F46E5" strokeWidth="1.4" />
          <circle cx="58" cy="12" r="5" fill="#6366F1" fillOpacity="0.25" stroke="#6366F1" strokeWidth="1.4" />
          <circle cx="106" cy="18" r="5" fill="#EC4899" fillOpacity="0.25" stroke="#EC4899" strokeWidth="1.4" />
          <line x1="18" y1="70" x2="122" y2="70" className="stroke-gray-300 dark:stroke-gray-600" strokeWidth="1.4" />
        </svg>
      );

    case 'agent-conversations':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="16" y="14" width="60" height="34" rx="9" fill="#EA580C" />
          <path d="M26 48L22 57L36 48H26Z" fill="#EA580C" />
          <rect x="26" y="25" width="38" height="4" rx="2" fill="white" />
          <rect x="26" y="33" width="26" height="4" rx="2" fill="white" fillOpacity="0.75" />

          <rect x="64" y="36" width="60" height="34" rx="9" className="fill-white dark:fill-gray-800 stroke-orange-500" strokeWidth="1.8" />
          <path d="M108 70L114 78L99 70H108Z" fill="#EA580C" />
          <rect x="74" y="47" width="38" height="4" rx="2" fill="#EA580C" />
          <rect x="74" y="55" width="28" height="4" rx="2" fill="#FB923C" />
        </svg>
      );

    case 'total-owner-texts':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <path d="M20 40L42 22L64 40V62H20V40Z" fill="#0284C7" fillOpacity="0.18" stroke="#0284C7" strokeWidth="1.8" strokeLinejoin="round" />
          <rect x="36" y="46" width="12" height="16" rx="2" fill="#0284C7" />
          <rect x="54" y="18" width="66" height="36" rx="10" fill="#0284C7" />
          <path d="M66 54L60 63L75 54H66Z" fill="#0284C7" />
          <rect x="65" y="29" width="42" height="4" rx="2" fill="white" />
          <rect x="65" y="37" width="28" height="4" rx="2" fill="white" fillOpacity="0.75" />
        </svg>
      );

    case 'owner-texts-by-user':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="22" y="18" width="56" height="11" rx="3.5" fill="#7C3AED" />
          <rect x="82" y="18" width="36" height="11" rx="3.5" fill="#7C3AED" fillOpacity="0.25" />
          <rect x="22" y="36" width="40" height="11" rx="3.5" fill="#0284C7" />
          <rect x="66" y="36" width="52" height="11" rx="3.5" fill="#0284C7" fillOpacity="0.22" />
          <rect x="22" y="54" width="72" height="11" rx="3.5" fill="#10B981" />
          <rect x="98" y="54" width="20" height="11" rx="3.5" fill="#10B981" fillOpacity="0.22" />
        </svg>
      );

    case 'owner-conversations':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <circle cx="52" cy="42" r="22" fill="#0D9488" fillOpacity="0.16" />
          <path d="M43 32C44 30 46.5 29.5 48.2 31L51 34C52.2 35.2 52.1 37.1 50.8 38.2L49.5 39.4C50.9 42.3 53.2 44.6 56.1 46L57.3 44.7C58.4 43.4 60.3 43.3 61.5 44.5L64.5 47.3C66 49 65.5 51.5 63.5 52.5C60.5 54 55.8 53.2 49.8 47.2C43.8 41.2 41.5 35 43 32Z" fill="#0D9488" />
          <rect x="74" y="20" width="46" height="26" rx="8" className="fill-white dark:fill-gray-800 stroke-teal-500" strokeWidth="1.6" />
          <rect x="83" y="29" width="28" height="3.5" rx="1.75" fill="#0D9488" />
          <rect x="83" y="35.5" width="18" height="3.5" rx="1.75" fill="#5EEAD4" />
        </svg>
      );

    case 'listings-removed':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <path d="M26 42L52 20L78 42V66H26V42Z" className="fill-white dark:fill-gray-800 stroke-amber-500" strokeWidth="1.8" strokeLinejoin="round" />
          <rect x="42" y="45" width="20" height="4" rx="2" fill="#F59E0B" />
          <circle cx="96" cy="46" r="16" fill="#F59E0B" />
          <path d="M89 46H103" stroke="white" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    case 'offers-declined':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="28" y="12" width="58" height="60" rx="8" className="fill-white dark:fill-gray-800 stroke-gray-300 dark:stroke-gray-600" strokeWidth="1.5" />
          <rect x="38" y="24" width="30" height="4.5" rx="2.25" fill="#FB7185" />
          <rect x="38" y="34" width="38" height="3.5" rx="1.75" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="38" y="42" width="28" height="3.5" rx="1.75" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="38" y="54" width="22" height="8" rx="3" fill="#FB7185" fillOpacity="0.22" />
          <circle cx="96" cy="50" r="16" fill="#FB7185" />
          <path d="M90 44L102 56M102 44L90 56" stroke="white" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      );

    case 'deal-canceled':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="24" y="48" width="14" height="20" rx="3" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="44" y="34" width="14" height="34" rx="3" fill="#FCA5A5" />
          <rect x="64" y="22" width="14" height="46" rx="3" fill="#EF4444" fillOpacity="0.55" />
          <circle cx="98" cy="42" r="18" fill="#EF4444" />
          <path d="M91 35L105 49M105 35L91 49" stroke="white" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );

    case 'vetted-buyers-by-zip':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="14" y="8" width="112" height="68" rx="8" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.4" />
          {/* Mini strategy toggle at top */}
          <rect x="66" y="13" width="52" height="10" rx="4" className="fill-gray-100 dark:fill-gray-900" />
          <rect x="67.5" y="14.5" width="24" height="7" rx="3" fill="#3B82F6" />
          <rect x="22" y="15.5" width="34" height="4.5" rx="2.25" className="fill-gray-700 dark:fill-gray-200" />
          {/* Zip rows with horizontal blue progress bars */}
          <rect x="22" y="29" width="18" height="3.5" rx="1.75" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="43" y="29" width="26" height="3.5" rx="1.75" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="110" y="29" width="8" height="3.5" rx="1.75" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="22" y="34.5" width="96" height="4.5" rx="2.25" className="fill-gray-100 dark:fill-gray-700" />
          <rect x="22" y="34.5" width="96" height="4.5" rx="2.25" fill="#3B82F6" />

          <rect x="22" y="44" width="18" height="3.5" rx="1.75" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="43" y="44" width="22" height="3.5" rx="1.75" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="110" y="44" width="8" height="3.5" rx="1.75" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="22" y="49.5" width="96" height="4.5" rx="2.25" className="fill-gray-100 dark:fill-gray-700" />
          <rect x="22" y="49.5" width="76" height="4.5" rx="2.25" fill="#3B82F6" />

          <rect x="22" y="59" width="18" height="3.5" rx="1.75" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="43" y="59" width="28" height="3.5" rx="1.75" className="fill-gray-300 dark:fill-gray-600" />
          <rect x="110" y="59" width="8" height="3.5" rx="1.75" className="fill-gray-700 dark:fill-gray-200" />
          <rect x="22" y="64.5" width="96" height="4.5" rx="2.25" className="fill-gray-100 dark:fill-gray-700" />
          <rect x="22" y="64.5" width="54" height="4.5" rx="2.25" fill="#3B82F6" />
        </svg>
      );

    case 'vetted-buyers':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="16" y="8" width="108" height="68" rx="10" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.5" />
          <rect x="25" y="15" width="16" height="16" rx="4.5" fill={accentColor} fillOpacity="0.18" />
          <path d="M33 18.5L37.5 20.3V23.3C37.5 25.8 35.6 27.9 33 28.6C30.4 27.9 28.5 25.8 28.5 23.3V20.3L33 18.5Z" stroke={accentColor} strokeWidth="1.35" strokeLinejoin="round" />
          <rect x="46" y="20.5" width="44" height="4.5" rx="2.25" className="fill-gray-400 dark:fill-gray-500" />
          <rect x="25" y="37" width="26" height="9" rx="2.5" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="56" y="36.5" width="30" height="10" rx="5" fill="#10B981" fillOpacity="0.16" />
          <path d="M62 43L65.5 39.5M65.5 39.5H62.8M65.5 39.5V42.2" stroke="#10B981" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="69" y="40" width="11" height="3.2" rx="1.6" fill="#10B981" />
          <rect x="24" y="54" width="92" height="14" rx="4" className="fill-gray-100 dark:fill-gray-900" />
          <rect x="25.5" y="55.5" width="29" height="11" rx="3" fill="#2563EB" />
          <rect x="33" y="59.5" width="14" height="3" rx="1.5" fill="white" />
          <rect x="61" y="59.5" width="18" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
          <rect x="92" y="59.5" width="15" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
        </svg>
      );

    case 'new-build-buyers':
    case 'renovation-buyers':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="16" y="8" width="108" height="68" rx="10" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.5" />
          <rect x="25" y="15" width="16" height="16" rx="4.5" fill={accentColor} fillOpacity="0.18" />
          <rect x="29" y="19" width="5" height="9" rx="1" stroke={accentColor} strokeWidth="1.3" />
          <rect x="34" y="22" width="4" height="6" rx="0.8" stroke={accentColor} strokeWidth="1.2" />
          <rect x="46" y="20.5" width="46" height="4.5" rx="2.25" className="fill-gray-400 dark:fill-gray-500" />
          <rect x="25" y="37" width="26" height="9" rx="2.5" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="56" y="36.5" width="30" height="10" rx="5" fill="#10B981" fillOpacity="0.16" />
          <path d="M62 43L65.5 39.5M65.5 39.5H62.8M65.5 39.5V42.2" stroke="#10B981" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="69" y="40" width="11" height="3.2" rx="1.6" fill="#10B981" />
          <rect x="24" y="54" width="92" height="14" rx="4" className="fill-gray-100 dark:fill-gray-900" />
          <rect x="25.5" y="55.5" width="44" height="11" rx="3" fill="#2563EB" />
          <rect x="40" y="59.5" width="15" height="3" rx="1.5" fill="white" />
          <rect x="82" y="59.5" width="22" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
        </svg>
      );

    case 'all-buyers':
    case 'repeat-buyers':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="16" y="14" width="108" height="56" rx="10" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.5" />
          <rect x="25" y="23" width="17" height="17" rx="5" fill={accentColor} fillOpacity="0.18" />
          <circle cx="32.2" cy="29.5" r="2.3" stroke={accentColor} strokeWidth="1.4" />
          <path d="M28.5 35.5C28.5 33.8 30.1 32.8 32.2 32.8C34.3 32.8 35.9 33.8 35.9 35.5" stroke={accentColor} strokeWidth="1.4" strokeLinecap="round" />
          <path d="M36.5 29.8C37.5 29.8 38.2 30.5 38.2 31.4" stroke={accentColor} strokeWidth="1.3" strokeLinecap="round" />
          <path d="M37.4 33.4C38.6 33.7 39.4 34.4 39.4 35.5" stroke={accentColor} strokeWidth="1.3" strokeLinecap="round" />
          <rect x="47" y="29" width="46" height="5" rx="2.5" className="fill-gray-400 dark:fill-gray-500" />
          <rect x="25" y="48" width="28" height="10" rx="3" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="59" y="47.5" width="32" height="11" rx="5.5" fill="#10B981" fillOpacity="0.16" />
          <path d="M65.5 54.5L69.5 50.5M69.5 50.5H66.5M69.5 50.5V53.5" stroke="#10B981" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="73" y="51.2" width="12" height="3.5" rx="1.75" fill="#10B981" />
        </svg>
      );

    case 'buyer-investment-strategy':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="26" y="6" width="88" height="72" rx="9" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.4" />
          <rect x="34" y="12" width="42" height="4" rx="2" className="fill-gray-700 dark:fill-gray-200" />
          <circle cx="70" cy="36" r="14" className="stroke-slate-500" strokeWidth="5.5" />
          <circle
            cx="70"
            cy="36"
            r="14"
            stroke="#3B82F6"
            strokeWidth="5.5"
            strokeDasharray="55 88"
            transform="rotate(-90 70 36)"
          />
          <circle
            cx="70"
            cy="36"
            r="14"
            stroke="#10B981"
            strokeWidth="5.5"
            strokeDasharray="17 88"
            strokeDashoffset="-55"
            transform="rotate(-90 70 36)"
          />
          <circle
            cx="70"
            cy="36"
            r="14"
            stroke="#F59E0B"
            strokeWidth="5.5"
            strokeDasharray="9 88"
            strokeDashoffset="-72"
            transform="rotate(-90 70 36)"
          />
          <rect x="61" y="33" width="18" height="5" rx="2" className="fill-gray-800 dark:fill-gray-100" />
          <circle cx="37" cy="59" r="2" fill="#3B82F6" />
          <rect x="42" y="57.5" width="28" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
          <rect x="94" y="57.5" width="12" height="3" rx="1.5" className="fill-gray-700 dark:fill-gray-200" />
          <circle cx="37" cy="67.5" r="2" fill="#10B981" />
          <rect x="42" y="66" width="32" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
          <rect x="96" y="66" width="10" height="3" rx="1.5" className="fill-gray-700 dark:fill-gray-200" />
        </svg>
      );

    case 'buyer-classification':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="26" y="6" width="88" height="72" rx="9" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.4" />
          <rect x="34" y="12" width="44" height="4" rx="2" className="fill-gray-700 dark:fill-gray-200" />
          <circle cx="70" cy="36" r="14" stroke="#94A3B8" strokeWidth="5.5" />
          <circle
            cx="70"
            cy="36"
            r="14"
            stroke="#3B82F6"
            strokeWidth="5.5"
            strokeDasharray="30 88"
            strokeDashoffset="-48"
            transform="rotate(-90 70 36)"
          />
          <circle
            cx="70"
            cy="36"
            r="14"
            stroke="#10B981"
            strokeWidth="5.5"
            strokeDasharray="5 88"
            strokeDashoffset="-78"
            transform="rotate(-90 70 36)"
          />
          <circle
            cx="70"
            cy="36"
            r="14"
            stroke="#A855F7"
            strokeWidth="5.5"
            strokeDasharray="4 88"
            strokeDashoffset="-83"
            transform="rotate(-90 70 36)"
          />
          <circle
            cx="70"
            cy="36"
            r="14"
            stroke="#EF4444"
            strokeWidth="5.5"
            strokeDasharray="4 88"
            strokeDashoffset="-87"
            transform="rotate(-90 70 36)"
          />
          <rect x="61" y="33" width="18" height="5" rx="2" className="fill-gray-800 dark:fill-gray-100" />
          <circle cx="37" cy="59" r="2" fill="#94A3B8" />
          <rect x="42" y="57.5" width="26" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
          <rect x="94" y="57.5" width="12" height="3" rx="1.5" className="fill-gray-700 dark:fill-gray-200" />
          <circle cx="37" cy="67.5" r="2" fill="#3B82F6" />
          <rect x="42" y="66" width="30" height="3" rx="1.5" className="fill-gray-400 dark:fill-gray-500" />
          <rect x="96" y="66" width="10" height="3" rx="1.5" className="fill-gray-700 dark:fill-gray-200" />
        </svg>
      );

    case 'off-market-owner-outreach':
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="10" y="10" width="120" height="64" rx="9" className="fill-white dark:fill-gray-800 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1.4" />
          <rect x="17" y="16" width="44" height="4.5" rx="2.25" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="97" y="15" width="26" height="7" rx="3" fill="#0EA5E9" fillOpacity="0.18" stroke="#0EA5E9" strokeWidth="0.9" />
          <rect x="101" y="17.5" width="14" height="2.2" rx="1.1" fill="#0EA5E9" />
          {/* Top 4 metric tiles */}
          <rect x="17" y="27" width="24" height="19" rx="4" className="fill-gray-50 dark:fill-gray-900 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1" />
          <rect x="20.5" y="31" width="12" height="2.5" rx="1.25" fill="#0EA5E9" />
          <rect x="20.5" y="37" width="10" height="5" rx="1.5" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="44.5" y="27" width="24" height="19" rx="4" className="fill-gray-50 dark:fill-gray-900 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1" />
          <rect x="48" y="31" width="12" height="2.5" rx="1.25" fill="#3B82F6" />
          <rect x="48" y="37" width="10" height="5" rx="1.5" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="72" y="27" width="24" height="19" rx="4" className="fill-gray-50 dark:fill-gray-900 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1" />
          <rect x="75.5" y="31" width="12" height="2.5" rx="1.25" fill="#10B981" />
          <rect x="75.5" y="37" width="10" height="5" rx="1.5" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="99.5" y="27" width="24" height="19" rx="4" className="fill-gray-50 dark:fill-gray-900 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1" />
          <rect x="103" y="31" width="12" height="2.5" rx="1.25" fill="#EF4444" />
          <rect x="103" y="37" width="10" height="5" rx="1.5" className="fill-gray-800 dark:fill-gray-100" />
          {/* Bottom 4 metric tiles */}
          <rect x="17" y="49.5" width="24" height="19" rx="4" className="fill-gray-50 dark:fill-gray-900 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1" />
          <rect x="20.5" y="53.5" width="12" height="2.5" rx="1.25" fill="#F97316" />
          <rect x="20.5" y="59.5" width="10" height="5" rx="1.5" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="44.5" y="49.5" width="24" height="19" rx="4" className="fill-gray-50 dark:fill-gray-900 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1" />
          <rect x="48" y="53.5" width="12" height="2.5" rx="1.25" fill="#F59E0B" />
          <rect x="48" y="59.5" width="10" height="5" rx="1.5" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="72" y="49.5" width="24" height="19" rx="4" className="fill-gray-50 dark:fill-gray-900 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1" />
          <rect x="75.5" y="53.5" width="12" height="2.5" rx="1.25" fill="#FB7185" />
          <rect x="75.5" y="59.5" width="10" height="5" rx="1.5" className="fill-gray-800 dark:fill-gray-100" />
          <rect x="99.5" y="49.5" width="24" height="19" rx="4" className="fill-gray-50 dark:fill-gray-900 stroke-gray-200 dark:stroke-gray-700" strokeWidth="1" />
          <rect x="103" y="53.5" width="12" height="2.5" rx="1.25" fill="#14B8A6" />
          <rect x="103" y="59.5" width="10" height="5" rx="1.5" className="fill-gray-800 dark:fill-gray-100" />
        </svg>
      );

    default:
      return (
        <svg viewBox="0 0 140 84" className="w-full h-full max-w-[140px]" fill="none" aria-hidden="true">
          <rect x="24" y="18" width="92" height="48" rx="8" fill={accentColor} fillOpacity="0.18" stroke={accentColor} strokeWidth="1.6" />
          <circle cx="70" cy="42" r="12" fill={accentColor} />
        </svg>
      );
  }
};
