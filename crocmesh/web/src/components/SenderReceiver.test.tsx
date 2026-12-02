import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReceiverPanel } from './ReceiverPanel';
import { SenderPanel } from './SenderPanel';
import { MESSAGES } from '../i18n';

describe('SenderPanel (TASK-105) & ReceiverPanel (TASK-106/107)', () => {
  it('selects multiple files, creates isolated per-peer invites with fragment links, and isolates peer cancel', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<SenderPanel messages={MESSAGES.en} baseUrl="https://crocmesh.local/" />);

    const fileInput = screen.getByLabelText('Select one or more files');
    const f1 = new File([new Uint8Array(1024)], 'alpha.bin');
    const f2 = new File([new Uint8Array(2048)], 'beta.bin');
    fireEvent.change(fileInput, { target: { files: [f1, f2] } });

    expect(screen.getByText(/2 file\(s\) selected/i)).toBeInTheDocument();

    const labelInput = screen.getByLabelText('Recipient label (optional)');
    fireEvent.change(labelInput, { target: { value: 'Alice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create private invite' }));

    fireEvent.change(labelInput, { target: { value: 'Bob' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create private invite' }));

    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();

    // Copy Alice's invite link -> must put code in fragment (#code=...), never query (?code=).
    const copyButtons = screen.getAllByRole('button', { name: 'Copy invite link' });
    fireEvent.click(copyButtons[0]);
    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedUrl = writeText.mock.calls[0][0] as string;
    expect(copiedUrl).toMatch(/^https:\/\/crocmesh\.local\/#code=[a-z2-9-]+$/);
    expect(copiedUrl).not.toContain('?code=');

    // Cancel Alice only -> Bob remains waiting for peer.
    const cancelButtons = screen.getAllByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelButtons[0]);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.getByText('Waiting for peer')).toBeInTheDocument();
  });

  it('validates invite codes, displays fragment-scrubbed notice, and supports accept/reject', () => {
    render(
      <ReceiverPanel
        messages={MESSAGES.en}
        capabilities={{
          webCrypto: true,
          webRTC: true,
          fileSystemAccess: false,
          opfs: false,
          streams: true,
        }}
        initialFragmentCode="abcd-1234-efgh-5678"
      />,
    );

    expect(screen.getByText(/scrubbed from the address bar/i)).toBeInTheDocument();
    expect(screen.getByText(/Guarded Blob fallback/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Inspect invite' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept & save files' }));
    expect(screen.getByText(/ready to receive verified stream/i)).toBeInTheDocument();
  });

  it('shows accessible error notice when clipboard writeText is blocked without crashing', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('Permission denied')) },
      configurable: true,
    });

    render(<SenderPanel messages={MESSAGES.en} baseUrl="https://crocmesh.local/" />);

    const fileInput = screen.getByLabelText('Select one or more files');
    fireEvent.change(fileInput, {
      target: { files: [new File([new Uint8Array(64)], 'doc.txt')] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create private invite' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Clipboard access blocked/i);
  });
});
