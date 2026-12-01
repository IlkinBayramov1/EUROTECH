import { apiClient } from '../client';

export interface AddServicePayload {
  dossierId: string;
  applicantId?: string;
  serviceType: string;
}

export interface CheckoutServicesPayload {
  dossierId: string;
  paymentMethod?: 'WALLET' | 'CARD' | 'STAGE';
  items: Array<{
    serviceType: string;
    applicantId?: string;
  }>;
}

export interface PurchaseServicesPayload {
  dossierId: string;
  paymentMethod: 'WALLET' | 'CARD';
  promoCode?: string;
  idempotencyKey?: string;
  items: Array<{
    serviceType: string;
    applicantId?: string;
  }>;
}

export interface UpgradeDossierPackagePayload {
  packageId: string;
  paymentMethod: 'WALLET' | 'CARD';
  promoCode?: string;
  idempotencyKey?: string;
}

export const additionalService = {
  getCatalog: () => apiClient.get('/services/catalog'),
  addService: (payload: AddServicePayload) => apiClient.post('/services/add', payload),
  checkout: (payload: CheckoutServicesPayload) => apiClient.post('/services/checkout', payload),
  purchaseServices: (payload: PurchaseServicesPayload) => apiClient.post('/services/purchase', payload),
  updateDossierPackage: (dossierId: string, payload: { packageId: string; groupBatchId?: string }) =>
    apiClient.patch(`/services/dossier/${dossierId}/package`, payload),
  upgradeDossierPackage: (dossierId: string, payload: UpgradeDossierPackagePayload) =>
    apiClient.post(`/services/dossier/${dossierId}/package/upgrade`, payload),
  removeService: (serviceId: string) => apiClient.delete(`/services/${serviceId}`),
};

export const serviceService = additionalService;
