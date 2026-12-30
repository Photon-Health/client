import { render, screen } from '@solidjs/testing-library';
import userEvent from '@testing-library/user-event';
import { createEffect, createSignal, For, useContext } from 'solid-js';
import { vi } from 'vitest';
import { MockPrescribeContext, MockPrescribeProvider } from '../TestMocks/MockPrescribeProvider';
import {
  MockPrescribeEventDispatchContext,
  MockPrescribeEventDispatchProvider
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
      <div data-testid="home-delivery-selection">{props.selected?.name ?? 'None'}</div>
      <For each={['phr_home_1', 'phr_home_2']}>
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

vi.mock('./MailOrderPharmacy', () => ({
  MailOrderPharmacy: (props: { pharmacyId: string }) => (
    <span data-testid={`mail-pharmacy-${props.pharmacyId}`}>{props.pharmacyId}</span>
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
        mailOrderPharmacyIds={['phr_mail_1', 'phr_mail_2']}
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

  await user.click(screen.getByTestId('mail-pharmacy-phr_mail_1'));
  expect(ctxRef.fulfillmentType()).toBe('MAIL_ORDER');
  expect(ctxRef.pharmacyId()).toBe('phr_mail_1');

  await user.click(screen.getByText('Send to Patient'));
  expect(ctxRef.fulfillmentType()).toBeUndefined();
  expect(ctxRef.pharmacyId()).toBeUndefined();

  await user.click(screen.getByText('Mail Order'));
  expect(ctxRef.fulfillmentType()).toBe('MAIL_ORDER');
  expect(ctxRef.pharmacyId()).toBe('phr_mail_1');

  await user.click(screen.getByTestId('mail-pharmacy-phr_mail_2'));
  expect(ctxRef.fulfillmentType()).toBe('MAIL_ORDER');
  expect(ctxRef.pharmacyId()).toBe('phr_mail_2');

  await user.click(screen.getByText('Local Pickup'));
  expect(ctxRef.fulfillmentType()).toBe('PICK_UP');
  expect(ctxRef.pharmacyId()).toBeUndefined();

  await user.click(screen.getByText('Mail Order'));
  expect(ctxRef.pharmacyId()).toBe('phr_mail_2');
});

describe('when the selected mail order pharmacy cannot fill the order', () => {
  test('clears an unroutable home delivery pharmacy and alerts the prescriber when there are no partner pharmacies', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      initialUnroutablePharmacyIds: ['phr_home_1']
    });

    await user.click(screen.getByText('Search result phr_home_1'));

    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();
    expect(screen.getByTestId('home-delivery-selection')).toHaveTextContent('None');
    expect(selectionContext().pharmacyId()).toBeUndefined();
    expect(selectionContext().fulfillmentType()).toBe('MAIL_ORDER');
  });

  test('clears a home delivery pharmacy that becomes unroutable after it was selected', async () => {
    const { user, selectionContext, setUnroutablePharmacyIds } = renderMailOrderSelect();

    await user.click(screen.getByText('Search result phr_home_1'));
    expect(selectionContext().pharmacyId()).toBe('phr_home_1');
    expect(screen.queryByText(ROUTING_ALERT_TEXT)).not.toBeInTheDocument();

    setUnroutablePharmacyIds(new Set(['phr_home_1']));

    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();
    expect(screen.getByTestId('home-delivery-selection')).toHaveTextContent('None');
    expect(selectionContext().pharmacyId()).toBeUndefined();
  });

  test('clears an unroutable partner pharmacy without switching to another partner', async () => {
    const { user, selectionContext, setUnroutablePharmacyIds } = renderMailOrderSelect({
      mailOrderPharmacyIds: ['phr_mail_1', 'phr_mail_2']
    });

    await user.click(screen.getByTestId('mail-pharmacy-phr_mail_1'));
    expect(selectionContext().pharmacyId()).toBe('phr_mail_1');

    setUnroutablePharmacyIds(new Set(['phr_mail_1']));

    expect(selectionContext().pharmacyId()).toBeUndefined();
    screen
      .getAllByRole('radio')
      .forEach((partnerPharmacyRadio) => expect(partnerPharmacyRadio).not.toBeChecked());
    expect(screen.getAllByText(ROUTING_ALERT_TEXT)).toHaveLength(1);
  });

  test('does not switch an unroutable home delivery pharmacy to a partner pharmacy', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      mailOrderPharmacyIds: ['phr_mail_1'],
      initialUnroutablePharmacyIds: ['phr_home_1']
    });

    await user.click(screen.getByText('Search result phr_home_1'));

    expect(selectionContext().pharmacyId()).toBeUndefined();
    expect(screen.getByRole('radio')).not.toBeChecked();
    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();
  });

  test('alerts under the search as well as on the partner card when an unroutable partner is picked from the search', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      mailOrderPharmacyIds: ['phr_home_1', 'phr_mail_1'],
      initialUnroutablePharmacyIds: ['phr_home_1']
    });
    expect(screen.getAllByText(ROUTING_ALERT_TEXT)).toHaveLength(1);

    await user.click(screen.getByText('Search result phr_home_1'));

    expect(screen.getAllByText(ROUTING_ALERT_TEXT)).toHaveLength(2);
    expect(screen.getByTestId('home-delivery-selection')).toHaveTextContent('None');
    expect(selectionContext().pharmacyId()).toBeUndefined();
    screen
      .getAllByRole('radio')
      .forEach((partnerPharmacyRadio) => expect(partnerPharmacyRadio).not.toBeChecked());
  });

  test('empties the selection when an unroutable home delivery pharmacy is picked after a partner pharmacy', async () => {
    const { user, publishedPharmacyIds } = renderMailOrderSelect({
      mailOrderPharmacyIds: ['phr_mail_1'],
      initialUnroutablePharmacyIds: ['phr_home_1']
    });
    publishedPharmacyIds.length = 0;

    await user.click(screen.getByTestId('mail-pharmacy-phr_mail_1'));
    await user.click(screen.getByText('Search result phr_home_1'));

    expect(publishedPharmacyIds).toEqual(['phr_mail_1', undefined]);
    expect(screen.getByRole('radio')).not.toBeChecked();
    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();
  });

  test('accepts a routable pharmacy afterwards and removes the alert', async () => {
    const { user, selectionContext } = renderMailOrderSelect({
      initialUnroutablePharmacyIds: ['phr_home_1']
    });

    await user.click(screen.getByText('Search result phr_home_1'));
    expect(screen.getByText(ROUTING_ALERT_TEXT)).toBeInTheDocument();

    await user.click(screen.getByText('Search result phr_home_2'));

    expect(screen.queryByText(ROUTING_ALERT_TEXT)).not.toBeInTheDocument();
    expect(screen.getByTestId('home-delivery-selection')).toHaveTextContent('phr_home_2');
    expect(selectionContext().pharmacyId()).toBe('phr_home_2');
  });
});

function renderMailOrderSelect(
  options: { mailOrderPharmacyIds?: string[]; initialUnroutablePharmacyIds?: string[] } = {}
) {
  const user = userEvent.setup();
  const [unroutablePharmacyIds, setUnroutablePharmacyIds] = createSignal(
    new Set(options.initialUnroutablePharmacyIds)
  );
  const publishedPharmacyIds: (string | undefined)[] = [];
  let capturedSelectionContext!: PharmacySelectionContextType;

  const SelectionContextSpy = () => {
    capturedSelectionContext = useContext(MockPharmacySelectionContext)!;
    createEffect(() => publishedPharmacyIds.push(capturedSelectionContext.pharmacyId()));
    return null;
  };

  render(() => (
    <MockPrescribeEventDispatchProvider>
      <MockPharmacySelectionProvider
        enableSendToPatient={false}
        enableLocalPickup={false}
        enableDeliveryPharmacies={true}
        mailOrderPharmacyIds={options.mailOrderPharmacyIds}
        unroutablePharmacyIds={unroutablePharmacyIds()}
      >
        <MockPrescribeProvider>
          <SelectionContextSpy />
          <PharmacySelect address="123 Main St, New York, NY 10001" patientIds={['pat_123']} />
        </MockPrescribeProvider>
      </MockPharmacySelectionProvider>
    </MockPrescribeEventDispatchProvider>
  ));

  return {
    user,
    selectionContext: () => capturedSelectionContext,
    setUnroutablePharmacyIds,
    publishedPharmacyIds
  };
}
