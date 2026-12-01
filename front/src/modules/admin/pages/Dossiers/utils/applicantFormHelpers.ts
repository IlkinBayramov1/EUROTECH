import {
  extractHydratedVcmsAnswer,
  type VcmsQuestionItem,
} from '@/modules/applicant/components/VcmsDynamicForm/DynamicVcmsFormRenderer';
import type {
  AdminApplicant,
  AdminApplicantDocument,
  AdminApplicantDocumentStats,
  AdminDossier,
} from '@/shared/types/admin.types';

export function sortApplicantsForAdmin(applicants: AdminApplicant[] = []): AdminApplicant[] {
  if (applicants.length <= 1) return [...applicants];
  return [...applicants].sort((a, b) => {
    const aPrim = a.familyRole === 'PRIMARY' ? 0 : 1;
    const bPrim = b.familyRole === 'PRIMARY' ? 0 : 1;
    if (aPrim !== bPrim) return aPrim - bPrim;
    const aOrd = Number.isFinite(Number(a.displayOrder)) ? Number(a.displayOrder) : 0;
    const bOrd = Number.isFinite(Number(b.displayOrder)) ? Number(b.displayOrder) : 0;
    if (aOrd !== bOrd) return aOrd - bOrd;
    const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (aTime !== bTime) return aTime - bTime;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

export function formatRoleLabel(
  role: string | undefined,
  isPrimary: boolean,
  isGroupOrCorporate: boolean
): string {
  if (isPrimary) return isGroupOrCorporate ? 'Lead / Primary' : 'Main Applicant';
  switch (String(role || '').toUpperCase()) {
    case 'SPOUSE':
      return 'Spouse';
    case 'CHILD':
      return 'Child';
    case 'DEPENDENT':
      return 'Dependent';
    default:
      return isGroupOrCorporate ? 'Member' : 'Co-Applicant';
  }
}

export function getApplicantFullName(app: Pick<AdminApplicant, 'firstName' | 'lastName'> | null | undefined): string {
  if (!app) return 'Unnamed Applicant';
  const full = `${app.firstName || ''} ${app.lastName || ''}`.trim();
  return full || 'Unnamed Applicant';
}

export function getApplicantInitials(app: Pick<AdminApplicant, 'firstName' | 'lastName'> | null | undefined): string {
  if (!app) return 'AP';
  const f = String(app.firstName || '').trim()[0] || '';
  const l = String(app.lastName || '').trim()[0] || '';
  return (f + l).toUpperCase() || 'AP';
}

export function buildFormDataForApplicant(
  curApp: AdminApplicant,
  dossier: AdminDossier | null,
  isPrimaryApplicant: boolean
): Record<string, any> {
  const rawForm = curApp.formDataJson && typeof curApp.formDataJson === 'object' ? curApp.formDataJson : {};

  const effectiveFirstName = curApp.firstName || rawForm.firstNames || rawForm.firstName || '';
  const effectiveLastName = curApp.lastName || rawForm.surname || rawForm.lastName || '';
  const effectiveBirthSurname = rawForm.surnameAtBirth || rawForm.birthSurname || '';
  const effectiveDob = curApp.birthDate
    ? String(curApp.birthDate).split('T')[0]
    : rawForm.dateOfBirth || rawForm.birthDate || rawForm.dob || '';
  const effectivePassport = curApp.passportNumber || rawForm.travelDocumentNumber || rawForm.passportNumber || '';
  const effectiveNationality = curApp.nationality || rawForm.currentNationality || rawForm.nationality || '';
  const effectiveGender = curApp.gender || rawForm.sex || rawForm.gender || '';
  const effectiveMarital = rawForm.civilStatus || rawForm.maritalStatus || '';
  const effectivePassportType = rawForm.travelDocumentType || rawForm.passportType || 'Ordinary Passport';
  const effectivePassportExpiry = rawForm.expirationDate || rawForm.passportExpiry || '';
  const effectivePurpose = rawForm.mainPurpose || rawForm.purpose || '';
  const effectiveDestination = rawForm.destinationMemberState || rawForm.destination || dossier?.country?.nameEn || '';
  const effectiveFirstEntry = rawForm.firstEntryMemberState || rawForm.firstEntry || dossier?.country?.nameEn || '';
  const effectiveEntries = rawForm.numberOfEntries || rawForm.entriesRequested || 'Single';
  const effectiveArrival = rawForm.intendedArrivalDate || rawForm.arrivalDate || '';
  const effectiveDeparture = rawForm.intendedDepartureDate || rawForm.departureDate || '';
  const effectiveDuration = rawForm.intendedDurationOfStay || rawForm.durationOfStay || '';
  const effectiveHotelName = rawForm.hotelName || rawForm.invitingOrgName || rawForm.invitingParty || '';
  const effectiveHotelAddress = rawForm.hotelAddress || rawForm.invitingAddress || rawForm.address || '';
  const effectiveHotelEmail = rawForm.hotelEmail || rawForm.invitingEmail || '';
  const effectiveHotelPhone = rawForm.hotelPhone || rawForm.invitingPhone || '';
  // Account owner phone/email fallback applies ONLY to the Main Applicant, NEVER to Co-Applicants!
  const effectiveApplicantPhone =
    rawForm.applicantPhone || rawForm.homePhone || rawForm.phone || (isPrimaryApplicant ? dossier?.user?.phone || '' : '');
  const effectiveApplicantEmail =
    rawForm.applicantEmail || rawForm.homeEmail || rawForm.email || (isPrimaryApplicant ? dossier?.user?.email || '' : '');
  const effectiveApplicantAddress = rawForm.applicantAddress || rawForm.homeAddress || '';

  return {
    ...rawForm,
    firstName: effectiveFirstName,
    firstNames: effectiveFirstName,
    lastName: effectiveLastName,
    surname: effectiveLastName,
    surnameAtBirth: effectiveBirthSurname,
    birthSurname: effectiveBirthSurname,
    dateOfBirth: effectiveDob,
    birthDate: effectiveDob,
    dob: effectiveDob,
    placeOfBirth: rawForm.placeOfBirth || rawForm.birthPlace || '',
    birthPlace: rawForm.placeOfBirth || rawForm.birthPlace || '',
    countryOfBirth: rawForm.countryOfBirth || rawForm.birthCountry || '',
    birthCountry: rawForm.countryOfBirth || rawForm.birthCountry || '',
    currentNationality: effectiveNationality,
    nationality: effectiveNationality,
    sex: effectiveGender,
    gender: effectiveGender,
    civilStatus: effectiveMarital,
    maritalStatus: effectiveMarital,
    mainPurpose: effectivePurpose,
    purpose: effectivePurpose,
    destinationMemberState: effectiveDestination,
    destination: effectiveDestination,
    firstEntryMemberState: effectiveFirstEntry,
    firstEntry: effectiveFirstEntry,
    numberOfEntries: effectiveEntries,
    entriesRequested: effectiveEntries,
    intendedArrivalDate: effectiveArrival,
    arrivalDate: effectiveArrival,
    intendedDepartureDate: effectiveDeparture,
    departureDate: effectiveDeparture,
    intendedDurationOfStay: effectiveDuration,
    durationOfStay: effectiveDuration,
    fingerprintsCollected: rawForm.fingerprintsCollected || 'no',
    travelDocumentType: effectivePassportType,
    passportType: effectivePassportType,
    travelDocumentNumber: effectivePassport,
    passportNumber: effectivePassport,
    issueDate: rawForm.issueDate || '',
    expirationDate: effectivePassportExpiry,
    passportExpiry: effectivePassportExpiry,
    issuedBy: rawForm.issuedBy || '',
    accommodationType: rawForm.accommodationType || 'hotel',
    hotelName: effectiveHotelName,
    invitingParty: effectiveHotelName,
    hotelAddress: effectiveHotelAddress,
    address: effectiveHotelAddress,
    hotelEmail: effectiveHotelEmail,
    hotelPhone: effectiveHotelPhone,
    costCoveredBy: rawForm.costCoveredBy || 'self',
    meansOfSupport: rawForm.meansOfSupport || '',
    currentOccupation: rawForm.currentOccupation || rawForm.occupation || '',
    employerName: rawForm.employerName || rawForm.organization || '',
    employerAddress: rawForm.employerAddress || '',
    applicantPhone: effectiveApplicantPhone,
    homePhone: effectiveApplicantPhone,
    phone: effectiveApplicantPhone,
    applicantEmail: effectiveApplicantEmail,
    homeEmail: effectiveApplicantEmail,
    email: effectiveApplicantEmail,
    applicantAddress: effectiveApplicantAddress,
    homeAddress: effectiveApplicantAddress,
  };
}

export function applyAliasedFieldChange(
  prev: Record<string, any>,
  field: string,
  value: any
): Record<string, any> {
  const updated: Record<string, any> = { ...prev, [field]: value };
  if (field === 'surname' || field === 'lastName') {
    updated.surname = value;
    updated.lastName = value;
  } else if (field === 'firstNames' || field === 'firstName') {
    updated.firstNames = value;
    updated.firstName = value;
  } else if (field === 'dateOfBirth' || field === 'birthDate' || field === 'dob') {
    updated.dateOfBirth = value;
    updated.birthDate = value;
    updated.dob = value;
  } else if (field === 'travelDocumentNumber' || field === 'passportNumber') {
    updated.travelDocumentNumber = value;
    updated.passportNumber = value;
  } else if (field === 'destinationMemberState' || field === 'destination') {
    updated.destinationMemberState = value;
    updated.destination = value;
  } else if (field === 'firstEntryMemberState' || field === 'firstEntry') {
    updated.firstEntryMemberState = value;
    updated.firstEntry = value;
  } else if (field === 'mainPurpose' || field === 'purpose') {
    updated.mainPurpose = value;
    updated.purpose = value;
  } else if (field === 'numberOfEntries' || field === 'entriesRequested') {
    updated.numberOfEntries = value;
    updated.entriesRequested = value;
  } else if (field === 'intendedArrivalDate' || field === 'arrivalDate') {
    updated.intendedArrivalDate = value;
    updated.arrivalDate = value;
  } else if (field === 'intendedDepartureDate' || field === 'departureDate') {
    updated.intendedDepartureDate = value;
    updated.departureDate = value;
  } else if (field === 'intendedDurationOfStay' || field === 'durationOfStay') {
    updated.intendedDurationOfStay = value;
    updated.durationOfStay = value;
  } else if (field === 'expirationDate' || field === 'passportExpiry') {
    updated.expirationDate = value;
    updated.passportExpiry = value;
  } else if (field === 'sex' || field === 'gender') {
    updated.sex = value;
    updated.gender = value;
  } else if (field === 'currentNationality' || field === 'nationality') {
    updated.currentNationality = value;
    updated.nationality = value;
  } else if (field === 'civilStatus' || field === 'maritalStatus') {
    updated.civilStatus = value;
    updated.maritalStatus = value;
  } else if (field === 'hotelName' || field === 'invitingParty') {
    updated.hotelName = value;
    updated.invitingParty = value;
  } else if (field === 'hotelAddress' || field === 'address') {
    updated.hotelAddress = value;
    updated.address = value;
  } else if (field === 'applicantPhone' || field === 'homePhone' || field === 'phone') {
    updated.applicantPhone = value;
    updated.homePhone = value;
    updated.phone = value;
  } else if (field === 'applicantEmail' || field === 'homeEmail' || field === 'email') {
    updated.applicantEmail = value;
    updated.homeEmail = value;
    updated.email = value;
  } else if (field === 'applicantAddress' || field === 'homeAddress') {
    updated.applicantAddress = value;
    updated.homeAddress = value;
  } else if (field === 'surnameAtBirth' || field === 'birthSurname') {
    updated.surnameAtBirth = value;
    updated.birthSurname = value;
  } else if (field === 'placeOfBirth' || field === 'birthPlace') {
    updated.placeOfBirth = value;
    updated.birthPlace = value;
  } else if (field === 'countryOfBirth' || field === 'birthCountry') {
    updated.countryOfBirth = value;
    updated.birthCountry = value;
  } else if (field === 'travelDocumentType' || field === 'passportType') {
    updated.travelDocumentType = value;
    updated.passportType = value;
  }
  return updated;
}

export function hydrateApplicantVcmsAnswers(
  applicant: AdminApplicant,
  questions: VcmsQuestionItem[] = []
): Record<string, any> {
  const qByCode = new Map(questions.map((q) => [q.questionCode, q]));
  const hydratedMap: Record<string, any> = {};

  if (Array.isArray(applicant.questionAnswers) && applicant.questionAnswers.length > 0) {
    for (const ans of applicant.questionAnswers) {
      if (!ans?.questionCode) continue;
      hydratedMap[ans.questionCode] = extractHydratedVcmsAnswer(ans, qByCode.get(ans.questionCode));
    }
    return hydratedMap;
  }

  if (applicant.vcmsAnswersByCode && typeof applicant.vcmsAnswersByCode === 'object') {
    for (const [qCode, ans] of Object.entries(applicant.vcmsAnswersByCode)) {
      hydratedMap[qCode] = extractHydratedVcmsAnswer(ans, qByCode.get(qCode));
    }
  }

  return hydratedMap;
}

export function formatVcmsDisplayValue(q: VcmsQuestionItem, rawValue: any): string {
  if (rawValue === undefined || rawValue === null) return '';
  const type = String(q.answerType || 'TEXT').toUpperCase();
  const options = Array.isArray(q.options) ? q.options : [];

  const resolveOption = (code: string): string => {
    const trimmed = String(code || '').trim();
    if (!trimmed) return '';
    const match = options.find(
      (o) => String(o.optionCode || '').toUpperCase() === trimmed.toUpperCase()
    );
    return match ? match.labelEn || match.labelAz || trimmed : trimmed;
  };

  if (type === 'MULTIPLE_SELECT') {
    const arr = Array.isArray(rawValue)
      ? rawValue
      : typeof rawValue === 'string'
        ? rawValue.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    return arr.map((item) => resolveOption(String(item))).filter(Boolean).join(', ');
  }

  if (type === 'SINGLE_SELECT') {
    const single = Array.isArray(rawValue) ? rawValue[0] : rawValue;
    return resolveOption(String(single || ''));
  }

  if (type === 'YES_NO' || type === 'BOOLEAN') {
    const norm = String(rawValue).trim().toLowerCase();
    if (norm === 'yes' || norm === 'true' || norm === '1') return 'Yes';
    if (norm === 'no' || norm === 'false' || norm === '0') return 'No';
    return String(rawValue).trim();
  }

  if (type === 'REPEATER') {
    const items = Array.isArray(rawValue) ? rawValue : [rawValue];
    const cleanItems = items
      .map((item) => {
        if (item === null || item === undefined) return '';
        if (typeof item === 'object') {
          return Object.entries(item)
            .filter(([, v]) => String(v || '').trim() !== '')
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ');
        }
        return String(item).trim();
      })
      .filter(Boolean);
    return cleanItems.join(' | ');
  }

  if (Array.isArray(rawValue)) {
    return rawValue.map((v) => String(v || '').trim()).filter(Boolean).join(', ');
  }
  if (typeof rawValue === 'object') {
    return Object.entries(rawValue)
      .filter(([, v]) => String(v || '').trim() !== '')
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
  }

  return String(rawValue).trim();
}

const LEGACY_CORE_KEYS = [
  'firstNames',
  'surname',
  'dateOfBirth',
  'placeOfBirth',
  'countryOfBirth',
  'currentNationality',
  'sex',
  'civilStatus',
  'travelDocumentNumber',
  'issueDate',
  'expirationDate',
  'issuedBy',
  'mainPurpose',
  'destinationMemberState',
  'intendedArrivalDate',
  'intendedDepartureDate',
  'hotelName',
  'currentOccupation',
  'applicantEmail',
  'applicantPhone',
];

export function computeLegacy37PointFillStats(
  app: AdminApplicant,
  dossier: AdminDossier | null,
  isPrimary: boolean
): { filled: number; total: number; pct: number } {
  const data = buildFormDataForApplicant(app, dossier, isPrimary);
  const filled = LEGACY_CORE_KEYS.filter((k) => String(data[k] || '').trim() !== '').length;
  const total = LEGACY_CORE_KEYS.length;
  return {
    filled,
    total,
    pct: total > 0 ? Math.round((filled / total) * 100) : 0,
  };
}

export function getApplicantDocStats(
  app: AdminApplicant,
  allDocuments: AdminApplicantDocument[] = []
): AdminApplicantDocumentStats {
  if (app.documentStats) return app.documentStats;
  const docs = Array.isArray(app.documents)
    ? app.documents
    : allDocuments.filter((d) => d.applicantId === app.id);

  let verified = 0;
  let pending = 0;
  let needsCorrection = 0;
  let rejected = 0;

  for (const d of docs) {
    if (d.status === 'VERIFIED') verified += 1;
    else if (d.status === 'NEEDS_CORRECTION') needsCorrection += 1;
    else if (d.status === 'REJECTED') rejected += 1;
    else pending += 1;
  }

  return {
    total: docs.length,
    verified,
    pending,
    needsCorrection,
    rejected,
  };
}
