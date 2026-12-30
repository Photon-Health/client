import { render, screen } from '@solidjs/testing-library';
import userEvent from '@testing-library/user-event';
import { createEffect, createSignal, For, useContext } from 'solid-js';
import { vi } from 'vitest';
import { MockPrescribeContext, MockPrescribeProvider } from '../TestMocks/MockPrescribeProvider';
import {
  MockPrescribeEventDispatchContext,
  MockPrescribeEventDispatchProvider,
  useMockPrescribeEventDispatch
} from '../TestMocks/MockPrescribeEventDispatchProvider';
import {
  MockPharmacySelectionContext,
  MockPharmacySelectionProvider
} from '../TestMocks/MockPharmacySelectionProvider';
import { PharmacySelectionContextType } from '../PharmacySelect';
import { PharmacyOption } from '../PharmacySearch/PharmacySearch';
import { PharmacySelect } from './PharmacySelect';

const ROUTING_ALERT_TEXT =
  'One or more prescriptions in the order cannot be filled at this pharmacy.';

vi.mock('../PrescribeProvider', () => {
  return {
    usePrescribe: () => useContext(MockPrescribeContext)
  };
});

vi.mock('../PrescribeEventDispatchProvider', () => {
  return {
    usePrescribeEventDispatch: () => useContext(MockPrescribeEventDispatchContext)
  };
});

vi.mock('../PharmacySelect', () => {
  return {
    usePharmacySelectionContext: () => useContext(MockPharmacySelectionContext)
  };
});

// Mock child components that make SDK/GraphQL calls
vi.mock('../PharmacySearch', () => ({
  default: () => <div data-testid="pickup-search">Pickup Search Mock</div>
}));

vi.mock('./SendToPatient', () => ({
  SendToPatient: () => <div data-testid="send-to-patient">Send To Patient Mock</div>
}));

vi.mock('../PharmacySearch/MailOrderPharmacySearch', () => ({
  MailOrderPharmacySearch: (props: {
    selected?: PharmacyOption;
    selectPharmacy: (pharmacy: PharmacyOption) => void;
  }) => (
    <div>
      <div data-testid="search-pharmacy-selection">{props.selected?.name ?? 'None'}</div>
      <For each={['phr_search_1', 'phr_search_2']}>
        {(pharmacyId) => (
          <button
            onClick={() =>
              props.selectPharmacy({
                id: pharmacyId,
                name: pharmacyId,
                address: { street1: '1 Main', city: 'New York', state: 'NY' }
              })
            }
          >
            Search result {pharmacyId}
          </button>
        )}
      </For>
    </div>
  )
}));

vi.mock('./PartnerMailOrderPharmacy', () => ({
  PartnerMailOrderPharmacy: (props: { pharmacyId: string }) => (
    <span data-testid={`partner-pharmacy-${props.pharmacyId}`}>{props.pharmacyId}</span>
  )
}));

test('prevents pharmacy selection when address is missing', () => {
  render(() => (
    <MockPrescribeEventDispatchProvider>
      <MockPharmacySelectionProvider
        enableSendToPatient={false}
        enableLocalPickup={true}
        enableDeliveryPharmacies={false}
      >
        <MockPrescribeProvider>
          <PharmacySelect address="" patientIds={['pat_123']} />
        </MockPrescribeProvider>
      </MockPharmacySelectionProvider>
    </MockPrescribeEventDispatchProvider>
  ));

  expect(
    screen.getByText('Please add a patient address to select a pharmacy.')
  ).toBeInTheDocument();
});

test('tab switching updates fulfillment type and preserves pharmacy selection per tab', async () => {
  const user = userEvent.setup();
  let ctxRef!: PharmacySelectionContextType;

  const ContextSpy = () => {
    ctxRef = useContext(MockPharmacySelectionContext)!;
    return null;
  };

  render(() => (
    <MockPrescribeEventDispatchProvider>
      <MockPharmacySelectionProvider
        enableSendToPatient={true}
        enableLocalPickup={true}
        enableDeliveryPharmacies={true}
        partnerMailOrderPharmacyIds={['phr_partner_1', 'phr_partner_2']}
      >
        <MockPrescribeProvider>
          <ContextSpy />
          <PharmacySelect address="123 Main St, New York, NY 10001" patientIds={['pat_123']} />
        </MockPrescribeProvider>
      </MockPharmacySelectionProvider>
    </MockPrescribeEventDispatchProvider>
  ));

  expect(ctxRef.fulfillmentType()).toBeUndefined();
  expect(screen.getByText('Send To Patient Mock')).toBeInTheDocument();

  await user.click(screen.getByText('Local Pickup'));
  expect(ctxRef.fulfillmentType()).toBe('PICK_UP');
  expect(ctxRef.pharmacyId()).toBeUndefined();

  await user.click(screen.getByText('Mail Order'));
  expect(ctxRef.fulfillmentType()).toBe('MAIL_ORDER');
  expect(ctxRef.pharmacyId()).toBeUndefined();

  await user.click(screen.getByTestId('partner-pharmacy-phr_partner_1'));
  expect(ctxRef.fulfillmentType()).toBe('MAIL_ORDER');
  expect(ctxRef.pharmacyId()).toBe('phr_partner_1');

  await user.click(screen.getByText('Send to Patient'));
  expect(ctxRef.fulfillmentType()).toBeUndefined();
  expect(ctxRef.pharmacyId()).toBeUndefined();

  await user.click(screen.getByText('Mail Order'));
  expect(ctxRef.fulfillmentType()).toBe('MAIL_ORDER');
  expect(ctxRef.pharmacyId()).toBe('phr_partner_1');

  await user.click(screen.getByTestId('partner-pharmacy-phr_partner_2'));
  expect(ctxRef.fulfillmentType()).toBe('MAIL_ORDER');
  expect(ctxRef.pharmacyId()).toBe('phr_partner_2');

  await user.click(screen.getByText('Local Pickup'));
  expect(ctxRef.fulfillmentType()).toBe('PICK_UP');
  expect(ctxRef.pharmacyId()).toBeUndefined();

  await user.click(screen.getByText('Mail Order'));
  expect(ctxRef.pharmacyId()).toBe('phr_partner_2');
});

describe('choosing between search and partner pharmacies', () => {
  test('clears the search pharmacy when a partner pharmacy is picked', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_partner_1']
    });

    await user.click(screen.getByText('Search result phr_search_1'));
    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('phr_search_1');

    await user.click(screen.getByTestId('partner-pharmacy-phr_partner_1'));

    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('None');
    expect(screen.getByRole('radio')).toBeChecked();
    expect(selectionContext().pharmacyId()).toBe('phr_partner_1');
  });

  test('unchecks the partner pharmacy when a search pharmacy is picked', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_partner_1']
    });

    await user.click(screen.getByTestId('partner-pharmacy-phr_partner_1'));
    expect(screen.getByRole('radio')).toBeChecked();

    await user.click(screen.getByText('Search result phr_search_1'));

    expect(screen.getByRole('radio')).not.toBeChecked();
    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('phr_search_1');
    expect(selectionContext().pharmacyId()).toBe('phr_search_1');
  });

  test('checks the partner card when that partner is picked from the search', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_search_1']
    });

    await user.click(screen.getByText('Search result phr_search_1'));

    expect(screen.getByRole('radio')).toBeChecked();
    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('phr_search_1');
    expect(selectionContext().pharmacyId()).toBe('phr_search_1');
  });

  test('never publishes an empty selection while switching between search and partner pharmacies', async () => {
    const { user, publishedPharmacyIds } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_partner_1']
    });
    publishedPharmacyIds.length = 0;

    await user.click(screen.getByText('Search result phr_search_1'));
    await user.click(screen.getByTestId('partner-pharmacy-phr_partner_1'));
    await user.click(screen.getByText('Search result phr_search_2'));

    expect(publishedPharmacyIds).toEqual(['phr_search_1', 'phr_partner_1', 'phr_search_2']);
  });

  test('keeps the search pharmacy when switching tabs and back', async () => {
    const { user, selectionContext } = renderMailOrderSelect({ enableLocalPickup: true });

    await user.click(screen.getByText('Mail Order'));
    await user.click(screen.getByText('Search result phr_search_1'));
    await user.click(screen.getByText('Local Pickup'));
    expect(selectionContext().pharmacyId()).toBeUndefined();

    await user.click(screen.getByText('Mail Order'));

    expect(selectionContext().pharmacyId()).toBe('phr_search_1');
    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('phr_search_1');
  });

  test.each([
    { source: 'search', pickedText: 'Search result phr_search_1', pharmacyId: 'phr_search_1' },
    { source: 'partner', pickedText: 'phr_partner_1', pharmacyId: 'phr_partner_1' }
  ])('tracks a $source pharmacy pick', async ({ pickedText, pharmacyId }) => {
    const { user, trackedPharmacyIdInteractions } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_partner_1']
    });

    await user.click(screen.getByText(pickedText));

    expect(trackedPharmacyIdInteractions()).toEqual([pharmacyIdInteraction(pharmacyId)]);
  });
});

describe('when the selected mail order pharmacy cannot fill the order', () => {
  test('clears an unroutable search pharmacy and alerts the prescriber when there are no partner pharmacies', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      initialUnroutablePharmacyIds: ['phr_search_1']
    });

    await user.click(screen.getByText('Search result phr_search_1'));

    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();
    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('None');
    expect(selectionContext().pharmacyId()).toBeUndefined();
    expect(selectionContext().fulfillmentType()).toBe('MAIL_ORDER');
  });

  test('clears a search pharmacy that becomes unroutable after it was selected', async () => {
    const { user, selectionContext, setUnroutablePharmacyIds } = renderMailOrderSelect();

    await user.click(screen.getByText('Search result phr_search_1'));
    expect(selectionContext().pharmacyId()).toBe('phr_search_1');
    expect(screen.queryByText(ROUTING_ALERT_TEXT)).not.toBeInTheDocument();

    setUnroutablePharmacyIds(new Set(['phr_search_1']));

    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();
    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('None');
    expect(selectionContext().pharmacyId()).toBeUndefined();
  });

  test('clears an unroutable partner pharmacy without switching to another partner', async () => {
    const { user, selectionContext, setUnroutablePharmacyIds } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_partner_1', 'phr_partner_2']
    });

    await user.click(screen.getByTestId('partner-pharmacy-phr_partner_1'));
    expect(selectionContext().pharmacyId()).toBe('phr_partner_1');

    setUnroutablePharmacyIds(new Set(['phr_partner_1']));

    expect(selectionContext().pharmacyId()).toBeUndefined();
    screen
      .getAllByRole('radio')
      .forEach((partnerMailOrderPharmacyRadio) =>
        expect(partnerMailOrderPharmacyRadio).not.toBeChecked()
      );
    expect(screen.getAllByText(ROUTING_ALERT_TEXT)).toHaveLength(1);
  });

  test('does not switch an unroutable search pharmacy to a partner pharmacy', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_partner_1'],
      initialUnroutablePharmacyIds: ['phr_search_1']
    });

    await user.click(screen.getByText('Search result phr_search_1'));

    expect(selectionContext().pharmacyId()).toBeUndefined();
    expect(screen.getByRole('radio')).not.toBeChecked();
    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();
  });

  test('alerts under the search as well as on the partner card when an unroutable partner is picked from the search', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_search_1', 'phr_partner_1'],
      initialUnroutablePharmacyIds: ['phr_search_1']
    });
    expect(screen.getAllByText(ROUTING_ALERT_TEXT)).toHaveLength(1);

    await user.click(screen.getByText('Search result phr_search_1'));

    expect(screen.getAllByText(ROUTING_ALERT_TEXT)).toHaveLength(2);
    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('None');
    expect(selectionContext().pharmacyId()).toBeUndefined();
    screen
      .getAllByRole('radio')
      .forEach((partnerMailOrderPharmacyRadio) =>
        expect(partnerMailOrderPharmacyRadio).not.toBeChecked()
      );
  });

  test('tracks but never publishes an unroutable search pharmacy', async () => {
    const { user, publishedPharmacyIds, trackedPharmacyIdInteractions } = renderMailOrderSelect({
      initialUnroutablePharmacyIds: ['phr_search_1']
    });

    await user.click(screen.getByText('Search result phr_search_1'));

    expect(publishedPharmacyIds).not.toContain('phr_search_1');
    expect(trackedPharmacyIdInteractions()).toEqual([pharmacyIdInteraction('phr_search_1')]);
  });

  test('does not let the prescriber pick an unroutable partner pharmacy', async () => {
    const { user, selectionContext, trackedPharmacyIdInteractions } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_partner_1'],
      initialUnroutablePharmacyIds: ['phr_partner_1']
    });

    await user.click(screen.getByTestId('partner-pharmacy-phr_partner_1'));

    expect(screen.getByRole('radio')).not.toBeChecked();
    expect(selectionContext().pharmacyId()).toBeUndefined();
    expect(trackedPharmacyIdInteractions()).toEqual([]);
  });

  test('clears both the search and the partner card when a partner picked from the search becomes unroutable', async () => {
    const { user, selectionContext, setUnroutablePharmacyIds } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_search_1']
    });

    await user.click(screen.getByText('Search result phr_search_1'));
    expect(screen.getByRole('radio')).toBeChecked();

    setUnroutablePharmacyIds(new Set(['phr_search_1']));

    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('None');
    expect(screen.getByRole('radio')).not.toBeChecked();
    expect(selectionContext().pharmacyId()).toBeUndefined();
  });

  test('removes the search alert when a partner pharmacy is picked instead', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_partner_1'],
      initialUnroutablePharmacyIds: ['phr_search_1']
    });

    await user.click(screen.getByText('Search result phr_search_1'));
    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();

    await user.click(screen.getByTestId('partner-pharmacy-phr_partner_1'));

    expect(screen.queryByText(ROUTING_ALERT_TEXT)).not.toBeInTheDocument();
    expect(selectionContext().pharmacyId()).toBe('phr_partner_1');
  });

  test('removes the alert without restoring the selection when the pharmacy becomes routable again', async () => {
    const { user, selectionContext, setUnroutablePharmacyIds } = renderMailOrderSelect({
      initialUnroutablePharmacyIds: ['phr_search_1']
    });

    await user.click(screen.getByText('Search result phr_search_1'));
    setUnroutablePharmacyIds(new Set<string>());

    expect(screen.queryByText(ROUTING_ALERT_TEXT)).not.toBeInTheDocument();
    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('None');
    expect(selectionContext().pharmacyId()).toBeUndefined();
  });

  test('empties the selection when an unroutable search pharmacy is picked after a partner pharmacy', async () => {
    const { user, publishedPharmacyIds } = renderMailOrderSelect({
      partnerMailOrderPharmacyIds: ['phr_partner_1'],
      initialUnroutablePharmacyIds: ['phr_search_1']
    });
    publishedPharmacyIds.length = 0;

    await user.click(screen.getByTestId('partner-pharmacy-phr_partner_1'));
    await user.click(screen.getByText('Search result phr_search_1'));

    expect(publishedPharmacyIds).toEqual(['phr_partner_1', undefined]);
    expect(screen.getByRole('radio')).not.toBeChecked();
    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();
  });

  test('accepts a routable pharmacy afterwards and removes the alert', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      initialUnroutablePharmacyIds: ['phr_search_1']
    });

    await user.click(screen.getByText('Search result phr_search_1'));
    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();

    await user.click(screen.getByText('Search result phr_search_2'));

    expect(screen.queryByText(ROUTING_ALERT_TEXT)).not.toBeInTheDocument();
    expect(screen.getByTestId('search-pharmacy-selection')).toHaveTextContent('phr_search_2');
    expect(selectionContext().pharmacyId()).toBe('phr_search_2');
  });
});

function renderMailOrderSelect(
  options: {
    partnerMailOrderPharmacyIds?: string[];
    initialUnroutablePharmacyIds?: string[];
    enableLocalPickup?: boolean;
  } = {}
) {
  const user = userEvent.setup();
  const [unroutablePharmacyIds, setUnroutablePharmacyIds] = createSignal(
    new Set(options.initialUnroutablePharmacyIds)
  );
  const publishedPharmacyIds: (string | undefined)[] = [];
  let capturedSelectionContext!: PharmacySelectionContextType;
  let capturedEventDispatch!: ReturnType<typeof useMockPrescribeEventDispatch>;

  const SelectionContextSpy = () => {
    capturedSelectionContext = useContext(MockPharmacySelectionContext)!;
    capturedEventDispatch = useMockPrescribeEventDispatch();
    createEffect(() => publishedPharmacyIds.push(capturedSelectionContext.pharmacyId()));
    return null;
  };

  render(() => (
    <MockPrescribeEventDispatchProvider>
      <MockPharmacySelectionProvider
        enableSendToPatient={false}
        enableLocalPickup={options.enableLocalPickup ?? false}
        enableDeliveryPharmacies={true}
        partnerMailOrderPharmacyIds={options.partnerMailOrderPharmacyIds}
        unroutablePharmacyIds={unroutablePharmacyIds()}
      >
        <MockPrescribeProvider>
          <SelectionContextSpy />
          <PharmacySelect address="123 Main St, New York, NY 10001" patientIds={['pat_123']} />
        </MockPrescribeProvider>
      </MockPharmacySelectionProvider>
    </MockPrescribeEventDispatchProvider>
  ));

  const trackedPharmacyIdInteractions = () =>
    vi
      .mocked(
        capturedEventDispatch.dispatchAnalyticsTrackEvent as (...trackedEvent: unknown[]) => void
      )
      .mock.calls.filter(
        ([, eventDetail]) => (eventDetail as { fieldName?: string }).fieldName === 'pharmacyId'
      );

  return {
    user,
    selectionContext: () => capturedSelectionContext,
    setUnroutablePharmacyIds,
    publishedPharmacyIds,
    trackedPharmacyIdInteractions
  };
}

function pharmacyIdInteraction(pharmacyId: string) {
  return [
    'fieldInteraction',
    {
      name: 'Field Interaction',
      formName: 'select_pharmacy',
      fieldName: 'pharmacyId',
      value: pharmacyId
    }
  ];
}
