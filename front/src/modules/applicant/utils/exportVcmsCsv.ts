import { vcmsApi, evaluateFrontendConditionSet } from '@/modules/admin/api/vcmsApi';
import {
  extractHydratedVcmsAnswer,
  isVcmsValueFilled,
  type VcmsCategoryItem,
  type VcmsQuestionItem,
} from '../components/VcmsDynamicForm/DynamicVcmsFormRenderer';

function formatReadableAnswerForCsv(q: VcmsQuestionItem, rawVal: any): string {
  if (!isVcmsValueFilled(q, rawVal)) return '-';
  const type = String(q.answerType || 'TEXT').toUpperCase();
  if (['SINGLE_SELECT', 'MULTIPLE_SELECT'].includes(type)) {
    const codes = Array.isArray(rawVal) ? rawVal : [rawVal];
    const opts = q.options || [];
    return codes
      .map((code) => {
        const matched = opts.find((o) => String(o.optionCode).toUpperCase() === String(code).toUpperCase());
        return matched ? matched.labelEn : String(code);
      })
      .join(', ');
  }
  if (Array.isArray(rawVal)) {
    return rawVal.filter((v) => String(v || '').trim() !== '').join('; ');
  }
  return String(rawVal);
}

export interface ExportVcmsCsvParams {
  dossierId: string;
  dossierNumber?: string;
  destinationName?: string;
  visaTypeName?: string;
  visaPurposeName?: string;
  applicant: {
    id: string;
    firstName?: string;
    lastName?: string;
    passportNumber?: string;
    progress?: number;
  };
}

export async function exportApplicantVcmsCsv({
  dossierId,
  dossierNumber,
  destinationName,
  visaTypeName: fallbackVisaType,
  visaPurposeName: fallbackVisaPurpose,
  applicant,
}: ExportVcmsCsvParams): Promise<void> {
  const res = await vcmsApi.getApplicantAnswers(dossierId, applicant.id);
  const data = res.data || {};
  const qs: VcmsQuestionItem[] = data.schema?.questions || [];
  const cats: VcmsCategoryItem[] = data.schema?.categories || [];
  const qByCode = new Map(qs.map((q) => [q.questionCode, q]));
  const answersMap: Record<string, any> = {};

  for (const ans of data.savedAnswers || []) {
    answersMap[ans.questionCode] = extractHydratedVcmsAnswer(ans, qByCode.get(ans.questionCode));
  }

  const destName = destinationName || data.schema?.purpose?.country?.nameEn || 'Destination';
  const visaTypeName = data.visaType?.nameEn || fallbackVisaType || '-';
  const purposeName = data.visaPurpose?.nameEn || data.schema?.purpose?.nameEn || fallbackVisaPurpose || '-';
  const progPct = data.progress?.progressPct ?? applicant.progress ?? 0;
  const fullName = `${applicant.firstName || ''} ${applicant.lastName || ''}`.trim() || 'Applicant';

  const rows: string[][] = [
    ['EUROTECH VISA & IMMIGRATION SERVICES - CONSULAR APPLICATION DATA SHEET'],
    ['Export Timestamp', new Date().toISOString()],
    ['Dossier Reference', dossierNumber || dossierId],
    ['Destination Country', destName],
    ['Visa Type', visaTypeName],
    ['Visa Purpose', purposeName],
    ['Applicant Name', fullName],
    ['Passport Number', (applicant.passportNumber || '-').toUpperCase()],
    ['Completion Progress', `${progPct}%`],
    [''],
    ['SECTION', 'QUESTION CODE', 'QUESTION', 'ANSWER'],
  ];

  if (cats.length > 0) {
    for (const cat of cats) {
      const catQuestions = (
        cat.questions && cat.questions.length > 0
          ? cat.questions
          : qs.filter((q) => (cat.id === 'UNCATEGORIZED' ? !q.categoryId : q.categoryId === cat.id))
      ).filter((q) => evaluateFrontendConditionSet(q, answersMap).isVisible);

      for (const q of catQuestions) {
        rows.push([
          cat.nameEn || 'Section',
          q.questionCode,
          q.titleEn || q.officialTextEn || q.questionCode,
          formatReadableAnswerForCsv(q, answersMap[q.questionCode]),
        ]);
      }
    }
  } else {
    const visibleQs = qs.filter((q) => evaluateFrontendConditionSet(q, answersMap).isVisible);
    for (const q of visibleQs) {
      rows.push([
        q.categoryNameEn || 'Consular Questions',
        q.questionCode,
        q.titleEn || q.officialTextEn || q.questionCode,
        formatReadableAnswerForCsv(q, answersMap[q.questionCode]),
      ]);
    }
  }

  const csvContent =
    '\uFEFF' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Application_Sheet_${destName}_${applicant.firstName || 'Applicant'}_${applicant.lastName || ''}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
