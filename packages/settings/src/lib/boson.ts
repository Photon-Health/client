import { MailOrderPharmacyConfigs } from '../types';
import {
  BOSON_NEUTRON_NOVOCARE_PHARMACY_ID,
  CAREPOINT_PHARMACY_ID,
  CUREXA_PHARMACY_ID,
  GOGOMEDS_PHARMACY_ID,
  HONEYBEE_PHARMACY_ID,
  STRIVE_PHARMACY_ID,
  FUZERX_PHARMACY_ID,
  WELLS_PHARMACY_ID
} from '../pharmacies';

/**
 * All orgs inherit from default settings, so updates
 * to default settings can affect multiple orgs
 */

const defaultSettings = {
  provider: [CUREXA_PHARMACY_ID, CAREPOINT_PHARMACY_ID, FUZERX_PHARMACY_ID, HONEYBEE_PHARMACY_ID]
};

export const boson = function (organizationId: string | undefined): MailOrderPharmacyConfigs {
  const orgConfig = organizationId ? orgMailOrders[organizationId] : undefined;
  return {
    provider: orgConfig?.provider ?? defaultSettings.provider
  };
};

/**
 * Org-specific settings overrides
 */

const orgMailOrders: Record<string, Partial<MailOrderPharmacyConfigs>> = {
  // Test Telehealth (us)
  org_KzSVZBQixLRkqj5d: {
    provider: defaultSettings.provider.concat([
      WELLS_PHARMACY_ID,
      GOGOMEDS_PHARMACY_ID,
      STRIVE_PHARMACY_ID,
      BOSON_NEUTRON_NOVOCARE_PHARMACY_ID
    ])
  },
  // Remedy Test
  org_4aLQHXJ1XLuYfxe7: {
    provider: [WELLS_PHARMACY_ID]
  }
};
