import { createContext, createSignal, JSXElement, untrack } from 'solid-js';
import { PharmacySelectionContextType } from '../PharmacySelect';

export const MockPharmacySelectionContext = createContext<PharmacySelectionContextType>();

export const mockPharmacySelectionContextValues = (): PharmacySelectionContextType => {
  const [pharmacyId, setPharmacyId] = createSignal<string | undefined>('test-pharmacy-id');
  const [fulfillmentType, setFulfillmentType] = createSignal<any>(undefined);
  const [updatePreferredPharmacy, setUpdatePreferredPharmacy] = createSignal(false);

  return {
    pharmacyId,
    fulfillmentType,
    updatePreferredPharmacy,
    autoRoutedPharmacyId: () => undefined,
    routingConstraints: () => [],
    combinedRoutingConstraint: () => ({
      prescriptions: [],
      routing_constraint_type: 'exclude' as const,
      constraint_pharmacies: []
    }),
    unroutablePharmacyIds: () => new Set<string>(),
    enableLocalPickup: () => true,
    enableSendToPatient: () => true,
    enableDeliveryPharmacies: () => true,
    partnerMailOrderPharmacyIds: () => undefined,
    setPharmacyId,
    setFulfillmentType,
    setUpdatePreferredPharmacy,
    fetchLocalPharmacies: async () => []
  };
};

interface MockPharmacySelectionProviderProps {
  children: JSXElement;
  enableLocalPickup?: boolean;
  enableSendToPatient?: boolean;
  enableDeliveryPharmacies?: boolean;
  partnerMailOrderPharmacyIds?: string[];
  unroutablePharmacyIds?: Set<string>;
}

export function MockPharmacySelectionProvider(props: MockPharmacySelectionProviderProps) {
  const mocks = untrack(() => ({
    ...mockPharmacySelectionContextValues(),
    enableLocalPickup: () => props.enableLocalPickup ?? true,
    enableSendToPatient: () => props.enableSendToPatient ?? true,
    enableDeliveryPharmacies: () => props.enableDeliveryPharmacies ?? true,
    partnerMailOrderPharmacyIds: () => props.partnerMailOrderPharmacyIds,
    unroutablePharmacyIds: () => props.unroutablePharmacyIds ?? new Set<string>()
  }));

  return (
    <MockPharmacySelectionContext.Provider value={mocks}>
      {props.children}
    </MockPharmacySelectionContext.Provider>
  );
}
