import React from 'react';
import type { AdminApplicant } from '@/shared/types/admin.types';

interface Harmonized37PointFieldsProps {
  formData: Record<string, any>;
  applicant: AdminApplicant;
  dossierCountryName?: string;
  isEditing: boolean;
  onFieldChange: (field: string, value: any) => void;
}

export default function Harmonized37PointFields({
  formData,
  applicant,
  dossierCountryName,
  isEditing,
  onFieldChange,
}: Harmonized37PointFieldsProps) {
  return (
    <div className="qa-sections-grid">
      {/* Section 1: Travel Details & Plans */}
      <div className="qa-card">
        <h4>1. Travel Details & Plans (Boxes 21, 23-25, 27-28)</h4>
        <div className="qa-rows">
          <div className="qa-row">
            <span className="qa-k">Main Purpose of Journey:</span>
            {isEditing ? (
              <select
                className="qa-input-field"
                value={formData.mainPurpose || ''}
                onChange={(e) => onFieldChange('mainPurpose', e.target.value)}
              >
                <option value="">Select Purpose</option>
                <option value="Tourism">Tourism</option>
                <option value="Business">Business</option>
                <option value="Visiting family or friends">Visiting family or friends</option>
                <option value="Cultural">Cultural</option>
                <option value="Sports">Sports</option>
                <option value="Official visit">Official visit</option>
                <option value="Medical reasons">Medical reasons</option>
                <option value="Study">Study</option>
                <option value="Transit">Airport transit</option>
                <option value="Other">Other</option>
              </select>
            ) : (
              <span className="qa-v">{formData.mainPurpose || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Member State of Destination:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.destinationMemberState || ''}
                onChange={(e) => onFieldChange('destinationMemberState', e.target.value)}
                placeholder="E.g. Germany, Hungary"
              />
            ) : (
              <span className="qa-v">{formData.destinationMemberState || dossierCountryName || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Member State of First Entry:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.firstEntryMemberState || ''}
                onChange={(e) => onFieldChange('firstEntryMemberState', e.target.value)}
                placeholder="E.g. Hungary, Poland"
              />
            ) : (
              <span className="qa-v">{formData.firstEntryMemberState || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Number of Entries Requested:</span>
            {isEditing ? (
              <select
                className="qa-input-field"
                value={formData.numberOfEntries || 'Single'}
                onChange={(e) => onFieldChange('numberOfEntries', e.target.value)}
              >
                <option value="Single">Single Entry</option>
                <option value="Two">Two Entries</option>
                <option value="Multiple">Multiple Entries</option>
              </select>
            ) : (
              <span className="qa-v">{formData.numberOfEntries || 'Single'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Intended Date of Arrival:</span>
            {isEditing ? (
              <input
                type="date"
                className="qa-input-field"
                value={formData.intendedArrivalDate || ''}
                onChange={(e) => onFieldChange('intendedArrivalDate', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.intendedArrivalDate || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Intended Date of Departure:</span>
            {isEditing ? (
              <input
                type="date"
                className="qa-input-field"
                value={formData.intendedDepartureDate || ''}
                onChange={(e) => onFieldChange('intendedDepartureDate', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.intendedDepartureDate || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Duration of Intended Stay (Days):</span>
            {isEditing ? (
              <input
                type="number"
                className="qa-input-field"
                value={formData.intendedDurationOfStay || ''}
                onChange={(e) => onFieldChange('intendedDurationOfStay', e.target.value)}
                placeholder="E.g. 15"
              />
            ) : (
              <span className="qa-v">
                {formData.intendedDurationOfStay ? `${formData.intendedDurationOfStay} days` : '—'}
              </span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Fingerprints Collected Previously:</span>
            {isEditing ? (
              <select
                className="qa-input-field"
                value={formData.fingerprintsCollected || 'no'}
                onChange={(e) => onFieldChange('fingerprintsCollected', e.target.value)}
              >
                <option value="no">No</option>
                <option value="yes">Yes</option>
              </select>
            ) : (
              <span className="qa-v">{formData.fingerprintsCollected === 'yes' ? 'Yes' : 'No'}</span>
            )}
          </div>
        </div>
      </div>

      {/* Section 2: Personal Identification */}
      <div className="qa-card">
        <h4>2. Personal Identification (Boxes 1-11)</h4>
        <div className="qa-rows">
          <div className="qa-row">
            <span className="qa-k">Surname (Family name):</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.surname || ''}
                onChange={(e) => onFieldChange('surname', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.surname || applicant.lastName || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Surname at Birth (Former surname):</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.surnameAtBirth || ''}
                onChange={(e) => onFieldChange('surnameAtBirth', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.surnameAtBirth || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">First Name(s) (Given names):</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.firstNames || ''}
                onChange={(e) => onFieldChange('firstNames', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.firstNames || applicant.firstName || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Date of Birth:</span>
            {isEditing ? (
              <input
                type="date"
                className="qa-input-field"
                value={formData.dateOfBirth || ''}
                onChange={(e) => onFieldChange('dateOfBirth', e.target.value)}
              />
            ) : (
              <span className="qa-v">
                {formData.dateOfBirth || (applicant.birthDate ? String(applicant.birthDate).split('T')[0] : '—')}
              </span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Place of Birth:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.placeOfBirth || ''}
                onChange={(e) => onFieldChange('placeOfBirth', e.target.value)}
                placeholder="City of birth"
              />
            ) : (
              <span className="qa-v">{formData.placeOfBirth || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Country of Birth:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.countryOfBirth || ''}
                onChange={(e) => onFieldChange('countryOfBirth', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.countryOfBirth || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Current Nationality:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.currentNationality || ''}
                onChange={(e) => onFieldChange('currentNationality', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.currentNationality || applicant.nationality || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Sex / Gender:</span>
            {isEditing ? (
              <select
                className="qa-input-field"
                value={formData.sex || formData.gender || ''}
                onChange={(e) => onFieldChange('sex', e.target.value)}
              >
                <option value="">Select Gender</option>
                <option value="MALE">Male</option>
                <option value="FEMALE">Female</option>
              </select>
            ) : (
              <span className="qa-v">{formData.sex || applicant.gender || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Civil Status:</span>
            {isEditing ? (
              <select
                className="qa-input-field"
                value={formData.civilStatus || ''}
                onChange={(e) => onFieldChange('civilStatus', e.target.value)}
              >
                <option value="">Select Status</option>
                <option value="Single">Single</option>
                <option value="Married">Married</option>
                <option value="Separated">Separated</option>
                <option value="Divorced">Divorced</option>
                <option value="Widow(er)">Widow(er)</option>
                <option value="Other">Other</option>
              </select>
            ) : (
              <span className="qa-v">{formData.civilStatus || '—'}</span>
            )}
          </div>
        </div>
      </div>

      {/* Section 3: Travel Document */}
      <div className="qa-card">
        <h4>3. Travel Document (Passport - Boxes 12-17)</h4>
        <div className="qa-rows">
          <div className="qa-row">
            <span className="qa-k">Type of Travel Document:</span>
            {isEditing ? (
              <select
                className="qa-input-field"
                value={formData.travelDocumentType || 'Ordinary Passport'}
                onChange={(e) => onFieldChange('travelDocumentType', e.target.value)}
              >
                <option value="Ordinary Passport">Ordinary Passport</option>
                <option value="Diplomatic Passport">Diplomatic Passport</option>
                <option value="Service Passport">Service Passport</option>
                <option value="Official Passport">Official Passport</option>
                <option value="Special Passport">Special Passport</option>
              </select>
            ) : (
              <span className="qa-v">{formData.travelDocumentType || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Number of Travel Document:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field font-mono"
                value={formData.travelDocumentNumber || ''}
                onChange={(e) => onFieldChange('travelDocumentNumber', e.target.value)}
              />
            ) : (
              <span className="qa-v font-mono">
                {formData.travelDocumentNumber || applicant.passportNumber || '—'}
              </span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Date of Issue:</span>
            {isEditing ? (
              <input
                type="date"
                className="qa-input-field"
                value={formData.issueDate || ''}
                onChange={(e) => onFieldChange('issueDate', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.issueDate || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Valid Until (Expiration Date):</span>
            {isEditing ? (
              <input
                type="date"
                className="qa-input-field"
                value={formData.expirationDate || ''}
                onChange={(e) => onFieldChange('expirationDate', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.expirationDate || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Issued By (Country / Authority):</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.issuedBy || ''}
                onChange={(e) => onFieldChange('issuedBy', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.issuedBy || '—'}</span>
            )}
          </div>
        </div>
      </div>

      {/* Section 4: Stay & Financial Solvency */}
      <div className="qa-card">
        <h4>4. Stay & Financial Solvency (Boxes 30-33)</h4>
        <div className="qa-rows">
          <div className="qa-row">
            <span className="qa-k">Accommodation Type:</span>
            {isEditing ? (
              <select
                className="qa-input-field"
                value={formData.accommodationType || 'hotel'}
                onChange={(e) => onFieldChange('accommodationType', e.target.value)}
              >
                <option value="hotel">Hotel / Commercial Accommodation</option>
                <option value="host">Inviting Individual / Host</option>
                <option value="company">Inviting Company / Institution</option>
              </select>
            ) : (
              <span className="qa-v">{formData.accommodationType || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Hotel or Inviting Entity Name:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.hotelName || ''}
                onChange={(e) => onFieldChange('hotelName', e.target.value)}
                placeholder="Hotel name or inviting organization"
              />
            ) : (
              <span className="qa-v">{formData.hotelName || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Address in Destination:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.hotelAddress || ''}
                onChange={(e) => onFieldChange('hotelAddress', e.target.value)}
                placeholder="Full street address and city"
              />
            ) : (
              <span className="qa-v">{formData.hotelAddress || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Inviting / Hotel Contact Phone:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.hotelPhone || ''}
                onChange={(e) => onFieldChange('hotelPhone', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.hotelPhone || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Cost of Travelling Covered By:</span>
            {isEditing ? (
              <select
                className="qa-input-field"
                value={formData.costCoveredBy || 'self'}
                onChange={(e) => onFieldChange('costCoveredBy', e.target.value)}
              >
                <option value="self">By the applicant himself/herself</option>
                <option value="sponsor">By a sponsor (host, company, organisation)</option>
              </select>
            ) : (
              <span className="qa-v">
                {formData.costCoveredBy === 'sponsor'
                  ? 'By a sponsor / company'
                  : formData.costCoveredBy
                    ? 'By the applicant'
                    : '—'}
              </span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Means of Financial Support:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.meansOfSupport || ''}
                onChange={(e) => onFieldChange('meansOfSupport', e.target.value)}
                placeholder="E.g. Credit card, Cash, Prepaid accommodation"
              />
            ) : (
              <span className="qa-v">{formData.meansOfSupport || '—'}</span>
            )}
          </div>
        </div>
      </div>

      {/* Section 5: Contacts & Employment */}
      <div className="qa-card">
        <h4>5. Contacts & Employment (Boxes 18-20)</h4>
        <div className="qa-rows">
          <div className="qa-row">
            <span className="qa-k">Current Occupation:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.currentOccupation || ''}
                onChange={(e) => onFieldChange('currentOccupation', e.target.value)}
                placeholder="Job title / profession"
              />
            ) : (
              <span className="qa-v">{formData.currentOccupation || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Employer / Organisation Name:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.employerName || ''}
                onChange={(e) => onFieldChange('employerName', e.target.value)}
                placeholder="Company or institution name"
              />
            ) : (
              <span className="qa-v">{formData.employerName || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Employer Address & Phone:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.employerAddress || ''}
                onChange={(e) => onFieldChange('employerAddress', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.employerAddress || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Applicant Mobile Phone:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.applicantPhone || ''}
                onChange={(e) => onFieldChange('applicantPhone', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.applicantPhone || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Applicant Email Address:</span>
            {isEditing ? (
              <input
                type="email"
                className="qa-input-field"
                value={formData.applicantEmail || ''}
                onChange={(e) => onFieldChange('applicantEmail', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.applicantEmail || '—'}</span>
            )}
          </div>

          <div className="qa-row">
            <span className="qa-k">Applicant Home Address:</span>
            {isEditing ? (
              <input
                type="text"
                className="qa-input-field"
                value={formData.applicantAddress || ''}
                onChange={(e) => onFieldChange('applicantAddress', e.target.value)}
              />
            ) : (
              <span className="qa-v">{formData.applicantAddress || '—'}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
