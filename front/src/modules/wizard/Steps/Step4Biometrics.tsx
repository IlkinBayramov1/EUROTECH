import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { vcmsApi } from '@/modules/admin/api/vcmsApi';

interface Step4Props {
  data: {
    country?: string;
    countryId?: string;
    visaTypeId?: string;
    visaTypeName?: string;
    visaPurposeId?: string;
    visaPurposeName?: string;
    providerId?: string;
    visaCenter: string;
    appointmentDate: string;
    appointmentTime: string;
    timeSlotId?: string;
    applicants?: any[];
  };
  updateData: (field: string, value: any) => void;
}

interface PublishedSlot {
  id: string;
  slotDate: string;
  date: string;
  startTime: string;
  capacity: number;
  bookedCount: number;
  availableCapacity: number;
  location: string;
  timezone?: string;
  providerId?: string | null;
  provider?: {
    id: string;
    displayName: string;
    providerType: string;
    timezone?: string;
  } | null;
}

interface ProviderOption {
  id: string;
  displayName: string;
  providerType: string;
  timezone?: string;
  openSlotsCount: number;
  openDatesCount: number;
  visaApplicationCentre?: { address?: string; telephone?: string } | null;
  embassy?: { address?: string; telephone?: string } | null;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMonthKeyLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return `${SHORT_MONTH_NAMES[m - 1] || m} ${y}`;
}

function formatReadableDate(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function getLocalTodayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function Step4Biometrics({ data, updateData }: Step4Props) {
  const groupSize = Math.max(1, data.applicants?.length || 1);

  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [allOpenSlots, setAllOpenSlots] = useState<PublishedSlot[]>([]);
  const [serverToday, setServerToday] = useState<string>(getLocalTodayStr());
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [viewYear, setViewYear] = useState<number>(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => new Date().getMonth()); // 0..11

  const fetchOpenAvailability = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await vcmsApi.getCustomerPublishedSlots({
        countryId: data.countryId || undefined,
        visaTypeId: data.visaTypeId || undefined,
        visaPurposeId: data.visaPurposeId || undefined,
        groupSize,
      });

      const designated: ProviderOption | null = res.data?.designatedProvider || null;
      const fetchedProviders: ProviderOption[] = designated
        ? [designated]
        : (res.data?.providers || []);
      const fetchedSlots: PublishedSlot[] = (res.data?.slots || []).filter(
        (s: PublishedSlot) => {
          if (designated && s.providerId && s.providerId !== designated.id) return false;
          return Number(s.availableCapacity ?? (s.capacity - s.bookedCount)) >= groupSize;
        }
      );
      const todayFromServer: string = res.data?.serverToday || getLocalTodayStr();

      setProviders(fetchedProviders);
      setAllOpenSlots(fetchedSlots);
      setServerToday(todayFromServer);

      // Resolve active provider: keep current if still valid, else choose first provider with open slots
      let resolvedProvider = fetchedProviders.find((p) => p.id === data.providerId);
      if (!resolvedProvider) {
        resolvedProvider =
          fetchedProviders.find((p) => (p.openSlotsCount || 0) > 0) ||
          fetchedProviders[0];
      }

      const resolvedProviderId = resolvedProvider?.id || '';
      if (resolvedProvider) {
        if (data.providerId !== resolvedProvider.id) {
          updateData('providerId', resolvedProvider.id);
        }
        if (data.visaCenter !== resolvedProvider.displayName) {
          updateData('visaCenter', resolvedProvider.displayName);
        }
      } else {
        if (data.providerId) updateData('providerId', '');
        if (data.visaCenter) updateData('visaCenter', '');
      }

      const scopedSlots = resolvedProviderId
        ? fetchedSlots.filter((s) => s.providerId === resolvedProviderId)
        : fetchedSlots;

      // Validate previously chosen timeSlotId against live open slots (e.g. if groupSize increased or slot filled)
      const currentSlotStillValid = data.timeSlotId
        ? scopedSlots.find((s) => s.id === data.timeSlotId)
        : null;

      if (currentSlotStillValid) {
        const validDate = currentSlotStillValid.slotDate || currentSlotStillValid.date.slice(0, 10);
        const [vy, vm] = validDate.split('-').map(Number);
        if (vy && vm) {
          setViewYear(vy);
          setViewMonth(vm - 1);
        }
      } else {
        // Clear stale or invalid timeSlotId / appointmentTime
        if (data.timeSlotId) updateData('timeSlotId', '');
        if (data.appointmentTime) updateData('appointmentTime', '');

        if (scopedSlots.length > 0) {
          // Preserve date only if it still has open slots, else highlight earliest open date
          const hasCurrentDate =
            data.appointmentDate &&
            scopedSlots.some((s) => (s.slotDate || s.date.slice(0, 10)) === data.appointmentDate);
          const targetDate = hasCurrentDate
            ? data.appointmentDate
            : scopedSlots[0].slotDate || scopedSlots[0].date.slice(0, 10);

          if (!hasCurrentDate) {
            updateData('appointmentDate', targetDate);
          }

          const [vy, vm] = targetDate.split('-').map(Number);
          if (vy && vm) {
            setViewYear(vy);
            setViewMonth(vm - 1);
          }
        } else {
          if (data.appointmentDate) updateData('appointmentDate', '');
          const [ty, tm] = todayFromServer.split('-').map(Number);
          if (ty && tm) {
            setViewYear(ty);
            setViewMonth(tm - 1);
          }
        }
      }
    } catch (err: any) {
      console.warn('Failed to fetch published consular slots:', err);
      setLoadError('Unable to load live appointment availability. Please try refreshing.');
      setProviders([]);
      setAllOpenSlots([]);
    } finally {
      setLoading(false);
    }
  }, [data.countryId, data.visaTypeId, data.visaPurposeId, groupSize]);

  useEffect(() => {
    fetchOpenAvailability();
  }, [fetchOpenAvailability]);

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === data.providerId) || providers[0] || null,
    [providers, data.providerId]
  );

  // Strictly scope open slots to the currently selected provider
  const providerOpenSlots = useMemo(() => {
    if (!activeProvider) return allOpenSlots;
    return allOpenSlots.filter((s) => s.providerId === activeProvider.id);
  }, [allOpenSlots, activeProvider]);

  // Map YYYY-MM-DD -> open slots ONLY (never contains past, full, or unopened dates)
  const slotsByDate = useMemo(() => {
    const map = new Map<string, PublishedSlot[]>();
    for (const slot of providerOpenSlots) {
      const key = slot.slotDate || String(slot.date).slice(0, 10);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(slot);
    }
    return map;
  }, [providerOpenSlots]);

  // Summary of months that have >= 1 open day for quick navigation
  const openMonths = useMemo(() => {
    const mMap = new Map<string, { monthKey: string; daysCount: number; slotsCount: number }>();
    for (const [dateStr, daySlots] of slotsByDate.entries()) {
      const mk = dateStr.slice(0, 7);
      if (!mMap.has(mk)) {
        mMap.set(mk, { monthKey: mk, daysCount: 0, slotsCount: 0 });
      }
      const entry = mMap.get(mk)!;
      entry.daysCount += 1;
      entry.slotsCount += daySlots.length;
    }
    return Array.from(mMap.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  }, [slotsByDate]);

  const activeMonthKey = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const currentMonthKey = serverToday.slice(0, 7);
  const canGoPrevMonth = activeMonthKey > currentMonthKey;

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstWeekdayJs = new Date(viewYear, viewMonth, 1).getDay(); // 0=Sun..6=Sat
  const leadingEmptyDays = firstWeekdayJs === 0 ? 6 : firstWeekdayJs - 1; // Mon=0..Sun=6

  const openDatesInViewedMonth = useMemo(() => {
    let count = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (slotsByDate.has(ds)) count += 1;
    }
    return count;
  }, [daysInMonth, viewYear, viewMonth, slotsByDate]);

  const slotsForSelectedDate = useMemo(() => {
    if (!data.appointmentDate) return [];
    return slotsByDate.get(data.appointmentDate) || [];
  }, [slotsByDate, data.appointmentDate]);

  const selectedSlotObj = useMemo(() => {
    if (!data.timeSlotId) return null;
    return providerOpenSlots.find((s) => s.id === data.timeSlotId) || null;
  }, [providerOpenSlots, data.timeSlotId]);

  const handleSelectProvider = (provider: ProviderOption) => {
    if (provider.id === activeProvider?.id) return;
    updateData('providerId', provider.id);
    updateData('visaCenter', provider.displayName);
    updateData('appointmentTime', '');
    updateData('timeSlotId', '');

    const nextSlots = allOpenSlots.filter((s) => s.providerId === provider.id);
    if (nextSlots.length > 0) {
      const firstDate = nextSlots[0].slotDate || nextSlots[0].date.slice(0, 10);
      updateData('appointmentDate', firstDate);
      const [vy, vm] = firstDate.split('-').map(Number);
      if (vy && vm) {
        setViewYear(vy);
        setViewMonth(vm - 1);
      }
    } else {
      updateData('appointmentDate', '');
    }
  };

  const handleJumpToMonth = (monthKey: string) => {
    const [y, m] = monthKey.split('-').map(Number);
    if (y && m) {
      setViewYear(y);
      setViewMonth(m - 1);
    }
  };

  const handlePrevMonth = () => {
    if (!canGoPrevMonth) return;
    const prev = new Date(viewYear, viewMonth - 1, 1);
    setViewYear(prev.getFullYear());
    setViewMonth(prev.getMonth());
  };

  const handleNextMonth = () => {
    const next = new Date(viewYear, viewMonth + 1, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const handleSelectDate = (dateStr: string) => {
    if (!slotsByDate.has(dateStr)) return;
    if (data.appointmentDate !== dateStr) {
      updateData('appointmentDate', dateStr);
      updateData('appointmentTime', '');
      updateData('timeSlotId', '');
    }
  };

  const handleSelectTimeSlot = (slot: PublishedSlot) => {
    const sDate = slot.slotDate || String(slot.date).slice(0, 10);
    updateData('appointmentDate', sDate);
    updateData('appointmentTime', slot.startTime);
    updateData('timeSlotId', slot.id);
    if (slot.providerId) updateData('providerId', slot.providerId);
    if (slot.provider?.displayName || activeProvider?.displayName) {
      updateData('visaCenter', slot.provider?.displayName || activeProvider?.displayName);
    }
  };

  return (
    <div className="step-content fade-in">
      <div className="step4-header-row">
        <div>
          <h1 className="step-title">Biometric &amp; Consular Appointment Scheduling</h1>
          <p className="step-subtitle" style={{ marginBottom: 0 }}>
            Select an official consular facility, then pick an open date and time slot from the live schedule.
          </p>
        </div>
        <button
          type="button"
          className="step4-refresh-btn"
          onClick={fetchOpenAvailability}
          disabled={loading}
          title="Refresh live open slots"
        >
          <svg
            className={loading ? 'step4-spin' : ''}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          Refresh Slots
        </button>
      </div>

      {/* Group Capacity Context Banner (for families / tour groups / corporate delegations) */}
      {groupSize > 1 && (
        <div className="step4-capacity-note">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
          <span>
            <strong>Group Booking Filter Active:</strong> Only open dates and time slots with at least{' '}
            <strong>{groupSize} available seats</strong> are displayed below.
          </span>
        </div>
      )}

      {loadError && (
        <div className="step4-error-box">
          <span>{loadError}</span>
          <button type="button" onClick={fetchOpenAvailability}>
            Retry
          </button>
        </div>
      )}

      {/* 1. REAL APPOINTMENT PROVIDER SELECTOR */}
      <div className="wizard-input-group" style={{ marginBottom: '26px' }}>
        <label>
          1. Designated Appointment Facility ({data.country || 'Selected Destination'}
          {data.visaTypeName ? ` — ${data.visaTypeName}` : ''})
        </label>

        {loading && providers.length === 0 ? (
          <div className="step4-loading-card">Loading authorized embassies and visa application centres...</div>
        ) : providers.length === 0 ? (
          <div className="step4-empty-card">
            <strong>No Active Appointment Provider Configured</strong>
            <p>
              No Embassy or Visa Application Centre is currently active for{' '}
              <strong>{data.country || 'this destination'}</strong>. Please verify your destination selection on Step 1
              or contact consular support.
            </p>
          </div>
        ) : (
          <div className="step4-provider-grid">
            {providers.map((p) => {
              const isSelected = activeProvider?.id === p.id;
              const address = p.visaApplicationCentre?.address || p.embassy?.address || 'Baku, Azerbaijan';
              const phone = p.visaApplicationCentre?.telephone || p.embassy?.telephone || '';
              const hasOpen = (p.openSlotsCount || 0) > 0;

              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectProvider(p)}
                  className={`step4-provider-card ${isSelected ? 'selected' : ''}`}
                >
                  <div className="step4-provider-top">
                    <span className={`step4-provider-type ${isSelected ? 'selected' : ''}`}>
                      {p.providerType === 'EMBASSY' ? 'Embassy Mission' : 'Visa Application Centre'}
                    </span>
                    <span className={`step4-provider-slots-pill ${hasOpen ? 'open' : 'none'}`}>
                      {hasOpen ? `${p.openSlotsCount} open (${p.openDatesCount}d)` : 'No open slots'}
                    </span>
                  </div>
                  <strong className="step4-provider-name">{p.displayName}</strong>
                  <span className="step4-provider-addr">{address}</span>
                  <span className="step4-provider-meta">
                    Timezone: {p.timezone || 'Asia/Baku'}
                    {phone ? ` · Tel: ${phone}` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. INTERACTIVE CALENDAR (ONLY OPEN DATES SHOWN) + TIME SLOTS (ONLY OPEN FUTURE SLOTS SHOWN) */}
      {!loading && providers.length > 0 && (
        <div className="step4-calendar-layout">
          {/* LEFT COLUMN: OPEN-DATES-ONLY CALENDAR */}
          <div className="step4-column">
            <div className="step4-col-head">
              <h3>2. Select Open Date</h3>
              <span className="step4-col-counter">
                {slotsByDate.size} {slotsByDate.size === 1 ? 'open day' : 'open days'}
              </span>
            </div>

            {providerOpenSlots.length === 0 ? (
              <div className="step4-empty-card">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                  <line x1="9" y1="15" x2="15" y2="15" />
                </svg>
                <strong>No Open Appointment Dates Available</strong>
                <p>
                  There are currently no published open slots for{' '}
                  <strong>{activeProvider?.displayName || 'this facility'}</strong>
                  {groupSize > 1 ? ` with ${groupSize}+ available seats` : ''}.{' '}
                  {providers.length > 1
                    ? 'Please switch to another facility above or check back once new dates are opened.'
                    : 'Please check back once new appointment dates are published for this designated consular office.'}
                </p>
              </div>
            ) : (
              <div className="step4-cal-card">
                {/* Month Nav */}
                <div className="step4-cal-nav">
                  <button
                    type="button"
                    className="btn-cal-nav"
                    onClick={handlePrevMonth}
                    disabled={!canGoPrevMonth}
                    aria-label="Previous month"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                      <polyline points="15 18 9 12 15 6" />
                    </svg>
                  </button>
                  <div className="step4-cal-month-title">
                    {MONTH_NAMES[viewMonth]} {viewYear}
                  </div>
                  <button
                    type="button"
                    className="btn-cal-nav"
                    onClick={handleNextMonth}
                    aria-label="Next month"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </button>
                </div>

                {/* Quick-Jump Chips for Months With Open Slots */}
                {openMonths.length > 0 && (
                  <div className="step4-month-chips">
                    {openMonths.map((m) => (
                      <button
                        key={m.monthKey}
                        type="button"
                        className={`step4-month-chip ${m.monthKey === activeMonthKey ? 'active' : ''}`}
                        onClick={() => handleJumpToMonth(m.monthKey)}
                      >
                        {formatMonthKeyLabel(m.monthKey)} <span>({m.daysCount}d)</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Weekday Headers */}
                <div className="step4-cal-weekdays">
                  <span>Mo</span>
                  <span>Tu</span>
                  <span>We</span>
                  <span>Th</span>
                  <span>Fr</span>
                  <span>Sa</span>
                  <span>Su</span>
                </div>

                {/* Calendar Grid: ONLY Open & Available Dates Rendered; Past/Full/Unopened Dates Are Hidden */}
                {openDatesInViewedMonth === 0 ? (
                  <div className="step4-month-empty">
                    <p>No open slots are available in {MONTH_NAMES[viewMonth]} {viewYear}.</p>
                    {openMonths[0] && (
                      <button
                        type="button"
                        className="step4-jump-btn"
                        onClick={() => handleJumpToMonth(openMonths[0].monthKey)}
                      >
                        Jump to Earliest Open Month ({formatMonthKeyLabel(openMonths[0].monthKey)})
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="step4-cal-grid">
                    {Array.from({ length: leadingEmptyDays }).map((_, idx) => (
                      <div key={`lead-${idx}`} className="step4-cal-day-hidden" aria-hidden="true" />
                    ))}

                    {Array.from({ length: daysInMonth }).map((_, idx) => {
                      const dayNum = idx + 1;
                      const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
                      const openSlotsForDay = slotsByDate.get(dateStr);

                      // STRICT INVARIANT: Past dates, full dates, unopened dates, and excluded holidays are NOT displayed
                      if (!openSlotsForDay || openSlotsForDay.length === 0) {
                        return <div key={dateStr} className="step4-cal-day-hidden" aria-hidden="true" />;
                      }

                      const isSelected = data.appointmentDate === dateStr;
                      return (
                        <button
                          key={dateStr}
                          type="button"
                          onClick={() => handleSelectDate(dateStr)}
                          className={`step4-cal-day open ${isSelected ? 'selected' : ''}`}
                          title={`${dateStr} — ${openSlotsForDay.length} open slot(s)`}
                        >
                          <span className="step4-day-num">{dayNum}</span>
                          <span className="step4-day-count">{openSlotsForDay.length} open</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="step4-cal-legend">
                  <span className="step4-legend-item">
                    <i className="step4-swatch swatch-open" />
                    Open available date
                  </span>
                  <span className="step4-legend-item">
                    <i className="step4-swatch swatch-selected" />
                    Selected
                  </span>
                  <span className="step4-legend-note">
                    Past, fully booked, and unopened dates are hidden.
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: OPEN TIME SLOTS FOR SELECTED DATE */}
          <div className="step4-column">
            <div className="step4-col-head">
              <h3>3. Select Time Slot</h3>
              {data.appointmentDate && slotsForSelectedDate.length > 0 && (
                <span className="step4-col-counter">
                  {slotsForSelectedDate.length} {slotsForSelectedDate.length === 1 ? 'slot' : 'slots'}
                </span>
              )}
            </div>

            {!data.appointmentDate ? (
              <div className="step4-empty-card">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
                <strong>Select an Open Date First</strong>
                <p>Choose one of the open dates displayed on the calendar to view available appointment times.</p>
              </div>
            ) : slotsForSelectedDate.length === 0 ? (
              <div className="step4-empty-card">
                <strong>No Open Time Slots Remaining</strong>
                <p>
                  All time slots for <strong>{data.appointmentDate}</strong> are either fully booked or have passed.
                  Please choose another open date from the calendar.
                </p>
              </div>
            ) : (
              <div className="step4-slots-panel">
                <div className="step4-selected-date-banner">
                  <strong>{formatReadableDate(data.appointmentDate)}</strong>
                  <span>
                    {activeProvider?.displayName || 'Consular Facility'} &bull;{' '}
                    {activeProvider?.timezone || 'Asia/Baku'}
                  </span>
                </div>

                {/* STRICT INVARIANT: Only future, open, availableCapacity >= groupSize slots are rendered */}
                <div className="step4-time-grid">
                  {slotsForSelectedDate.map((slot) => {
                    const isSelected = data.timeSlotId === slot.id;
                    const seatsLeft = Number(slot.availableCapacity ?? (slot.capacity - slot.bookedCount));
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        onClick={() => handleSelectTimeSlot(slot)}
                        className={`step4-time-btn ${isSelected ? 'selected' : ''}`}
                      >
                        <span className="step4-time-value">{slot.startTime}</span>
                        <span className="step4-time-seats">
                          {seatsLeft} {seatsLeft === 1 ? 'seat' : 'seats'} left
                        </span>
                      </button>
                    );
                  })}
                </div>

                {selectedSlotObj && (
                  <div className="step4-confirmed-box">
                    <div className="step4-confirmed-icon">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    </div>
                    <div className="step4-confirmed-details">
                      <strong>Selected Consular Slot</strong>
                      <span>
                        {selectedSlotObj.slotDate} at <b>{selectedSlotObj.startTime}</b> ({selectedSlotObj.timezone || 'Asia/Baku'})
                      </span>
                      <small>
                        {selectedSlotObj.provider?.displayName || activeProvider?.displayName || selectedSlotObj.location}{' '}
                        &bull; {groupSize} {groupSize === 1 ? 'applicant' : 'applicants'}
                      </small>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="info-alert" style={{ marginTop: '28px' }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="16" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
        <span>
          <strong>Biometrics Requirement:</strong> All applicants aged 12 and above must present themselves in person
          at the selected date and time to register 10-digit digital fingerprints and biometric facial photographs
          unless previously captured within the past 59 months.
        </span>
      </div>
    </div>
  );
}
