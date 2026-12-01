import { apiClient } from '../client';
import { storage } from '../../utils/storage';
import type { DashboardRange } from '@/shared/types/admin.types';
import type { AgentDashboardAnalytics, AgentGroupStageFilter } from '@/shared/types/agent.types';

export interface CreateGroupPayload {
  name: string;
  destination: string;
  countryId?: string;
  visaTypeId?: string;
  visaPurposeId?: string;
  travelDate: string;
  duration?: string;
  projectReason?: string;
  package?: string;
  services?: any;
  paymentMethod?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  timeSlotId?: string;
  visaCenter?: string;
  applicants?: Array<{
    firstName?: string;
    lastName?: string;
    passportNumber?: string;
    dob?: string;
    issueDate?: string;
    expiryDate?: string;
    [key: string]: any;
  }>;
}

export interface PayoutPayload {
  amount: number;
  currency?: string;
  bankName: string;
  iban: string;
  swiftBic: string;
  accountHolder?: string;
}

const getAuthToken = (): string | null => {
  return (
    storage.getToken() ||
    sessionStorage.getItem('eurotech_access_token') ||
    localStorage.getItem('eurotech_access_token') ||
    sessionStorage.getItem('token') ||
    localStorage.getItem('token')
  );
};

export const agentService = {
  getAnalytics: (params?: { range?: DashboardRange; groupStatus?: AgentGroupStageFilter }) => {
    const qs = new URLSearchParams();
    if (params?.range) qs.set('range', params.range);
    if (params?.groupStatus && params.groupStatus !== 'ALL') qs.set('groupStatus', params.groupStatus);
    const queryStr = qs.toString();
    return apiClient.get<{ data?: { analytics: AgentDashboardAnalytics }; analytics?: AgentDashboardAnalytics }>(
      `/agent/analytics${queryStr ? `?${queryStr}` : ''}`
    );
  },

  createGroup: (payload: CreateGroupPayload) => apiClient.post('/agent/groups', payload),

  getGroups: () => apiClient.get('/agent/groups'),

  getAgentAppointments: () => apiClient.get('/agent/appointments'),

  getGroupById: (groupId: string) => apiClient.get(`/agent/groups/${groupId}`),

  updateGroup: (groupId: string, payload: { name?: string; paymentStatus?: string; travelDate?: string; destination?: string }) =>
    apiClient.patch(`/agent/groups/${groupId}`, payload),

  setGroupAppointment: (groupId: string, payload: { appointmentDate: string; appointmentTime?: string; location?: string }) =>
    apiClient.post(`/agent/groups/${groupId}/appointment`, payload),

  deleteGroup: (groupId: string) =>
    apiClient.delete(`/agent/groups/${groupId}`),

  submitGroup: (groupId: string) => apiClient.post(`/agent/groups/${groupId}/submit`),

  getGroupInvoicePdf: (groupId: string) => apiClient.get(`/agent/groups/${groupId}/invoice-pdf`),

  getWallet: () => apiClient.get('/agent/wallet'),

  requestPayout: (payload: PayoutPayload) => apiClient.post('/agent/payout-request', payload),

  saveBankDetails: (payload: { bankName: string; iban: string; swiftBic: string; accountHolder?: string }) =>
    apiClient.post('/agent/wallet/bank-details', payload),

  addApplicant: (groupId: string, payload: { firstName?: string; lastName?: string; passportNumber?: string; name?: string; passport?: string; dob?: string; birthDate?: string; formData?: any; [key: string]: any }) =>
    apiClient.post(`/agent/groups/${groupId}/applicants`, payload),

  removeApplicant: (groupId: string, applicantId: string) =>
    apiClient.delete(`/agent/groups/${groupId}/applicants/${applicantId}`),

  saveApplicantForm: (groupId: string, applicantId: string, formData: any) =>
    apiClient.patch(`/agent/groups/${groupId}/applicants/${applicantId}/form`, { formData }),

  getCustomerSelfFillData: (groupId: string, applicantId: string) =>
    apiClient.get(`/agent/self-fill/${groupId}/${applicantId}`),

  submitCustomerSelfFill: (groupId: string, applicantId: string, payload: any) =>
    apiClient.post(`/agent/self-fill/${groupId}/${applicantId}`, payload),

  uploadCustomerDoc: (groupId: string, applicantId: string, formData: FormData) =>
    apiClient.post(`/agent/self-fill/${groupId}/${applicantId}/upload`, formData),

  exportCsv: async () => {
    const token = getAuthToken();
    const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';
    const res = await fetch(`${API_URL}/agent/transactions/export-csv`, {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      throw new Error(errJson?.message || 'CSV faylını yükləmək mümkün olmadı.');
    }
    return await res.blob();
  },

  getCsvUrl: () => {
    const token = getAuthToken();
    const baseUrl = `${import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1'}/agent/transactions/export-csv`;
    return token ? `${baseUrl}?token=${encodeURIComponent(token)}` : baseUrl;
  },

  topupWallet: (data: { amount: number; currency?: string; method?: string; paymentMethod?: string; reference?: string; referenceCode?: string }) =>
    apiClient.post('/agent/wallet/topup', data),

  payGroupWithWallet: (groupId: string, data?: { promoCode?: string | null }) =>
    apiClient.post(`/agent/groups/${groupId}/pay-wallet`, data || {}),
};

