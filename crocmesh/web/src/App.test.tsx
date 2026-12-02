import { describe, expect, it } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { App } from './App';

describe('App', () => {
  it('renders CrocMesh M1 in Vietnamese by default, switches tabs, and toggles to English', () => {
    render(<App />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('CrocMesh');
    expect(screen.getByText('Tạo nhóm gửi đa người nhận')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Trình duyệt & Lộ trình' }));
    expect(screen.getByText('Khả năng trình duyệt hiện tại')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'English' }));

    expect(screen.getByText('Browser capabilities')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
  });
});
