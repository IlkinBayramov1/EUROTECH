import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { adminService } from '@/shared/api/services/admin.service';
import type { AdminGlobalSearchResponse } from '@/shared/types/admin.types';

interface AdminGlobalSearchProps {
  canViewDossiers: boolean;
}

export default function AdminGlobalSearch({ canViewDossiers }: AdminGlobalSearchProps) {
  const navigate = useNavigate();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const seqRef = useRef(0);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AdminGlobalSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  // Close dropdown on outside click or Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Live debounced global search
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults(null);
      setLoading(false);
      return;
    }

    const reqSeq = ++seqRef.current;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await adminService.globalSearch(trimmed, 6);
        if (reqSeq !== seqRef.current) return;
        setResults(res.data || null);
        setOpen(true);
      } catch {
        if (reqSeq !== seqRef.current) return;
        setResults(null);
      } finally {
        if (reqSeq === seqRef.current) setLoading(false);
      }
    }, 240);

    return () => window.clearTimeout(timer);
  }, [query]);

  const navigateAndClose = (url: string) => {
    setOpen(false);
    navigate(url);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    const encoded = encodeURIComponent(trimmed);
    const sections = results?.sections;

    // Prioritize All Dossiers whenever dossiers matched or when user can view dossiers and no other single section exclusively matched
    if (sections) {
      if (sections.dossiers.length > 0 && canViewDossiers) {
        navigateAndClose(`/admin/dossiers?search=${encoded}`);
        return;
      }
      if (sections.appointments.length > 0) {
        navigateAndClose(`/admin/appointments?tab=BOOKINGS&search=${encoded}`);
        return;
      }
      if (sections.users.length > 0) {
        const firstTab = sections.users[0].accountCategory === 'STAFF' ? 'STAFF' : 'PORTAL_USERS';
        navigateAndClose(`/admin/users?tab=${firstTab}&search=${encoded}`);
        return;
      }
      if (sections.promoCodes.length > 0) {
        navigateAndClose(`/admin/promo-codes?search=${encoded}`);
        return;
      }
      if (sections.destinations.length > 0) {
        navigateAndClose(`/admin/destinations/${sections.destinations[0].id}`);
        return;
      }
    }

    if (canViewDossiers) {
      navigateAndClose(`/admin/dossiers?search=${encoded}`);
    }
  };

  const sections = results?.sections;
  const trimmedQuery = query.trim();
  const encodedQuery = encodeURIComponent(trimmedQuery);

  return (
    <div className="admin-global-search-wrap" ref={wrapperRef}>
      <form className="admin-topbar-search" onSubmit={handleSubmit}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          type="text"
          placeholder="Search passport, applicant name, group code, dossier, booking, user, promo..."
          value={query}
          onFocus={() => {
            if (trimmedQuery.length >= 2) setOpen(true);
          }}
          onChange={(e) => setQuery(e.target.value)}
        />
        {loading && <span className="ags-spinner" aria-label="Searching" />}
        {query && (
          <button
            type="button"
            className="ags-clear-btn"
            aria-label="Clear global search"
            onClick={() => {
              setQuery('');
              setResults(null);
              setOpen(false);
            }}
          >
            &times;
          </button>
        )}
      </form>

      {open && trimmedQuery.length >= 2 && (
        <div className="ags-dropdown" role="listbox" aria-label="Global Admin Search Results">
          <div className="ags-dropdown-head">
            <span>
              {loading
                ? `Searching "${trimmedQuery}"...`
                : results && results.totalMatches > 0
                  ? `${results.totalMatches} result${results.totalMatches === 1 ? '' : 's'} for "${trimmedQuery}"`
                  : `No direct matches for "${trimmedQuery}"`}
            </span>
            {canViewDossiers && (
              <button
                type="button"
                className="ags-view-all-btn"
                onClick={() => navigateAndClose(`/admin/dossiers?search=${encodedQuery}`)}
              >
                Search in All Dossiers &rarr;
              </button>
            )}
          </div>

          <div className="ags-dropdown-body">
            {sections && sections.dossiers.length > 0 && (
              <div className="ags-section">
                <div className="ags-section-title">
                  <span>Applications &amp; Groups (All Dossiers)</span>
                  <span className="ags-section-count">{sections.dossiers.length}</span>
                </div>
                {sections.dossiers.map((d) => {
                  const isGroup = d.portalType === 'CORPORATE' || d.portalType === 'GROUP_AGENT' || Boolean(d.groupCode);
                  const firstMatch = d.matchedApplicants?.[0] || null;
                  return (
                    <div
                      key={d.id}
                      className="ags-item"
                      onClick={() => navigateAndClose(`/admin/dossiers?search=${encodedQuery}`)}
                    >
                      <div className="ags-item-main">
                        <div className="ags-item-top">
                          <strong className="ags-code">{d.dossierNumber}</strong>
                          <span className={`ags-tag tag-${d.portalType.toLowerCase()}`}>
                            {d.portalType === 'CORPORATE'
                              ? 'Corporate Group'
                              : d.portalType === 'GROUP_AGENT'
                                ? 'Tour Group'
                                : 'Individual'}
                          </span>
                          <span className="ags-muted">{d.countryName}</span>
                        </div>
                        <div className="ags-item-sub">
                          {isGroup
                            ? `${d.groupName || d.ownerName} (${d.applicantsCount} applicants)`
                            : `${d.primaryApplicantName} · ${d.ownerEmail}`}
                        </div>
                        {d.matchedApplicants && d.matchedApplicants.length > 0 && (
                          <div className="ags-matched-members">
                            {d.matchedApplicants.slice(0, 3).map((m) => (
                              <span key={m.id} className="ags-match-pill">
                                Matched: <strong>{m.fullName}</strong>
                                {m.passportNumber ? ` (${m.passportNumber})` : ''}
                              </span>
                            ))}
                            {d.matchedApplicants.length > 3 && (
                              <span className="ags-match-pill">+{d.matchedApplicants.length - 3} more</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="ags-item-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="ags-quick-btn"
                          onClick={() =>
                            navigateAndClose(
                              firstMatch
                                ? `/admin/dossiers/${d.id}?applicantId=${firstMatch.id}`
                                : `/admin/dossiers/${d.id}`
                            )
                          }
                        >
                          {firstMatch ? 'Open Member' : 'Open Dossier'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {sections && sections.appointments.length > 0 && (
              <div className="ags-section">
                <div className="ags-section-title">
                  <span>Appointments &amp; Bookings</span>
                  <span className="ags-section-count">{sections.appointments.length}</span>
                </div>
                {sections.appointments.map((b) => (
                  <div
                    key={b.id}
                    className="ags-item"
                    onClick={() =>
                      navigateAndClose(`/admin/appointments?tab=BOOKINGS&search=${encodeURIComponent(b.bookingCode || trimmedQuery)}`)
                    }
                  >
                    <div className="ags-item-main">
                      <div className="ags-item-top">
                        <strong className="ags-code">{b.bookingCode}</strong>
                        <span className="ags-tag tag-neutral">{b.groupSize} Pax</span>
                        <span className="ags-muted">
                          {b.slotDate} {b.startTime}
                        </span>
                      </div>
                      <div className="ags-item-sub">
                        {b.ownerName} &middot; {b.countryName} ({b.status})
                      </div>
                      {b.matchedApplicants && b.matchedApplicants.length > 0 && (
                        <div className="ags-matched-members">
                          {b.matchedApplicants.slice(0, 2).map((m) => (
                            <span key={m.id} className="ags-match-pill">
                              Attendee: <strong>{m.fullName}</strong> ({m.passportNumber})
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {sections && sections.users.length > 0 && (
              <div className="ags-section">
                <div className="ags-section-title">
                  <span>Users &amp; Admin Staff</span>
                  <span className="ags-section-count">{sections.users.length}</span>
                </div>
                {sections.users.map((u) => (
                  <div
                    key={u.id}
                    className="ags-item"
                    onClick={() =>
                      navigateAndClose(
                        `/admin/users?tab=${u.accountCategory === 'STAFF' ? 'STAFF' : 'PORTAL_USERS'}&search=${encodeURIComponent(u.email)}`
                      )
                    }
                  >
                    <div className="ags-item-main">
                      <div className="ags-item-top">
                        <strong>{u.fullName}</strong>
                        <span className="ags-tag tag-neutral">{u.role}</span>
                      </div>
                      <div className="ags-item-sub">
                        {u.email}
                        {u.phone ? ` · ${u.phone}` : ''}
                        {u.companyName ? ` · ${u.companyName}` : ''}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {sections && sections.promoCodes.length > 0 && (
              <div className="ags-section">
                <div className="ags-section-title">
                  <span>Promo Codes</span>
                  <span className="ags-section-count">{sections.promoCodes.length}</span>
                </div>
                {sections.promoCodes.map((p) => (
                  <div
                    key={p.id}
                    className="ags-item"
                    onClick={() => navigateAndClose(`/admin/promo-codes?search=${encodeURIComponent(p.code)}`)}
                  >
                    <div className="ags-item-main">
                      <div className="ags-item-top">
                        <strong className="ags-code">{p.code}</strong>
                        <span className="ags-tag tag-neutral">{p.status}</span>
                      </div>
                      <div className="ags-item-sub">
                        {p.title} &middot;{' '}
                        {p.discountType === 'PERCENTAGE' ? `${p.discountValue}%` : `EUR ${p.discountValue}`}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {sections && sections.destinations.length > 0 && (
              <div className="ags-section">
                <div className="ags-section-title">
                  <span>Destinations</span>
                  <span className="ags-section-count">{sections.destinations.length}</span>
                </div>
                {sections.destinations.map((c) => (
                  <div
                    key={c.id}
                    className="ags-item"
                    onClick={() => navigateAndClose(`/admin/destinations/${c.id}`)}
                  >
                    <div className="ags-item-main">
                      <div className="ags-item-top">
                        <strong className="ags-code">{c.code}</strong>
                        <strong>{c.nameEn}</strong>
                        {c.isSchengen && <span className="ags-tag tag-neutral">Schengen</span>}
                      </div>
                      {c.nameAz && c.nameAz !== c.nameEn && <div className="ags-item-sub">{c.nameAz}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!loading && results && results.totalMatches === 0 && (
              <div className="ags-empty">
                No matching applications, applicants, bookings, users, promo codes, or destinations found for &ldquo;
                {trimmedQuery}&rdquo;.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
