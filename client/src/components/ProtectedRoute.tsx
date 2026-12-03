import type { ReactNode } from 'react';
import { useAuth } from '../context/AuthContext';
import { MembersOnly } from '../context/RegisterPrompt';
import { useI18n } from '../i18n';
import type { RoleType } from '../types';

export function ProtectedRoute({ role, children }: { role: RoleType; children: ReactNode }) {
  const { user, loading } = useAuth();
  const { t } = useI18n();
  if (loading) return <p className="text-sm text-[#6d645b]">{t.protectedRoute.checking}</p>;
  if (!user) return <MembersOnly>{children}</MembersOnly>;
  if (user.roleType !== role) {
    return (
      <section className="rounded-3xl border border-[#1c1915]/10 bg-white/70 p-8">
        <h1 className="display text-3xl">{t.protectedRoute.otherRole}</h1>
        <p className="mt-3 max-w-xl text-[#5c534b]">
          {role === 'Admin' ? t.protectedRoute.adminOnly : t.protectedRoute.collectorOnly}
        </p>
      </section>
    );
  }
  return children;
}
