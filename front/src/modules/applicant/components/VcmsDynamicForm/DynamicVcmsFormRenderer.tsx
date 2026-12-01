import React from 'react';
import { evaluateFrontendConditionSet } from '@/modules/admin/api/vcmsApi';

export interface VcmsValidationRule {
  id?: string;
  ruleType: string;
  ruleValue: string;
  errorMessageEn?: string | null;
  errorMessageAz?: string | null;
}

export interface VcmsQuestionItem {
  id?: string;
  configId: string;
  questionId?: string;
  globalQuestionId?: string;
  questionCode: string;
  titleEn: string;
  titleAz?: string;
  officialTextEn?: string;
  officialTextAz?: string;
  helpTextEn?: string | null;
  helpTextAz?: string | null;
  defaultValue?: string | null;
  answerType: string;
  categoryId?: string;
  categoryCode?: string;
  categoryNameEn?: string;
  categoryNameAz?: string;
  displayOrder?: number;
  officialFormOrder?: number;
  isRequired?: boolean;
  isVisible?: boolean;
  isActive?: boolean;
  evaluatedVisibility?: boolean;
  evaluatedRequired?: boolean;
  schengenPdfFieldKey?: string | null;
  options?: Array<{
    optionCode: string;
    labelEn: string;
    labelAz?: string;
    displayOrder?: number;
  }>;
  validations?: VcmsValidationRule[];
  validation?: {
    minLength?: number | null;
    maxLength?: number | null;
    regexPattern?: string | null;
    minDate?: string | null;
    maxDate?: string | null;
    dateDirection?: string | null;
    errorMessageEn?: string | null;
    errorMessageAz?: string | null;
  } | null;
  conditions?: any[];
  conditionalLogicJson?: any;
}

export interface VcmsCategoryItem {
  id: string;
  code?: string;
  nameEn: string;
  nameAz?: string;
  descriptionEn?: string | null;
  displayOrder?: number;
  isActive?: boolean;
  questions?: VcmsQuestionItem[];
}

interface DynamicVcmsFormRendererProps {
  questions: VcmsQuestionItem[];
  answers: Record<string, any>;
  onAnswerChange: (question: VcmsQuestionItem, value: any) => void;
  categoryId?: string | null;
  stepFilter?: number | null;
  countryName?: string;
  visaTypeName?: string;
  visaPurposeName?: string;
  readOnly?: boolean;
  embedded?: boolean;
  showValidationErrors?: boolean;
}

const COMMON_COUNTRIES = [
  { code: 'AZ', name: 'Azerbaijan' },
  { code: 'FR', name: 'France' },
  { code: 'DE', name: 'Germany' },
  { code: 'HU', name: 'Hungary' },
  { code: 'IT', name: 'Italy' },
  { code: 'ES', name: 'Spain' },
  { code: 'AT', name: 'Austria' },
  { code: 'PL', name: 'Poland' },
  { code: 'CZ', name: 'Czech Republic' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'BE', name: 'Belgium' },
  { code: 'CH', name: 'Switzerland' },
  { code: 'TR', name: 'Turkey' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'US', name: 'United States' },
  { code: 'GE', name: 'Georgia' },
];

export function isVcmsValueFilled(q: VcmsQuestionItem | undefined, rawValue: any): boolean {
  if (rawValue === undefined || rawValue === null) return false;
  if (Array.isArray(rawValue)) {
    return rawValue.some((item) => {
      if (item === null || item === undefined) return false;
      if (typeof item === 'object') return Object.values(item).some((v) => String(v || '').trim() !== '');
      return String(item).trim() !== '';
    });
  }
  if (typeof rawValue === 'object') {
    return Object.values(rawValue).some((v) => String(v || '').trim() !== '');
  }
  const str = String(rawValue).trim();
  if (q && String(q.answerType || '').toUpperCase() === 'REPEATER' && str === '[]') {
    return false;
  }
  return str.length > 0;
}

export function extractHydratedVcmsAnswer(ans: any, question?: VcmsQuestionItem): any {
  if (!ans) return '';
  const type = String(question?.answerType || '').toUpperCase();
  const structured =
    ans.structuredValueJson !== undefined && ans.structuredValueJson !== null
      ? ans.structuredValueJson
      : ans.structuredValue !== undefined && ans.structuredValue !== null
        ? ans.structuredValue
        : ans.valueJson !== undefined && ans.valueJson !== null
          ? ans.valueJson
          : null;

  const selectedCodes = Array.isArray(ans.selectedOptionCodesJson)
    ? ans.selectedOptionCodesJson
    : Array.isArray(ans.selectedOptionCodes)
      ? ans.selectedOptionCodes
      : [];

  if (type === 'MULTIPLE_SELECT') {
    if (selectedCodes.length > 0) return selectedCodes.map(String);
    if (Array.isArray(structured)) return structured.map(String);
    if (typeof ans.valueText === 'string' && ans.valueText.trim()) {
      return ans.valueText
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean);
    }
    return [];
  }

  if (type === 'REPEATER') {
    if (Array.isArray(structured) && structured.length > 0) {
      return structured.map((entry: any) => (typeof entry === 'string' ? entry : JSON.stringify(entry)));
    }
    if (typeof ans.valueText === 'string' && ans.valueText.trim()) {
      try {
        const parsed = JSON.parse(ans.valueText);
        if (Array.isArray(parsed)) return parsed.map(String);
      } catch {
        // Fallback newline/comma split
      }
      return ans.valueText.split('\n').filter(Boolean);
    }
    return [''];
  }

  if (type === 'SINGLE_SELECT' || type === 'COUNTRY_SELECT') {
    if (selectedCodes.length > 0) return String(selectedCodes[0]);
    if (ans.valueText !== undefined && ans.valueText !== null) return String(ans.valueText);
    return '';
  }

  // Fallback when question metadata is absent
  if (selectedCodes.length > 1) return selectedCodes.map(String);
  if (Array.isArray(structured)) return structured;
  if (ans.valueText !== undefined && ans.valueText !== null && String(ans.valueText) !== '') {
    return ans.valueText;
  }
  if (selectedCodes.length === 1) return String(selectedCodes[0]);
  if (structured !== null) return structured;
  return '';
}

export function formatVcmsAnswerPayload(q: VcmsQuestionItem, rawVal: any) {
  const type = String(q.answerType || 'TEXT').toUpperCase();
  const isSelect = ['SINGLE_SELECT', 'MULTIPLE_SELECT'].includes(type);
  const isRepeater = type === 'REPEATER';

  const selectedOptionCodes = isSelect
    ? Array.isArray(rawVal)
      ? rawVal.map(String).filter(Boolean)
      : rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== ''
        ? [String(rawVal)]
        : []
    : undefined;

  const cleanedRepeater = isRepeater
    ? (Array.isArray(rawVal) ? rawVal.map((v) => String(v ?? '')) : rawVal ? [String(rawVal)] : [])
    : undefined;

  const valueText = isRepeater
    ? (cleanedRepeater || []).filter((v) => v.trim() !== '').join('\n')
    : Array.isArray(rawVal)
      ? rawVal.join(', ')
      : rawVal !== undefined && rawVal !== null
        ? String(rawVal)
        : '';

  const structuredValueJson = isRepeater
    ? cleanedRepeater
    : Array.isArray(rawVal)
      ? rawVal
      : undefined;

  return {
    purposeQuestionConfigId: q.configId || q.id,
    questionCode: q.questionCode,
    valueText,
    selectedOptionCodes,
    structuredValueJson,
  };
}

export function validateVcmsQuestionValue(
  q: VcmsQuestionItem,
  rawValue: any,
  checkRequired = false,
  effectiveRequired = false
): string | null {
  const filled = isVcmsValueFilled(q, rawValue);
  if (checkRequired && effectiveRequired && !filled) {
    return 'This field is required.';
  }
  if (!filled) return null;

  const strVal = Array.isArray(rawValue) ? rawValue.filter(Boolean).join(', ') : String(rawValue).trim();

  // 1. Evaluate modern VCMS QuestionValidation[] array from backend
  if (Array.isArray(q.validations) && q.validations.length > 0) {
    for (const rule of q.validations) {
      const ruleType = String(rule.ruleType || '').toUpperCase();
      const ruleVal = String(rule.ruleValue || '').trim();
      const errMsg = rule.errorMessageEn || rule.errorMessageAz || null;

      if (ruleType === 'MIN_LENGTH' && strVal.length < Number(ruleVal)) {
        return errMsg || `Minimum ${ruleVal} characters required.`;
      }
      if (ruleType === 'MAX_LENGTH' && strVal.length > Number(ruleVal)) {
        return errMsg || `Maximum ${ruleVal} characters allowed.`;
      }
      if (ruleType === 'REGEX' && ruleVal) {
        try {
          const rx = new RegExp(ruleVal);
          if (!rx.test(strVal)) {
            return errMsg || 'Value format does not match the required pattern.';
          }
        } catch {
          // Ignore malformed regex
        }
      }
      if (ruleType === 'MIN_VALUE' && Number(strVal) < Number(ruleVal)) {
        return errMsg || `Value must be at least ${ruleVal}.`;
      }
      if (ruleType === 'MAX_VALUE' && Number(strVal) > Number(ruleVal)) {
        return errMsg || `Value cannot exceed ${ruleVal}.`;
      }
      if (ruleType === 'FUTURE_DATE') {
        const d = new Date(strVal);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        if (isNaN(d.getTime()) || d < today) {
          return errMsg || 'Date must be today or in the future.';
        }
      }
      if (ruleType === 'PAST_DATE') {
        const d = new Date(strVal);
        const today = new Date();
        if (isNaN(d.getTime()) || d > today) {
          return errMsg || 'Date must be in the past.';
        }
      }
      if (ruleType === 'PASSPORT_VALIDITY_MONTHS') {
        const months = Number(ruleVal) || 3;
        const d = new Date(strVal);
        const minExpiry = new Date();
        minExpiry.setMonth(minExpiry.getMonth() + months);
        if (isNaN(d.getTime()) || d < minExpiry) {
          return errMsg || `Passport must be valid for at least ${months} months.`;
        }
      }
    }
  }

  // 2. Evaluate legacy q.validation object (if present)
  const v = q.validation;
  if (!v) return null;

  if (v.minLength && strVal.length < v.minLength) {
    return v.errorMessageEn || `Minimum ${v.minLength} characters required.`;
  }
  if (v.maxLength && strVal.length > v.maxLength) {
    return v.errorMessageEn || `Maximum ${v.maxLength} characters allowed.`;
  }
  if (v.regexPattern) {
    try {
      const rx = new RegExp(v.regexPattern);
      if (!rx.test(strVal)) {
        return v.errorMessageEn || 'Value format is invalid.';
      }
    } catch {
      // Ignore invalid regex in config
    }
  }
  if (String(q.answerType || '').toUpperCase() === 'DATE' && strVal) {
    const todayStr = new Date().toISOString().slice(0, 10);
    if (v.dateDirection === 'PAST_ONLY' && strVal > todayStr) {
      return v.errorMessageEn || 'Date must be in the past.';
    }
    if (v.dateDirection === 'FUTURE_ONLY' && strVal < todayStr) {
      return v.errorMessageEn || 'Date must be in the future.';
    }
    if (v.minDate && strVal < String(v.minDate).slice(0, 10)) {
      return v.errorMessageEn || `Date cannot be earlier than ${String(v.minDate).slice(0, 10)}.`;
    }
    if (v.maxDate && strVal > String(v.maxDate).slice(0, 10)) {
      return v.errorMessageEn || `Date cannot be later than ${String(v.maxDate).slice(0, 10)}.`;
    }
  }
  return null;
}

export default function DynamicVcmsFormRenderer({
  questions,
  answers,
  onAnswerChange,
  categoryId = null,
  stepFilter = null,
  countryName,
  visaTypeName,
  visaPurposeName,
  readOnly = false,
  embedded = false,
  showValidationErrors = false,
}: DynamicVcmsFormRendererProps) {
  if (!questions || questions.length === 0) return null;

  const filteredQuestions = questions
    .filter((q) => {
      if (categoryId) {
        if (categoryId === 'UNCATEGORIZED') {
          if (q.categoryId) return false;
        } else if (q.categoryId !== categoryId) {
          return false;
        }
      } else if (stepFilter !== null && stepFilter !== undefined) {
        const catPrefix = String(q.categoryNameEn || '').trim()[0];
        const matchesStep =
          catPrefix === String(stepFilter) ||
          (!['1', '2', '3', '4', '5'].includes(catPrefix) && stepFilter === 5);
        if (!matchesStep) return false;
      }
      const evalState = evaluateFrontendConditionSet(q, answers);
      return evalState.isVisible;
    })
    .sort((a, b) => (a.officialFormOrder ?? a.displayOrder ?? 0) - (b.officialFormOrder ?? b.displayOrder ?? 0));

  if (filteredQuestions.length === 0) return null;

  // Group by categoryNameEn when rendering all categories together
  const groupedByCategory: Record<string, VcmsQuestionItem[]> = {};
  for (const q of filteredQuestions) {
    const catKey = q.categoryNameEn || 'Consular Questions';
    if (!groupedByCategory[catKey]) groupedByCategory[catKey] = [];
    groupedByCategory[catKey].push(q);
  }

  const renderControl = (q: VcmsQuestionItem, isRequired: boolean, hasError: boolean) => {
    const val = answers[q.questionCode];
    const type = String(q.answerType || 'TEXT').toUpperCase();
    const baseInputStyle: React.CSSProperties = {
      padding: '10px 13px',
      borderRadius: 10,
      border: hasError ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
      background: readOnly ? '#f1f5f9' : '#ffffff',
      fontSize: '0.88rem',
      color: '#0f172a',
      width: '100%',
      boxSizing: 'border-box',
      transition: 'border-color 0.15s ease',
    };

    if (type === 'SINGLE_SELECT') {
      return (
        <select
          disabled={readOnly}
          required={isRequired}
          style={baseInputStyle}
          value={Array.isArray(val) ? val[0] || '' : val || ''}
          onChange={(e) => onAnswerChange(q, e.target.value)}
        >
          <option value="">-- Select Option --</option>
          {(q.options || []).map((o) => (
            <option key={o.optionCode} value={o.optionCode}>
              {o.labelEn}
            </option>
          ))}
        </select>
      );
    }

    if (type === 'MULTIPLE_SELECT') {
      const selectedArr: string[] = Array.isArray(val)
        ? val
        : typeof val === 'string' && val
          ? val
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      return (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            padding: '8px 10px',
            borderRadius: 10,
            border: hasError ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
            background: readOnly ? '#f1f5f9' : '#ffffff',
          }}
        >
          {(q.options || []).map((o) => {
            const checked = selectedArr.includes(o.optionCode);
            return (
              <label
                key={o.optionCode}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: '0.82rem',
                  padding: '5px 10px',
                  borderRadius: 8,
                  background: checked ? '#eff6ff' : '#f8fafc',
                  border: checked ? '1px solid #2563eb' : '1px solid #e2e8f0',
                  color: checked ? '#1d4ed8' : '#334155',
                  fontWeight: checked ? 700 : 500,
                  cursor: readOnly ? 'default' : 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={checked}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? Array.from(new Set([...selectedArr, o.optionCode]))
                      : selectedArr.filter((code) => code !== o.optionCode);
                    onAnswerChange(q, next);
                  }}
                />
                {o.labelEn}
              </label>
            );
          })}
        </div>
      );
    }

    if (type === 'YES_NO') {
      return (
        <div style={{ display: 'flex', gap: 10 }}>
          {['YES', 'NO'].map((choice) => {
            const active = String(val || '').toUpperCase() === choice;
            return (
              <button
                key={choice}
                type="button"
                disabled={readOnly}
                onClick={() => onAnswerChange(q, choice)}
                style={{
                  flex: 1,
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: active ? '2px solid #2563eb' : hasError ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                  background: active ? '#eff6ff' : '#ffffff',
                  color: active ? '#1d4ed8' : '#334155',
                  fontWeight: 700,
                  fontSize: '0.84rem',
                  cursor: readOnly ? 'default' : 'pointer',
                }}
              >
                {choice === 'YES' ? 'Yes' : 'No'}
              </button>
            );
          })}
        </div>
      );
    }

    if (type === 'TEXTAREA' || type === 'ADDRESS') {
      return (
        <textarea
          disabled={readOnly}
          required={isRequired}
          rows={type === 'ADDRESS' ? 2 : 3}
          style={{ ...baseInputStyle, resize: 'vertical' }}
          placeholder={
            type === 'ADDRESS'
              ? 'Street, Building, City, Postal Code, Country'
              : q.officialTextEn || q.titleEn
          }
          value={val || ''}
          onChange={(e) => onAnswerChange(q, e.target.value)}
        />
      );
    }

    if (type === 'COUNTRY_SELECT') {
      return (
        <select
          disabled={readOnly}
          required={isRequired}
          style={baseInputStyle}
          value={val || ''}
          onChange={(e) => onAnswerChange(q, e.target.value)}
        >
          <option value="">-- Select Country --</option>
          {(q.options && q.options.length > 0
            ? q.options.map((o) => ({ code: o.optionCode, name: o.labelEn }))
            : COMMON_COUNTRIES
          ).map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} ({c.code})
            </option>
          ))}
        </select>
      );
    }

    if (type === 'REPEATER') {
      const entries: string[] = Array.isArray(val) && val.length > 0
        ? val
        : typeof val === 'string' && val
          ? (() => {
              try {
                const parsed = JSON.parse(val);
                return Array.isArray(parsed) && parsed.length > 0 ? parsed : [val];
              } catch {
                const lines = val.split('\n').filter(Boolean);
                return lines.length > 0 ? lines : [''];
              }
            })()
          : [''];
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {entries.map((entry, idx) => (
            <div key={idx} style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                disabled={readOnly}
                style={baseInputStyle}
                placeholder={`Entry #${idx + 1} (${q.titleEn})`}
                value={entry}
                onChange={(e) => {
                  const next = [...entries];
                  next[idx] = e.target.value;
                  onAnswerChange(q, next);
                }}
              />
              {!readOnly && entries.length > 1 && (
                <button
                  type="button"
                  aria-label="Remove entry"
                  onClick={() => {
                    const next = entries.filter((_, i) => i !== idx);
                    onAnswerChange(q, next.length > 0 ? next : ['']);
                  }}
                  style={{
                    padding: '0 10px',
                    borderRadius: 8,
                    border: '1px solid #fecaca',
                    background: '#fef2f2',
                    color: '#dc2626',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              )}
            </div>
          ))}
          {!readOnly && (
            <button
              type="button"
              onClick={() => onAnswerChange(q, [...entries, ''])}
              style={{
                alignSelf: 'flex-start',
                padding: '5px 11px',
                borderRadius: 8,
                border: '1px dashed #2563eb',
                background: '#eff6ff',
                color: '#1d4ed8',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              + Add Another Entry
            </button>
          )}
        </div>
      );
    }

    if (type === 'FILE_UPLOAD') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {!readOnly && (
            <input
              type="file"
              style={{ ...baseInputStyle, padding: '6px 10px' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onAnswerChange(q, f.name);
              }}
            />
          )}
          {val && (
            <span style={{ fontSize: '0.78rem', color: '#166534', fontWeight: 600 }}>
              Attached: {String(val)}
            </span>
          )}
        </div>
      );
    }

    const htmlInputType =
      type === 'DATE'
        ? 'date'
        : type === 'NUMBER'
          ? 'number'
          : type === 'EMAIL'
            ? 'email'
            : type === 'PHONE'
              ? 'tel'
              : 'text';

    return (
      <input
        type={htmlInputType}
        disabled={readOnly}
        required={isRequired}
        style={baseInputStyle}
        placeholder={q.officialTextEn || q.titleEn}
        value={val || ''}
        onChange={(e) => onAnswerChange(q, e.target.value)}
      />
    );
  };

  const renderFieldGrid = (catQuestions: VcmsQuestionItem[]) => (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
        gap: 16,
      }}
    >
      {catQuestions.map((q) => {
        const evalState = evaluateFrontendConditionSet(q, answers);
        const valError = validateVcmsQuestionValue(
          q,
          answers[q.questionCode],
          showValidationErrors,
          evalState.isRequired
        );
        const type = String(q.answerType || 'TEXT').toUpperCase();
        const isWide = ['TEXTAREA', 'ADDRESS', 'MULTIPLE_SELECT', 'REPEATER'].includes(type);
        const subtitleText =
          q.officialTextEn && q.officialTextEn.trim() !== q.titleEn.trim() ? q.officialTextEn : null;

        return (
          <div
            key={q.configId || q.questionCode}
            data-question-code={q.questionCode}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              gridColumn: isWide ? '1 / -1' : undefined,
            }}
          >
            <label style={{ fontSize: '0.84rem', fontWeight: 700, color: '#1e293b', lineHeight: 1.35 }}>
              <code
                style={{
                  color: '#1d4ed8',
                  background: '#eff6ff',
                  padding: '2px 6px',
                  borderRadius: 5,
                  marginRight: 6,
                  fontSize: '0.73rem',
                  fontWeight: 700,
                }}
              >
                {q.questionCode}
              </code>
              {q.titleEn}
              {evalState.isRequired && <span style={{ color: '#dc2626', marginLeft: 4 }}>*</span>}
            </label>
            {subtitleText && (
              <span style={{ fontSize: '0.76rem', color: '#64748b', marginTop: -2 }}>
                {subtitleText}
              </span>
            )}
            {renderControl(q, evalState.isRequired, Boolean(valError))}
            {q.helpTextEn && (
              <span style={{ fontSize: '0.74rem', color: '#64748b' }}>{q.helpTextEn}</span>
            )}
            {valError && (
              <span style={{ fontSize: '0.76rem', color: '#dc2626', fontWeight: 600 }}>
                {valError}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );

  if (embedded) {
    return (
      <div className="vcms-embedded-fields">
        {Object.entries(groupedByCategory).map(([categoryTitle, catQuestions]) => (
          <div key={categoryTitle} style={{ marginBottom: 12 }}>
            {!categoryId && stepFilter === null && Object.keys(groupedByCategory).length > 1 && (
              <div
                style={{
                  fontSize: '0.84rem',
                  fontWeight: 800,
                  color: '#1e3a8a',
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                  marginBottom: 12,
                  paddingBottom: 6,
                  borderBottom: '1px solid #e2e8f0',
                }}
              >
                {categoryTitle}
              </div>
            )}
            {renderFieldGrid(catQuestions)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      style={{
        marginTop: 18,
        padding: 20,
        borderRadius: 14,
        border: '1px solid #cbd5e1',
        background: '#f8fafc',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div>
          <strong style={{ color: '#0f172a', fontSize: '0.98rem' }}>
            {countryName || 'Country'} Consular Application Questions
          </strong>
          {(visaTypeName || visaPurposeName) && (
            <div style={{ fontSize: '0.8rem', color: '#475569', marginTop: 2 }}>
              {visaTypeName}
              {visaTypeName && visaPurposeName ? ' / ' : ''}
              {visaPurposeName || ''}
            </div>
          )}
        </div>
        <span
          style={{
            fontSize: '0.75rem',
            padding: '4px 10px',
            borderRadius: 999,
            background: '#e0e7ff',
            color: '#3730a3',
            fontWeight: 700,
          }}
        >
          {filteredQuestions.length} Active {filteredQuestions.length === 1 ? 'Question' : 'Questions'}
        </span>
      </div>

      {Object.entries(groupedByCategory).map(([categoryTitle, catQuestions]) => (
        <div key={categoryTitle} style={{ marginBottom: 18 }}>
          {!categoryId && stepFilter === null && Object.keys(groupedByCategory).length > 1 && (
            <div
              style={{
                fontSize: '0.82rem',
                fontWeight: 800,
                color: '#1e3a8a',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                marginBottom: 10,
                paddingBottom: 4,
                borderBottom: '1px solid #e2e8f0',
              }}
            >
              {categoryTitle}
            </div>
          )}
          {renderFieldGrid(catQuestions)}
        </div>
      ))}
    </div>
  );
}
