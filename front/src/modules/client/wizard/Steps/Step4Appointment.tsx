import React, { useState, useEffect, useMemo } from 'react';
import { appointmentService } from '@/shared/api/services';

interface Step4Props {
  data: {
    appointmentDate: string;
    appointmentTime: string;
    visaCenter?: string;
  };
  updateData: (field: string, value: string) => void;
}

interface TimeSlotItem {
  id: string;
  slotDate: string;
  time: string;
  remainingCapacity: number;
}

const CENTER_LOCATIONS: Record<string, string> = {
  baku: 'EuroTech Main Center',
  lounge: 'EuroTech Premium Lounge',
  ganja: 'Ganja Regional Center',
  'EuroTech Main Center': 'EuroTech Main Center',
  'EuroTech Premium Lounge': 'EuroTech Premium Lounge',
  'Ganja Regional Center': 'Ganja Regional Center',
};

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

export default function Step4Appointment({ data, updateData }: Step4Props) {
  const [currentViewDate, setCurrentViewDate] = useState(new Date());
  const [allOpenSlots, setAllOpenSlots] = useState<TimeSlotItem[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedCenter, setSelectedCenter] = useState(data.visaCenter || 'baku');

  const handleCenterChange = (center: string) => {
    setSelectedCenter(center);
    updateData('visaCenter', center);
    updateData('appointmentDate', '');
    updateData('appointmentTime', '');
  };

  useEffect(() => {
    setLoadingSlots(true);
    const resolvedLocation = CENTER_LOCATIONS[selectedCenter] || 'EuroTech Main Center';
    appointmentService
      .getSlots(undefined, resolvedLocation)
      .then((res) => {
        const raw = res.data?.slots || [];
        const mapped: TimeSlotItem[] = raw
          .filter((s: any) => Number(s.availableCapacity ?? (s.capacity - s.bookedCount)) > 0)
          .map((s: any) => ({
            id: s.id,
            slotDate: s.slotDate || String(s.date).slice(0, 10),
            time: s.startTime,
            remainingCapacity: Number(s.availableCapacity ?? (s.capacity - s.bookedCount)),
          }));
        setAllOpenSlots(mapped);
        if (mapped.length > 0 && !data.appointmentDate) {
          const firstDate = mapped[0].slotDate;
          const [y, m] = firstDate.split('-').map(Number);
          if (y && m) setCurrentViewDate(new Date(y, m - 1, 1));
        }
      })
      .catch(() => {
        setAllOpenSlots([]);
      })
      .finally(() => {
        setLoadingSlots(false);
      });
  }, [selectedCenter]);

  const slotsByDate = useMemo(() => {
    const map = new Map<string, TimeSlotItem[]>();
    for (const s of allOpenSlots) {
      if (!map.has(s.slotDate)) map.set(s.slotDate, []);
      map.get(s.slotDate)!.push(s);
    }
    return map;
  }, [allOpenSlots]);

  const year = currentViewDate.getFullYear();
  const month = currentViewDate.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOfMonth = new Date(year, month, 1).getDay();
  const startingDay = firstDayOfMonth === 0 ? 6 : firstDayOfMonth - 1;

  const now = new Date();
  const canGoPrev = year > now.getFullYear() || (year === now.getFullYear() && month > now.getMonth());

  const handlePrevMonth = () => {
    if (!canGoPrev) return;
    setCurrentViewDate(new Date(year, month - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentViewDate(new Date(year, month + 1, 1));
  };

  const handleDateSelect = (dateStr: string) => {
    if (!slotsByDate.has(dateStr)) return;
    updateData('appointmentDate', dateStr);
    updateData('appointmentTime', '');
  };

  const slotsForSelectedDate = data.appointmentDate ? slotsByDate.get(data.appointmentDate) || [] : [];

  return (
    <div className="step-content fade-in">
      <h1 className="step-title">Consular Biometrics &amp; Appointment Slot</h1>
      <p className="step-subtitle">
        Schedule your in-person biometric appointment at an authorized EuroTech Consular Center. Only open dates and
        available time slots are displayed.
      </p>

      <div style={{ marginBottom: '28px' }}>
        <label style={{ fontWeight: 700, fontSize: '0.9rem', color: '#0F1E36', marginBottom: '12px', display: 'block' }}>
          Select Consular Collection Center
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
          {[
            { id: 'baku', title: 'EuroTech Main Center — Baku', desc: 'Nizami St. 140, Landmark III' },
            { id: 'lounge', title: 'EuroTech VIP Lounge — Baku', desc: 'Neftchilar Ave. 153, Port Baku' },
            { id: 'ganja', title: 'EuroTech Regional Hub — Ganja', desc: 'Heydar Aliyev Ave. 45, Ganja Plaza' },
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => handleCenterChange(c.id)}
              style={{
                textAlign: 'left',
                background: selectedCenter === c.id ? '#EFF6FF' : '#FFFFFF',
                border: selectedCenter === c.id ? '2px solid #2563EB' : '1.5px solid #E2E8F0',
                borderRadius: '12px',
                padding: '16px 18px',
                cursor: 'pointer',
              }}
            >
              <strong style={{ color: selectedCenter === c.id ? '#1E3A8A' : '#0F1E36', display: 'block', fontSize: '0.96rem' }}>
                {c.title}
              </strong>
              <span style={{ fontSize: '0.8rem', color: '#64748B' }}>{c.desc}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="appointment-container" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '28px' }}>
        <div className="appointment-column">
          <h3 style={{ fontSize: '1.02rem', color: '#0F1E36', fontWeight: 700, marginBottom: '14px' }}>
            1. Select Open Date
          </h3>

          <div
            className="premium-calendar-card"
            style={{
              background: '#FFFFFF',
              border: '1.5px solid #E2E8F0',
              borderRadius: '14px',
              padding: '20px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <button
                type="button"
                className="btn-cal-nav"
                onClick={handlePrevMonth}
                disabled={!canGoPrev}
                style={{ opacity: canGoPrev ? 1 : 0.4 }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 16, height: 16 }}>
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>
              <div style={{ fontWeight: 700, fontSize: '1.02rem', color: '#0F1E36' }}>
                {MONTH_NAMES[month]} {year}
              </div>
              <button type="button" className="btn-cal-nav" onClick={handleNextMonth}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 16, height: 16 }}>
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center', fontWeight: 700, fontSize: '0.76rem', color: '#64748B', marginBottom: '10px' }}>
              <span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '6px' }}>
              {Array.from({ length: startingDay }).map((_, index) => (
                <div key={`empty-${index}`} style={{ height: '44px' }} aria-hidden="true" />
              ))}

              {Array.from({ length: daysInMonth }).map((_, index) => {
                const day = index + 1;
                const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const daySlots = slotsByDate.get(dateStr);

                if (!daySlots || daySlots.length === 0) {
                  return (
                    <div
                      key={dateStr}
                      aria-hidden="true"
                      style={{ height: '44px', borderRadius: '8px', background: '#F8FAFC' }}
                    />
                  );
                }

                const isSelected = data.appointmentDate === dateStr;
                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => handleDateSelect(dateStr)}
                    style={{
                      height: '44px',
                      borderRadius: '8px',
                      border: isSelected ? '2px solid #2563EB' : '1.5px solid #BFDBFE',
                      background: isSelected ? '#2563EB' : '#EFF6FF',
                      color: isSelected ? '#FFFFFF' : '#0F1E36',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '0.88rem',
                    }}
                  >
                    <span>{day}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="appointment-column">
          <h3 style={{ fontSize: '1.02rem', color: '#0F1E36', fontWeight: 700, marginBottom: '14px' }}>
            2. Select Open Time Slot
          </h3>

          {loadingSlots ? (
            <p style={{ color: '#64748B' }}>Loading open consular slots...</p>
          ) : !data.appointmentDate || slotsForSelectedDate.length === 0 ? (
            <div style={{ background: '#F8FAFC', border: '1.5px dashed #CBD5E1', borderRadius: '14px', padding: '40px 20px', textAlign: 'center', color: '#64748B' }}>
              <p style={{ margin: 0, fontSize: '0.9rem' }}>
                Select one of the open dates displayed on the calendar to view available time slots.
              </p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '10px' }}>
              {slotsForSelectedDate.map((sl) => {
                const isSelected = data.appointmentTime === sl.time;
                return (
                  <button
                    key={sl.id}
                    type="button"
                    onClick={() => updateData('appointmentTime', sl.time)}
                    style={{
                      padding: '12px 10px',
                      borderRadius: '10px',
                      background: isSelected ? '#2563EB' : '#FFFFFF',
                      border: isSelected ? '2px solid #2563EB' : '1.5px solid #CBD5E1',
                      color: isSelected ? '#FFFFFF' : '#0F1E36',
                      cursor: 'pointer',
                      textAlign: 'center',
                    }}
                  >
                    <strong style={{ display: 'block', fontSize: '0.94rem' }}>{sl.time}</strong>
                    <span style={{ fontSize: '0.73rem', color: isSelected ? '#DBEAFE' : '#047857', fontWeight: 600 }}>
                      {sl.remainingCapacity} left
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
