import { render, screen } from '@solidjs/testing-library';
import { Prescription } from '@photonhealth/sdk/dist/types';
import { PrescriptionRoutingAlert } from './PrescriptionRoutingAlert';
import { RoutingConstraint } from './RoutingConstraint';

const prescription = { id: 'rx_1', treatment: { name: 'Zepbound' } } as Prescription;

const constraint = (overrides: Partial<RoutingConstraint>): RoutingConstraint => ({
  prescriptions: [{ id: 'rx_1', prescribable_name: 'Zepbound' }],
  routing_constraint_type: 'include',
  ...overrides
});

describe('PrescriptionRoutingAlert', () => {
  it('says where a prescription can be filled as information, not a warning', () => {
    render(() => (
      <PrescriptionRoutingAlert
        prescription={prescription}
        routingConstraint={constraint({
          constraint_pharmacies: [{ id: 'phr_1', name: 'LillyDirect' }]
        })}
      />
    ));

    expect(screen.getByText('Pharmacy information')).toBeInTheDocument();
    const message = screen.getByText('Zepbound can only be filled at LillyDirect.');
    expect(message.closest('.bg-blue-50')).toBeInTheDocument();
  });

  it('still shows an error when no pharmacy can fill the prescription', () => {
    render(() => (
      <PrescriptionRoutingAlert
        prescription={prescription}
        routingConstraint={constraint({ routing_constraint_type: 'no_routing' })}
      />
    ));

    const message = screen.getByText('Zepbound cannot be filled at any pharmacies.');
    expect(message.closest('.bg-red-50')).toBeInTheDocument();
    expect(screen.queryByText('Pharmacy information')).not.toBeInTheDocument();
  });
});
