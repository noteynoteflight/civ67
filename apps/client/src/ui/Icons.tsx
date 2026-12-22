import type { CSSProperties } from 'react';
import type { NationId, UnitTypeId } from '@veka/content';

export type IconName =
  | 'gold'
  | 'science'
  | 'culture'
  | 'food'
  | 'production'
  | 'happy'
  | 'unhappy'
  | 'goldenAge'
  | 'city'
  | 'capital'
  | 'army'
  | 'trophy'
  | 'chat'
  | 'bell'
  | 'diplomacy'
  | 'help'
  | 'settings'
  | 'target'
  | 'shield'
  | 'fortify'
  | 'heal'
  | 'compass'
  | 'skip'
  | 'promote'
  | 'upgrade'
  | 'flag'
  | 'lock'
  | 'unlock'
  | 'ruins'
  | 'timer'
  | 'users'
  | 'plus'
  | 'minus'
  | 'resource'
  | 'yields'
  | 'close'
  | 'play'
  | 'crown'
  | 'check'
  | 'alert'
  | 'arrowUp'
  | 'arrowDown'
  | 'next'
  | 'wonder'
  | 'project'
  | 'scroll'
  | 'war'
  | 'peace'
  | 'move'
  | 'spark'
  | 'info'
  | 'copy'
  | 'journal'
  | 'road'
  | 'buy'
  | 'menu'
  | 'arrowRight'
  | 'chevronLeft'
  | 'chevronRight'
  | 'landmark';

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
  strokeWidth?: number;
}

export function Icon({ name, size = 16, className, style, strokeWidth = 1.75 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style }}
      aria-hidden="true"
    >
      {renderIconPath(name)}
    </svg>
  );
}

function renderIconPath(name: IconName) {
  switch (name) {
    case 'gold':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="4.8" />
          <path d="M12 7.2v9.6M9.5 10.2h5M9.5 13.8h5" strokeWidth="1.25" />
        </>
      );
    case 'science':
      return (
        <>
          <path d="M9.5 3.5h5" />
          <path d="M10.2 3.5v5.8L5.4 18a2 2 0 0 0 1.75 2.95h9.7A2 2 0 0 0 18.6 18l-4.8-8.7V3.5" />
          <path d="M7.5 15.2h9" />
          <circle cx="10.8" cy="17.8" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="13.8" cy="16.9" r="0.6" fill="currentColor" stroke="none" />
        </>
      );
    case 'culture':
      return (
        <>
          <path d="M4 9.5 12 4l8 5.5" />
          <path d="M5.5 9.5h13" />
          <path d="M7.5 9.5v8M12 9.5v8M16.5 9.5v8" />
          <path d="M4.5 19.5h15M5.5 17.5h13" />
        </>
      );
    case 'food':
      return (
        <>
          <path d="M12 20.5V7" />
          <path d="M12 10.5c-2.5 0-4.2-1.8-4.2-4.2 2.4 0 4.2 1.8 4.2 4.2Z" />
          <path d="M12 10.5c2.5 0 4.2-1.8 4.2-4.2-2.4 0-4.2 1.8-4.2 4.2Z" />
          <path d="M12 15c-2.6 0-4.5-1.9-4.5-4.4 2.6 0 4.5 1.9 4.5 4.4Z" />
          <path d="M12 15c2.6 0 4.5-1.9 4.5-4.4-2.6 0-4.5 1.9-4.5 4.4Z" />
          <path d="M12 6.8 12 3.5" />
        </>
      );
    case 'production':
      return (
        <>
          <path d="M14.5 5.2 18.8 9.5l-2.4 2.4-4.3-4.3Z" />
          <path d="M13 8.8 5 16.8a1.4 1.4 0 0 0 2 2l8-8" />
          <path d="M16.2 3.5 20.5 7.8" />
        </>
      );
    case 'happy':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M8.8 14.2a4 4 0 0 0 6.4 0" />
          <circle cx="9.2" cy="10" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="14.8" cy="10" r="0.9" fill="currentColor" stroke="none" />
        </>
      );
    case 'unhappy':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M8.8 15.8a4 4 0 0 1 6.4 0" />
          <circle cx="9.2" cy="10" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="14.8" cy="10" r="0.9" fill="currentColor" stroke="none" />
        </>
      );
    case 'goldenAge':
      return (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 3.5v2.5M12 18v2.5M3.5 12H6M18 12h2.5M6 6l1.8 1.8M16.2 16.2 18 18M18 6l-1.8 1.8M7.8 16.2 6 18" />
        </>
      );
    case 'city':
      return (
        <>
          <path d="M3.5 20h17" />
          <path d="M5 20V11l4-2.5V20" />
          <path d="M9 20V7l3-3 3 3v13" />
          <path d="M15 20v-9l4 2v7" />
          <path d="M11 11h2M11 14.5h2" />
        </>
      );
    case 'capital':
      return (
        <path d="m12 3.5 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8Z" />
      );
    case 'army':
    case 'war':
      return (
        <>
          <path d="M5 19 18.5 5.5" />
          <path d="M15.2 4.8h4v4" />
          <path d="m5 15 4 4" />
          <path d="M19 19 5.5 5.5" />
          <path d="M8.8 4.8h-4v4" />
          <path d="m19 15-4 4" />
        </>
      );
    case 'trophy':
    case 'wonder':
      return (
        <>
          <path d="M8 4.5h8v5a4 4 0 0 1-8 0Z" />
          <path d="M8 6.5H5.2a2.5 2.5 0 0 0 2.6 3.5" />
          <path d="M16 6.5h2.8a2.5 2.5 0 0 1-2.6 3.5" />
          <path d="M12 13.5v4" />
          <path d="M8.5 20h7M9.5 17.5h5" />
        </>
      );
    case 'chat':
      return (
        <path d="M4.5 6.5A2 2 0 0 1 6.5 4.5h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.5 3.5v-3.5a2 2 0 0 1-2-2Z" />
      );
    case 'bell':
      return (
        <>
          <path d="M6.5 16.5h11l-1.4-2.2V10a4.1 4.1 0 1 0-8.2 0v4.3Z" />
          <path d="M10.2 19a2 2 0 0 0 3.6 0" />
          <path d="M12 4.2v1.6" />
        </>
      );
    case 'diplomacy':
      return (
        <>
          <path d="M3.5 11.5 8 7h3.5l1.5 1.5L15.5 7H20.5" />
          <path d="M3.5 11.5 8 16l2.5 2.5a1.5 1.5 0 0 0 2.1 0l4.9-4.9" />
          <path d="m11 10.5 2.5 2.5" />
          <path d="m14.5 12 3.5-3.5 2.5 3" />
        </>
      );
    case 'help':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M9.7 9.4a2.4 2.4 0 1 1 3.7 2c-.9.6-1.4 1.1-1.4 2.1" />
          <circle cx="12" cy="16.8" r="0.8" fill="currentColor" stroke="none" />
        </>
      );
    case 'settings':
      return (
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 3.2v2.2M12 18.6v2.2M3.2 12h2.2M18.6 12h2.2M5.8 5.8l1.6 1.6M16.6 16.6l1.6 1.6M18.2 5.8l-1.6 1.6M7.4 16.6l-1.6 1.6" />
        </>
      );
    case 'target':
      return (
        <>
          <circle cx="12" cy="12" r="7.5" />
          <circle cx="12" cy="12" r="3.2" />
          <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
        </>
      );
    case 'shield':
    case 'fortify':
      return (
        <path d="M12 3.5 19 6.2v5.4c0 4.6-3 7.6-7 8.9-4-1.3-7-4.3-7-8.9V6.2Z" />
      );
    case 'heal':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 8v8M8 12h8" />
        </>
      );
    case 'compass':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="m15.6 8.4-2.1 5.1-5.1 2.1 2.1-5.1Z" />
        </>
      );
    case 'skip':
      return (
        <>
          <path d="M6 6.5v11L13.5 12Z" />
          <path d="M16.5 6.5v11" />
        </>
      );
    case 'promote':
      return (
        <>
          <path d="m6.5 13.5 5.5-5.5 5.5 5.5" />
          <path d="m8 18 4-4 4 4" />
        </>
      );
    case 'upgrade':
      return (
        <>
          <path d="M12 18.5V5.5" />
          <path d="m7 10.5 5-5 5 5" />
          <path d="M7.5 19.5h9" />
        </>
      );
    case 'flag':
      return (
        <>
          <path d="M6 20.5V4" />
          <path d="M6 5h11.5l-2.5 4 2.5 4H6" />
        </>
      );
    case 'lock':
      return (
        <>
          <rect x="6" y="11" width="12" height="9" rx="1.8" />
          <path d="M8.5 11V8.2a3.5 3.5 0 0 1 7 0V11" />
        </>
      );
    case 'unlock':
      return (
        <>
          <rect x="6" y="11" width="12" height="9" rx="1.8" />
          <path d="M8.5 11V8.2a3.5 3.5 0 0 1 6.7-1.4" />
        </>
      );
    case 'ruins':
      return (
        <>
          <path d="M4.5 19.5h15" />
          <path d="M6.5 19.5V10l5.5-5 5.5 5v9.5" />
          <path d="M10 19.5v-5a2 2 0 1 1 4 0v5" />
          <path d="M8.5 9.5h7" />
        </>
      );
    case 'timer':
      return (
        <>
          <circle cx="12" cy="12.5" r="7.5" />
          <path d="M12 8.5v4l2.8 2" />
          <path d="M9.5 3h5" />
        </>
      );
    case 'users':
      return (
        <>
          <circle cx="9.2" cy="8.5" r="3" />
          <path d="M4 19a5.2 5.2 0 0 1 10.4 0" />
          <circle cx="16.5" cy="9.5" r="2.2" />
          <path d="M15.8 14.3a4.3 4.3 0 0 1 4.2 4.2" />
        </>
      );
    case 'plus':
      return <path d="M12 5.5v13M5.5 12h13" />;
    case 'minus':
      return <path d="M5.5 12h13" />;
    case 'resource':
      return <path d="m12 3.5 7.5 8.5-7.5 8.5L4.5 12Z" />;
    case 'yields':
      return (
        <>
          <path d="M4.5 7h15M4.5 12h10M4.5 17h13" />
          <circle cx="18.2" cy="12" r="1.4" />
        </>
      );
    case 'close':
      return <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />;
    case 'play':
      return <path d="M7.5 5.5v13l11-6.5Z" />;
    case 'crown':
      return (
        <>
          <path d="m4.5 17.5-1.2-9 4.7 3.6L12 5.5l4 6.6 4.7-3.6-1.2 9Z" />
          <path d="M5 20h14" />
        </>
      );
    case 'check':
      return <path d="m5.5 12.5 4.2 4.2L18.5 7.5" />;
    case 'alert':
      return (
        <>
          <path d="M12 4 3.5 19h17Z" />
          <path d="M12 10v4.2" />
          <circle cx="12" cy="16.7" r="0.7" fill="currentColor" stroke="none" />
        </>
      );
    case 'arrowUp':
      return (
        <>
          <path d="M12 19V5.5" />
          <path d="m7 10.5 5-5 5 5" />
        </>
      );
    case 'arrowDown':
      return (
        <>
          <path d="M12 5v13.5" />
          <path d="m7 13.5 5 5 5-5" />
        </>
      );
    case 'next':
      return <path d="m8 6 6 6-6 6M14.5 6l5 6-5 6" />;
    case 'project':
      return (
        <>
          <path d="M12 3.5 19 8v8l-7 4.5L5 16V8Z" />
          <path d="M12 12 19 8M12 12v8.5M12 12 5 8" />
        </>
      );
    case 'scroll':
    case 'journal':
      return (
        <>
          <path d="M6.5 4.5h11a1.5 1.5 0 0 1 1.5 1.5v12a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2Z" />
          <path d="M8.5 9h7M8.5 12.5h7M8.5 16h4.5" />
        </>
      );
    case 'peace':
      return (
        <>
          <path d="M6 17.5c4.5-1.5 8.5-5.5 11.5-11.5" />
          <path d="M10.5 11.5c-.5-2.3.5-4.4 2.5-5.2.5 2.3-.5 4.4-2.5 5.2Z" />
          <path d="M13 13.5c2.2-.3 4 .8 4.6 2.8-2.2.3-4-.8-4.6-2.8Z" />
        </>
      );
    case 'move':
      return (
        <>
          <path d="M5 12h14" />
          <path d="m14 7 5 5-5 5" />
        </>
      );
    case 'spark':
      return (
        <path d="m12 3.5 1.8 5.7 5.7 1.8-5.7 1.8L12 18.5l-1.8-5.7L4.5 11l5.7-1.8Z" />
      );
    case 'info':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 11v5.5" />
          <circle cx="12" cy="7.8" r="0.8" fill="currentColor" stroke="none" />
        </>
      );
    case 'copy':
      return (
        <>
          <rect x="8.5" y="8.5" width="11" height="11" rx="1.5" />
          <path d="M5.5 15.5H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h9A1.5 1.5 0 0 1 15.5 5v.5" />
        </>
      );
    case 'road':
      return (
        <>
          <path d="M6.5 20 9.5 4M17.5 20 14.5 4" />
          <path d="M12 6v2.5M12 11v2.5M12 16v2.5" />
        </>
      );
    case 'buy':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7v10M9.3 9.7c0-1.1 1.2-1.9 2.7-1.9s2.7.8 2.7 1.9c0 2.1-5.4 1.6-5.4 3.9 0 1.1 1.2 1.9 2.7 1.9s2.7-.8 2.7-1.9" />
        </>
      );
    case 'chevronLeft':
      return <path d="m14.5 6.5-5.5 5.5 5.5 5.5" />;
    case 'menu':
      return <path d="M4 7h16M4 12h16M4 17h16" />;
    case 'arrowRight':
      return <path d="M5 12h14M13 6l6 6-6 6" />;
    case 'chevronRight':
      return <path d="m9.5 6.5 5.5 5.5-5.5 5.5" />;
    case 'landmark':
      return (
        <>
          <path d="M3.5 19.5h17" />
          <path d="m5 19.5 5-10 3 5 2.5-3.5L20 19.5" />
          <path d="M10 9.5 11.2 12H8.8Z" fill="currentColor" stroke="none" />
        </>
      );
  }
}

/** Crisp geometric emblem for each nation (zero emojis) */
export function NationCrest({ nation, color, size = 20 }: { nation: NationId; color: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle' }}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10.2" fill="rgba(12, 19, 22, 0.85)" stroke={color} strokeWidth="1.6" />
      <g stroke={color} fill={color} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        {nation === 'rome' && (
          <>
            <path d="M7.5 16.5c-1.8-2.2-1.8-6.4.4-8.7" fill="none" />
            <path d="M16.5 16.5c1.8-2.2 1.8-6.4-.4-8.7" fill="none" />
            <path d="M12 6.5v10.5M9.5 9.2h5" fill="none" />
          </>
        )}
        {nation === 'egypt' && (
          <>
            <path d="m12 6 5.8 10.2H6.2Z" fill="none" />
            <circle cx="12" cy="12.5" r="1.4" stroke="none" />
          </>
        )}
        {nation === 'greece' && (
          <>
            <path d="M7.5 16.5h9M8.5 7.5h7" fill="none" />
            <path d="M9.5 7.5v9M12 7.5v9M14.5 7.5v9" fill="none" />
          </>
        )}
        {nation === 'persia' && (
          <>
            <circle cx="12" cy="12" r="2.7" fill="none" />
            <path d="M12 5.2v2.4M12 16.4v2.4M5.2 12h2.4M16.4 12h2.4M7.2 7.2l1.7 1.7M15.1 15.1l1.7 1.7M16.8 7.2l-1.7 1.7M8.9 15.1l-1.7 1.7" fill="none" />
          </>
        )}
        {nation === 'china' && (
          <>
            <path d="M6.5 15.5h11M8 12h8M9.5 8.5h5" fill="none" />
            <path d="M12 6v12" fill="none" />
          </>
        )}
        {nation === 'japan' && (
          <>
            <circle cx="12" cy="12" r="4.1" stroke="none" />
          </>
        )}
        {nation === 'mali' && (
          <>
            <path d="m12 5.8 5.2 6.2-5.2 6.2L6.8 12Z" fill="none" />
            <circle cx="12" cy="12" r="1.6" stroke="none" />
          </>
        )}
        {nation === 'england' && (
          <>
            <path d="m6.5 15.5-.8-6.2 3.3 2.5L12 7l3 4.8 3.3-2.5-.8 6.2Z" fill="none" />
          </>
        )}
        {nation === 'russia' && (
          <>
            <path d="M12 5.2v13.6M8.2 9h7.6" fill="none" />
            <path d="m12 5.2 2.4 2.4L12 10l-2.4-2.4Z" fill="none" />
            <path d="m8.2 15.5 3.8-2 3.8 2" fill="none" />
          </>
        )}
        {nation === 'germany' && (
          <>
            <path d="M12 6v12M6 12h12" fill="none" strokeWidth="2.1" />
            <path d="M10 6.5h4M10 17.5h4M6.5 10v4M17.5 10v4" fill="none" />
          </>
        )}
        {nation === 'france' && (
          <>
            <path d="M12 17.5V6.5" fill="none" />
            <path d="M12 12c-3.5-2-4.8-0.6-3.6 2.2 1 .8 2.4.6 3.6-.7" fill="none" />
            <path d="M12 12c3.5-2 4.8-0.6 3.6 2.2-1 .8-2.4.6-3.6-.7" fill="none" />
            <path d="M8.8 14.8h6.4" fill="none" />
          </>
        )}
        {nation === 'arabia' && (
          <>
            <path d="M14.5 7.2a5.5 5.5 0 1 0 0 9.6 4.4 4.4 0 1 1 0-9.6Z" fill="none" />
            <circle cx="15.8" cy="12" r="1.2" stroke="none" />
          </>
        )}
        {nation === 'babylon' && (
          <>
            <path d="M7.5 17V9.5a4.5 4.5 0 0 1 9 0V17" fill="none" />
            <path d="M6.2 17h11.6M9.8 17v-4.2a2.2 2.2 0 0 1 4.4 0V17" fill="none" />
          </>
        )}
        {nation === 'korea' && (
          <>
            <circle cx="12" cy="12" r="4.6" fill="none" />
            <path d="M7.4 12a2.3 2.3 0 0 1 4.6 0 2.3 2.3 0 0 0 4.6 0" fill="none" />
          </>
        )}
        {nation === 'aztec' && (
          <>
            <path d="m12 5.6 6.4 6.4-6.4 6.4L5.6 12Z" fill="none" />
            <path d="m12 8.4 3.6 3.6-3.6 3.6-3.6-3.6Z" fill="none" />
            <circle cx="12" cy="12" r="1.1" stroke="none" />
          </>
        )}
        {nation === 'america' && (
          <>
            <path d="m12 5.8 1.9 4 4.4.6-3.2 3.1.8 4.4-3.9-2.1-3.9 2.1.8-4.4-3.2-3.1 4.4-.6Z" fill="none" />
          </>
        )}
      </g>
    </svg>
  );
}

/** Crisp unit silhouette vector icon for context portrait and production cards */
export function UnitGlyph({ type, size = 18 }: { type: UnitTypeId | string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle' }}
      aria-hidden="true"
    >
      {type === 'settler' && (
        <>
          <path d="M5 18.5h14" />
          <path d="m6.5 18.5 5.5-10 5.5 10" />
          <path d="M12 8.5V4.5l3.5 1.8L12 8" />
        </>
      )}
      {type === 'scout' && (
        <>
          <circle cx="12" cy="12" r="7.5" />
          <path d="m15.2 8.8-1.9 4.5-4.5 1.9 1.9-4.5Z" />
        </>
      )}
      {type === 'warrior' && (
        <>
          <path d="M6.5 17.5 16.5 7.5" />
          <path d="M14 6h4v4" />
          <path d="m6 14 4 4" />
          <path d="M17.5 17.5 7.5 7.5" />
        </>
      )}
      {type === 'archer' && (
        <>
          <path d="M8.5 4.8c5.6 1.5 5.6 12.9 0 14.4" />
          <path d="M8.5 4.8v14.4" strokeWidth="1.2" />
          <path d="M5 12h13.5" />
          <path d="m15.8 9.2 3 2.8-3 2.8" />
        </>
      )}
      {type === 'swordsman' && (
        <>
          <path d="M12 3.8v13" />
          <path d="M8.2 13.5h7.6" />
          <path d="M12 16.8v3.4" />
          <path d="M10.4 7.5 12 3.8l1.6 3.7" />
        </>
      )}
      {type === 'ship' && (
        <>
          <path d="M4.5 15.8h15l-2 3.7h-11Z" />
          <path d="M12 15.8V5.5" />
          <path d="M12 6.2c4 1 5.6 3.5 6 7H12" />
        </>
      )}
      {type === 'cavalry' && (
        <>
          <path d="M5 18.5h14" />
          <path d="M8 18.5v-6l4.5-6.5 4 3.5-2.5 2.5 1.5 6.5" />
          <circle cx="13.2" cy="8.5" r="0.6" fill="currentColor" stroke="none" />
        </>
      )}
      {type === 'catapult' && (
        <>
          <path d="M4.5 16.5h15" />
          <circle cx="7.5" cy="18" r="2" />
          <circle cx="16.5" cy="18" r="2" />
          <path d="M14 16.5 8 7.5" />
          <circle cx="7.2" cy="6.4" r="1.8" />
        </>
      )}
      {type === 'infantry' && (
        <>
          <path d="M6 18 17.5 6.5" />
          <path d="M15.8 5.2l3 3" />
          <path d="M5 14.5l4.5 4.5" />
          <circle cx="17" cy="16" r="2.5" />
        </>
      )}
      {type === 'artillery' && (
        <>
          <circle cx="9.5" cy="17" r="3" />
          <path d="M11 15 19.5 6.5" strokeWidth="2.4" />
          <path d="M4.5 17h2" />
        </>
      )}
      {type === 'tank' && (
        <>
          <rect x="4" y="13.5" width="16" height="5" rx="2.5" />
          <path d="M7.5 13.5 9 9.5h6l1.5 4" />
          <path d="M15 11.2h5.5" />
        </>
      )}
      {!['settler', 'scout', 'warrior', 'archer', 'swordsman', 'ship', 'cavalry', 'catapult', 'infantry', 'artillery', 'tank'].includes(type) && (
        <circle cx="12" cy="12" r="5" />
      )}
    </svg>
  );
}
