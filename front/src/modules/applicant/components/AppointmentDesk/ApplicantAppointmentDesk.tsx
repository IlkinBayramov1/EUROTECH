import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { appointmentService } from '@/shared/api/services/appointment.service';
import { vcmsApi } from '@/modules/admin/api/vcmsApi';
import { useToast } from '@/shared/context/ToastContext';
import type { DossierContext } from '../../types/applicant.types';
import './ApplicantAppointmentDesk.css';

interface AppointmentDeskProps {
  dossier: DossierContext;
  onReload: () => void;
}

interface PublishedSlotItem {
  id: string;
  slotDate: string;
  date: string;
  startTime: string;
  capacity: number;
  bookedCount: number;
  availableCapacity: number;
  location: string;
  providerId?: string | null;
  provider?: {
    id: string;
    displayName: string;
    providerType: string;
    timezone?: string;
  } | null;
}

interface DesignatedProviderInfo {
  id: string;
  displayName: string;
  providerType: 'EMBASSY' | 'VISA_APPLICATION_CENTRE' | string;
  timezone?: string;
  openSlotsCount: number;
  openDatesCount: number;
  visaApplicationCentre?: {
    address?: string;
    telephone?: string;
    email?: string;
    workingHours?: string;
  } | null;
  embassy?: {
    address?: string;
    telephone?: string;
    email?: string;
    consularHours?: string;
  } | null;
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

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return `${SHORT_MONTHS[m - 1] || m} ${y}`;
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

function getTodayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function ApplicantAppointmentDesk({
  dossier,
  onReload,
}: AppointmentDeskProps) {
  const { showSuccess, showError } = useToast();

  const [designatedProvider, setDesignatedProvider] = useState<DesignatedProviderInfo | null>(null);
  const [openSlots, setOpenSlots] = useState<PublishedSlotItem[]>([]);
  const [serverToday, setServerToday] = useState<string>(getTodayStr());
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [booking, setBooking] = useState<boolean>(false);

  const [viewYear, setViewYear] = useState<number>(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => new Date().getMonth());

  // Ignore CANCELLED appointments so applicant can immediately schedule a new slot
  const existingAppt = useMemo(() => {
    if (dossier.appointment && dossier.appointment.status !== 'CANCELLED') {
      return dossier.appointment;
    }
    const list = (dossier as any)?.appointments || [];
    return list.find((a: any) => a && a.status !== 'CANCELLED') || null;
  }, [dossier]);

  const groupSize = Math.max(1, (dossier as any)?.applicants?.length || 1);
  const countryId = dossier.countryId || dossier.country?.id || undefined;
  const visaTypeId = dossier.visaTypeId || dossier.visaType?.id || undefined;
  const visaPurposeId = dossier.visaPurposeId || dossier.visaPurpose?.id || undefined;

  const loadDesignatedAvailability = useCallback(async () => {
    setLoading(true);
    try {
      const res = await vcmsApi.getCustomerPublishedSlots({
        dossierId: dossier.id,
        countryId,
        visaTypeId,
        visaPurposeId,
        groupSize,
      });

      const resolvedProvider: DesignatedProviderInfo | null =
        res.data?.designatedProvider || res.data?.providers?.[0] || null;
      const rawSlots: PublishedSlotItem[] = res.data?.slots || [];
      const todayStr: string = res.data?.serverToday || getTodayStr();

      // Strict client-side safeguard: ONLY keep slots belonging to the single designated provider
      const scopedSlots = rawSlots.filter((s) => {
        if (resolvedProvider && s.providerId && s.providerId !== resolvedProvider.id) return false;
        const remaining = Number(s.availableCapacity ?? (s.capacity - (s.bookedCount || 0)));
        return remaining >= groupSize;
      });

      setDesignatedProvider(resolvedProvider);
      setOpenSlots(scopedSlots);
      setServerToday(todayStr);

      if (scopedSlots.length > 0) {
        const firstDate = scopedSlots[0].slotDate || String(scopedSlots[0].date).slice(0, 10);
        setSelectedDate((prev) =>
          prev && scopedSlots.some((s) => (s.slotDate || String(s.date).slice(0, 10)) === prev)
            ? prev
            : firstDate
        );
        const [vy, vm] = firstDate.split('-').map(Number);
        if (vy && vm) {
          setViewYear(vy);
          setViewMonth(vm - 1);
        }
        setSelectedSlotId((prev) => (prev && scopedSlots.some((s) => s.id === prev) ? prev : null));
      } else {
        setSelectedDate('');
        setSelectedSlotId(null);
        const [ty, tm] = todayStr.split('-').map(Number);
        if (ty && tm) {
          setViewYear(ty);
          setViewMonth(tm - 1);
        }
      }
    } catch (err: any) {
      console.warn('Designated slot load error:', err);
      setDesignatedProvider(null);
      setOpenSlots([]);
      setSelectedDate('');
      setSelectedSlotId(null);
    } finally {
      setLoading(false);
    }
  }, [dossier.id, countryId, visaTypeId, visaPurposeId, groupSize]);

  useEffect(() => {
    if (!existingAppt) {
      loadDesignatedAvailability();
    } else {
      setLoading(false);
    }
  }, [existingAppt, loadDesignatedAvailability]);

  const slotsByDate = useMemo(() => {
    const map = new Map<string, PublishedSlotItem[]>();
    for (const s of openSlots) {
      const key = s.slotDate || String(s.date).slice(0, 10);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(s);
    }
    return map;
  }, [openSlots]);

  const openMonths = useMemo(() => {
    const mMap = new Map<string, { monthKey: string; daysCount: number }>();
    for (const dateStr of slotsByDate.keys()) {
      const mk = dateStr.slice(0, 7);
      if (!mMap.has(mk)) mMap.set(mk, { monthKey: mk, daysCount: 0 });
      mMap.get(mk)!.daysCount += 1;
    }
    return Array.from(mMap.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  }, [slotsByDate]);

  const activeMonthKey = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const currentMonthKey = serverToday.slice(0, 7);
  const canGoPrevMonth = activeMonthKey > currentMonthKey;

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstWeekdayJs = new Date(viewYear, viewMonth, 1).getDay(); // 0=Sun..6=Sat
  const leadingEmptyDays = firstWeekdayJs === 0 ? 6 : firstWeekdayJs - 1;

  const slotsForSelectedDate = useMemo(() => {
    if (!selectedDate) return [];
    return slotsByDate.get(selectedDate) || [];
  }, [slotsByDate, selectedDate]);

  const selectedSlotObj = useMemo(
    () => openSlots.find((s) => s.id === selectedSlotId) || null,
    [openSlots, selectedSlotId]
  );

  const handleBookSlot = async () => {
    if (!selectedSlotId) {
      showError('Please select an open date and time slot.');
      return;
    }
    setBooking(true);
    try {
      await appointmentService.bookAppointment({
        dossierId: dossier.id,
        timeSlotId: selectedSlotId,
        groupSize,
      } as any);
      showSuccess('Biometric appointment confirmed.');
      onReload();
    } catch (err: any) {
      showError(err?.response?.data?.message || err?.message || 'Failed to book appointment slot.');
      loadDesignatedAvailability();
    } finally {
      setBooking(false);
    }
  };

  const facilityOffice = designatedProvider?.visaApplicationCentre || designatedProvider?.embassy || null;
  const isEmbassyChannel = designatedProvider?.providerType === 'EMBASSY';
  const facilityHours =
    designatedProvider?.visaApplicationCentre?.workingHours ||
    designatedProvider?.embassy?.consularHours ||
    '';

  const visaContextLabel = [
    dossier.country?.nameEn,
    dossier.visaType?.nameEn,
    dossier.visaPurpose?.nameEn || dossier.visaCategory?.nameEn,
  ]
    .filter(Boolean)
    .join(' / ');

  return (
    <div className="appt-desk-card">
      <div className="appt-desk-top">
        <div>
          <h3>Consular Biometric Appointment Management</h3>
          <p>
            Schedule or view your biometric enrollment appointment strictly at the designated consular facility for your visa type and purpose.
          </p>
        </div>

        {!existingAppt && (
          <button
            type="button"
            className="appt-refresh-btn"
            onClick={loadDesignatedAvailability}
            disabled={loading}
          >
            <svg
              className={loading ? 'appt-spin' : ''}
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
            >
              <polyline points="23 4 23 10 17 10" />
              <polyline points="1 20 1 14 7 14" />
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
            </svg>
            Refresh Availability
          </button>
        )}
      </div>

      {existingAppt ? (
        <div className="existing-appointment-card">
          <div className="appt-badge-confirmed">
            APPOINTMENT CONFIRMED{' '}
            {(existingAppt as any).bookingCode ? `· ${(existingAppt as any).bookingCode}` : ''}
          </div>
          <div className="appt-details-grid">
            <div className="appt-data-block">
              <span className="lbl">Date &amp; Time</span>
              <strong>
                {existingAppt.timeSlot?.slotDate
                  ? formatReadableDate(existingAppt.timeSlot.slotDate)
                  : existingAppt.timeSlot?.date
                    ? new Date(existingAppt.timeSlot.date).toLocaleDateString()
                    : 'Scheduled'}{' '}
                at {existingAppt.timeSlot?.startTime || '10:00'}
              </strong>
            </div>
            <div className="appt-data-block">
              <span className="lbl">
                {existingAppt.timeSlot?.provider?.providerType === 'EMBASSY'
                  ? 'Designated Embassy'
                  : 'Designated Visa Application Centre'}
              </span>
              <strong>
                {existingAppt.timeSlot?.provider?.displayName ||
                  existingAppt.timeSlot?.location ||
                  existingAppt.location ||
                  'Consular Office'}
              </strong>
              {(existingAppt.timeSlot?.provider?.visaApplicationCentre?.address ||
                existingAppt.timeSlot?.provider?.embassy?.address) && (
                <span style={{ display: 'block', fontSize: '0.78rem', color: '#475569', marginTop: 3 }}>
                  {existingAppt.timeSlot?.provider?.visaApplicationCentre?.address ||
                    existingAppt.timeSlot?.provider?.embassy?.address}
                </span>
              )}
            </div>
            <div className="appt-data-block">
              <span className="lbl">Status</span>
              <strong>{existingAppt.status || 'CONFIRMED'}</strong>
            </div>
          </div>
        </div>
      ) : loading ? (
        <div className="appt-empty-box">
          <strong>Loading Designated Consular Availability...</strong>
          <p>Checking live open dates and time slots for your destination and visa purpose.</p>
        </div>
      ) : !designatedProvider ? (
        <div className="appt-empty-box">
          <strong>No Designated Consular Facility Configured</strong>
          <p>
            No active Visa Application Centre or Embassy is currently configured for{' '}
            <strong>{visaContextLabel || 'this destination'}</strong>. Please contact consular support.
          </p>
        </div>
      ) : (
        <div>
          {/* SINGLE DESIGNATED FACILITY (EITHER VISA APPLICATION CENTRE OR EMBASSY — NEVER BOTH) */}
          <div className="designated-facility-card">
            <div className="designated-facility-left">
              <div className="facility-badges-row">
                <span className={`facility-channel-badge ${isEmbassyChannel ? 'embassy' : 'vac'}`}>
                  {isEmbassyChannel ? 'Embassy' : 'Visa Application Centre'}
                </span>
                {visaContextLabel && <span className="facility-context-tag">{visaContextLabel}</span>}
              </div>
              <h4 className="designated-facility-name">{designatedProvider.displayName}</h4>
              <div className="designated-facility-meta">
                {facilityOffice?.address && <div>Address: {facilityOffice.address}</div>}
                <div>
                  Timezone: {designatedProvider.timezone || 'Asia/Baku'}
                  {facilityHours ? ` · Hours: ${facilityHours}` : ''}
                  {facilityOffice?.telephone ? ` · Tel: ${facilityOffice.telephone}` : ''}
                </div>
              </div>
            </div>

            <div className="designated-facility-right">
              <span className={`facility-open-pill ${openSlots.length > 0 ? 'has-slots' : 'no-slots'}`}>
                {openSlots.length > 0
                  ? `${openSlots.length} open ${openSlots.length === 1 ? 'slot' : 'slots'} (${slotsByDate.size} ${slotsByDate.size === 1 ? 'day' : 'days'})`
                  : 'No open slots currently'}
              </span>
            </div>
          </div>

          {groupSize > 1 && (
            <div className="appt-group-banner">
              <strong>Group Capacity Filter:</strong> Showing only open slots with at least{' '}
              <strong>{groupSize} available seats</strong> for all applicants in this dossier.
            </div>
          )}

          {openSlots.length === 0 ? (
            <div className="appt-empty-box">
              <strong>No Open Appointment Dates Available</strong>
              <p>
                There are currently no published open slots at{' '}
                <strong>{designatedProvider.displayName}</strong>
                {groupSize > 1 ? ` with ${groupSize}+ available seats` : ''}. Once the administrator publishes
                available dates for this {isEmbassyChannel ? 'embassy' : 'visa application centre'}, they will appear
                here automatically.
              </p>
            </div>
          ) : (
            <>
              <div className="appt-cal-grid-layout">
                {/* LEFT: OPEN-DATES-ONLY CALENDAR */}
                <div className="appt-panel-box">
                  <div className="appt-panel-head">
                    <h4>1. Select Open Date</h4>
                    <span className="appt-panel-count">
                      {slotsByDate.size} open {slotsByDate.size === 1 ? 'day' : 'days'}
                    </span>
                  </div>

                  {openMonths.length > 1 && (
                    <div className="appt-month-pills">
                      {openMonths.map((m) => (
                        <button
                          key={m.monthKey}
                          type="button"
                          className={`appt-month-pill ${activeMonthKey === m.monthKey ? 'active' : ''}`}
                          onClick={() => {
                            const [y, mon] = m.monthKey.split('-').map(Number);
                            if (y && mon) {
                              setViewYear(y);
                              setViewMonth(mon - 1);
                            }
                          }}
                        >
                          {formatMonthKey(m.monthKey)} ({m.daysCount}d)
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="appt-cal-nav">
                    <button
                      type="button"
                      className="appt-cal-nav-btn"
                      disabled={!canGoPrevMonth}
                      aria-label="Previous month"
                      onClick={() => {
                        const prev = new Date(viewYear, viewMonth - 1, 1);
                        setViewYear(prev.getFullYear());
                        setViewMonth(prev.getMonth());
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4">
                        <polyline points="15 18 9 12 15 6" />
                      </svg>
                    </button>
                    <span className="appt-cal-month-label">
                      {MONTH_NAMES[viewMonth]} {viewYear}
                    </span>
                    <button
                      type="button"
                      className="appt-cal-nav-btn"
                      aria-label="Next month"
                      onClick={() => {
                        const next = new Date(viewYear, viewMonth + 1, 1);
                        setViewYear(next.getFullYear());
                        setViewMonth(next.getMonth());
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4">
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                    </button>
                  </div>

                  <div className="appt-cal-weekdays">
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((wd) => (
                      <div key={wd} className="appt-cal-weekday">
                        {wd}
                      </div>
                    ))}
                  </div>

                  <div className="appt-cal-days">
                    {Array.from({ length: leadingEmptyDays }).map((_, i) => (
                      <div key={`lead-${i}`} className="appt-cal-day empty" />
                    ))}
                    {Array.from({ length: daysInMonth }).map((_, idx) => {
                      const dayNum = idx + 1;
                      const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
                      const isOpen = slotsByDate.has(dateStr);
                      const isSelected = selectedDate === dateStr;
                      return (
                        <button
                          key={dateStr}
                          type="button"
                          disabled={!isOpen}
                          className={`appt-cal-day ${isOpen ? 'open' : 'unavailable'} ${isSelected ? 'selected' : ''}`}
                          onClick={() => {
                            if (!isOpen) return;
                            setSelectedDate(dateStr);
                            setSelectedSlotId(null);
                          }}
                        >
                          <span>{dayNum}</span>
                          {isOpen && <span className="appt-day-dot" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* RIGHT: OPEN TIME SLOTS FOR SELECTED DATE */}
                <div className="appt-panel-box">
                  <div className="appt-panel-head">
                    <h4>2. Select Time Slot</h4>
                    <span className="appt-panel-count">
                      {slotsForSelectedDate.length} {slotsForSelectedDate.length === 1 ? 'slot' : 'slots'}
                    </span>
                  </div>

                  {!selectedDate ? (
                    <div className="appt-empty-box" style={{ padding: '24px 16px' }}>
                      <p>Choose a highlighted open date on the calendar to view available appointment times.</p>
                    </div>
                  ) : slotsForSelectedDate.length === 0 ? (
                    <div className="appt-empty-box" style={{ padding: '24px 16px' }}>
                      <p>No open time slots on this date. Please select a highlighted date on the calendar.</p>
                    </div>
                  ) : (
                    <>
                      <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#334155', marginBottom: 12 }}>
                        {formatReadableDate(selectedDate)}
                      </div>
                      <div className="appt-slots-list">
                        {slotsForSelectedDate.map((sl) => {
                          const rem = Number(sl.availableCapacity ?? (sl.capacity - (sl.bookedCount || 0)));
                          const active = selectedSlotId === sl.id;
                          return (
                            <button
                              key={sl.id}
                              type="button"
                              className={`appt-time-btn ${active ? 'selected' : ''}`}
                              onClick={() => setSelectedSlotId(sl.id)}
                            >
                              <span className="appt-time-clock">{sl.startTime}</span>
                              <span className="appt-time-seats">
                                {rem} {rem === 1 ? 'seat' : 'seats'} left
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {selectedSlotObj && (
                    <div className="appt-selected-summary">
                      <strong>Selected:</strong> {formatReadableDate(selectedSlotObj.slotDate)} at{' '}
                      <strong>{selectedSlotObj.startTime}</strong> — {designatedProvider.displayName}
                    </div>
                  )}
                </div>
              </div>

              <div className="appt-confirm-bar">
                <button
                  type="button"
                  className="appt-btn-confirm"
                  onClick={handleBookSlot}
                  disabled={booking || !selectedSlotId}
                >
                  {booking ? 'Confirming...' : 'Confirm Biometric Appointment'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
