import { render, screen } from '@solidjs/testing-library';
import { Prescription } from '@photonhealth/sdk/dist/types';
import { PrescriptionRoutingAlert } from './PrescriptionRoutingAlert';
import { RoutingConstraint } from './RoutingConstraint';

const zepboundPrescription = {
  id: 'rx_zepbound',
  treatment: { name: 'Zepbound' }
} as Prescription;

describe('PrescriptionRoutingAlert', () => {
  it('presents the only pharmacy that can fill a prescription as information', () => {
    renderRoutingAlert({
      routing_constraint_type: 'include',
      constraint_pharmacies: [{ id: 'phr_lillydirect', name: 'LillyDirect' }]
    });

    const routingMessage = screen.getByText('Zepbound can only be filled at LillyDirect.');
    expect(routingMessage.closest('.bg-blue-50')).toBeInTheDocument();
  });

  it('presents a prescription no pharmacy can fill as an error', () => {
    renderRoutingAlert({ routing_constraint_type: 'no_routing' });

    const routingMessage = screen.getByText('Zepbound cannot be filled at any pharmacies.');
    expect(routingMessage.closest('.bg-red-50')).toBeInTheDocument();
  });
});

function renderRoutingAlert(
  routingConstraint: Pick<RoutingConstraint, 'routing_constraint_type' | 'constraint_pharmacies'>
) {
  return render(() => (
    <PrescriptionRoutingAlert
      prescription={zepboundPrescription}
      routingConstraint={{
        prescriptions: [{ id: zepboundPrescription.id, prescribable_name: 'Zepbound' }],
        routing_constraint_type: routingConstraint.routing_constraint_type,
        constraint_pharmacies: routingConstraint.constraint_pharmacies
      }}
    />
  ));
}
