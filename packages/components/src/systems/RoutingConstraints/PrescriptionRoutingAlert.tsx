import { createEffect, createMemo, Show } from 'solid-js';
import Banner from '../../particles/Banner';
import { Prescription } from '@photonhealth/sdk/dist/types';
import { isValidPrescriptionRoutingConstraint, RoutingConstraint } from './RoutingConstraint';

const getConstraintPharmaciesString = (
  routingConstraint: RoutingConstraint,
  numValidPharmacies: number
): string => {
  if (!routingConstraint.constraint_pharmacies || numValidPharmacies === 0) {
    return '';
  }

  const pharmacyNames = routingConstraint.constraint_pharmacies.map((pharmacy) => pharmacy.name);
  if (numValidPharmacies === 1) {
    return pharmacyNames[0];
  }

  pharmacyNames[numValidPharmacies - 1] = `and ${pharmacyNames[numValidPharmacies - 1]}`;
  if (numValidPharmacies === 2) {
    return pharmacyNames.join(' ');
  }

  return pharmacyNames.join(', ');
};

const getMessage = (
  prescription: Prescription,
  routingConstraint: RoutingConstraint,
  numValidPharmacies: number
): string => {
  if (numValidPharmacies <= 0) {
    return `${prescription.treatment.name} cannot be filled at any pharmacies.`;
  } else {
    return `${prescription.treatment.name} can only be filled at ${getConstraintPharmaciesString(
      routingConstraint,
      numValidPharmacies
    )}.`;
  }
};

export const PrescriptionRoutingAlert = (props: {
  prescription: Prescription;
  routingConstraint: RoutingConstraint;
}) => {
  createEffect(() => {
    if (!isValidPrescriptionRoutingConstraint(props.routingConstraint)) {
      throw new Error('Cannot create a PrescriptionRoutingAlert for the given routing constraint.');
    }

    if (props.routingConstraint.prescriptions[0].id !== props.prescription.id) {
      throw new Error(
        `Prescription ID ${props.prescription.id} and the constraint's prescription ID ${props.routingConstraint.prescriptions[0].id} do not match.`
      );
    }
  });

  const numValidPharmacies = createMemo((): number => {
    if (
      props.routingConstraint.routing_constraint_type === 'no_routing' ||
      !props.routingConstraint.constraint_pharmacies
    ) {
      return 0;
    } else {
      return props.routingConstraint.constraint_pharmacies.length;
    }
  });

  const message = () =>
    getMessage(props.prescription, props.routingConstraint, numValidPharmacies());

  return (
    <Show
      when={numValidPharmacies() > 0}
      fallback={
        <Banner iconName="exclamationTriangle" status="error" withBorder>
          {message()}
        </Banner>
      }
    >
      {/* Nothing is wrong and there is nothing to fix, so this reads as information, not a warning. */}
      <Banner status="info">
        <div class="flex flex-col gap-1">
          <div class="font-medium text-gray-900">Pharmacy information</div>
          <div class="text-sm text-gray-700">{message()}</div>
        </div>
      </Banner>
    </Show>
  );
};
