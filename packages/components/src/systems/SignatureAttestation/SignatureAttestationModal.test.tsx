import { render, screen } from '@solidjs/testing-library';
import type { ApolloClient } from '@apollo/client';
import { expect, test, vi } from 'vitest';
import { PrescribeEventDispatchProvider } from '../PrescribeEventDispatchProvider';
import { SignatureAttestationModal } from './SignatureAttestationModal';

const renderModal = (query: () => Promise<unknown>) =>
  render(() => (
    <PrescribeEventDispatchProvider>
      <SignatureAttestationModal client={{ query } as unknown as ApolloClient<any>}>
        <p>Prescribe form</p>
      </SignatureAttestationModal>
    </PrescribeEventDispatchProvider>
  ));

test('shows an error instead of loading forever when the request fails', async () => {
  renderModal(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

  expect(await screen.findByText(/an error occurred/i)).toBeInTheDocument();
  expect(screen.queryByText('Prescribe form')).not.toBeInTheDocument();
});

test('shows the form when no attestation is needed', async () => {
  renderModal(
    vi.fn().mockResolvedValue({
      data: {
        me: { signatureAttestationStatus: { __typename: 'NotApplicableSignatureAttestation' } }
      }
    })
  );

  expect(await screen.findByText('Prescribe form')).toBeInTheDocument();
});
