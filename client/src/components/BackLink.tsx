import type { MouseEvent } from 'react';
import { Link } from 'react-router-dom';

/** The "← Back to …" link above a detail page's title (catalog card page, marketplace listing page). */
export function BackLink({ to, label, onClick }: { to: string; label: string; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  return (
    <Link
      to={to}
      onClick={onClick}
      className="group inline-flex items-center gap-2 rounded-full border border-[#9a6b2f]/30 bg-white/70 py-1.5 pl-2.5 pr-4 text-sm font-medium text-[#7a521f] shadow-sm transition hover:border-[#9a6b2f]/60 hover:bg-white hover:text-[#5c3d15]"
    >
      <span
        aria-hidden="true"
        className="grid h-6 w-6 place-items-center rounded-full bg-[#9a6b2f]/10 text-base leading-none transition group-hover:-translate-x-0.5 group-hover:bg-[#9a6b2f]/20"
      >
        ←
      </span>
      {label}
    </Link>
  );
}
