import React, {type ReactNode} from 'react';

export default function BrandMark({inverse = false}: {inverse?: boolean}): ReactNode {
  return (
    <span className={`impulse-brand-mark${inverse ? ' impulse-brand-mark--inverse' : ''}`} aria-hidden="true">
      <svg className="impulse-brand-mark__glyph" viewBox="0 0 32 32" fill="none" focusable="false">
        <path d="M5 21h6.5M20.5 11H27" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <rect x="11.5" y="7.5" width="9" height="17" rx="2.5" stroke="currentColor" strokeWidth="2" />
        <path d="M16 11v10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="5" cy="21" r="2" className="impulse-brand-mark__signal" />
        <path d="m25 9 2 2-2 2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
