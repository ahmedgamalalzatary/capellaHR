import { SearchCombobox, type SearchComboboxOption } from '@capella/ui';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const options: SearchComboboxOption[] = [
  { value: '1', label: 'أحمد علي', hint: '1001' },
  { value: '2', label: 'منى حسن', hint: '1002' },
  { value: '3', label: 'أحمد سالم', hint: '2001' },
];

function Harness({ onChange, onSelect, initialSelected = '' }: {
  onChange: (value: string) => void;
  onSelect: (value: string | null) => void;
  initialSelected?: string;
}) {
  const [value, setValue] = useState('');
  const [selected, setSelected] = useState(initialSelected);
  return (
    <SearchCombobox
      label="بحث في الموظفين"
      placeholder="اسم الموظف أو الكود"
      value={value}
      onChange={(next) => { setValue(next); onChange(next); }}
      options={options}
      selected={selected}
      onSelect={(next) => { setSelected(next ?? ''); if (next) setValue(''); onSelect(next); }}
    />
  );
}

const box = () => screen.getByRole('combobox', { name: 'بحث في الموظفين' });
const optionNames = () => screen.queryAllByRole('option').map((option) => option.textContent);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('SearchCombobox', () => {
  test('lists matching names and codes on every keystroke', () => {
    render(<Harness onChange={vi.fn()} onSelect={vi.fn()} />);
    expect(box().getAttribute('aria-expanded')).toBe('false');

    fireEvent.change(box(), { target: { value: 'أحمد' } });
    expect(box().getAttribute('aria-expanded')).toBe('true');
    expect(optionNames()).toEqual(['أحمد علي1001', 'أحمد سالم2001']);

    fireEvent.change(box(), { target: { value: '100' } });
    expect(optionNames()).toEqual(['أحمد علي1001', 'منى حسن1002']);

    fireEvent.change(box(), { target: { value: 'غير موجود' } });
    expect(optionNames()).toEqual([]);
    expect(screen.getByText('لا توجد نتائج مطابقة')).toBeDefined();
  });

  test('clicking the box lists everyone, then typing narrows the list', () => {
    render(<Harness onChange={vi.fn()} onSelect={vi.fn()} />);
    fireEvent.click(box());
    expect(box().getAttribute('aria-expanded')).toBe('true');
    expect(optionNames()).toEqual(['أحمد علي1001', 'منى حسن1002', 'أحمد سالم2001']);

    fireEvent.change(box(), { target: { value: 'منى' } });
    expect(optionNames()).toEqual(['منى حسن1002']);
  });

  test('clicking again after a pick lists everyone, not just the picked name', () => {
    render(<Harness onChange={vi.fn()} onSelect={vi.fn()} initialSelected="2" />);
    expect((box() as HTMLInputElement).value).toBe('منى حسن');
    fireEvent.click(box());
    expect(optionNames()).toHaveLength(3);
    expect(screen.getByRole('option', { name: /منى حسن/ }).getAttribute('aria-selected')).toBe('true');
  });

  test('picking a suggestion selects that employee without a text search', () => {
    const onChange = vi.fn();
    const onSelect = vi.fn();
    render(<Harness onChange={onChange} onSelect={onSelect} />);
    fireEvent.change(box(), { target: { value: 'منى' } });
    fireEvent.click(screen.getByRole('option', { name: /منى حسن/ }));

    expect(onSelect).toHaveBeenLastCalledWith('2');
    expect((box() as HTMLInputElement).value).toBe('منى حسن');
    expect(box().getAttribute('aria-expanded')).toBe('false');
    act(() => { vi.advanceTimersByTime(500); });
    expect(onChange).not.toHaveBeenCalled();
  });

  test('moves through suggestions with the arrow keys and picks with Enter', () => {
    const onSelect = vi.fn();
    render(<Harness onChange={vi.fn()} onSelect={onSelect} />);
    fireEvent.change(box(), { target: { value: 'أحمد' } });
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    const active = box().getAttribute('aria-activedescendant');
    expect(document.getElementById(active!)?.textContent).toBe('أحمد سالم2001');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith('3');
  });

  test('keeps free-text search: it commits after a pause, or at once with Enter', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} onSelect={vi.fn()} />);
    fireEvent.change(box(), { target: { value: 'أحم' } });
    expect(onChange).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(300); });
    expect(onChange).toHaveBeenLastCalledWith('أحم');

    fireEvent.change(box(), { target: { value: 'منى' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('منى');
    expect(box().getAttribute('aria-expanded')).toBe('false');
  });

  test('typing over a picked employee drops the pick; clearing empties both', () => {
    const onChange = vi.fn();
    const onSelect = vi.fn();
    render(<Harness onChange={onChange} onSelect={onSelect} initialSelected="1" />);
    expect((box() as HTMLInputElement).value).toBe('أحمد علي');

    fireEvent.change(box(), { target: { value: 'أحمد' } });
    expect(onSelect).toHaveBeenLastCalledWith(null);

    act(() => { vi.advanceTimersByTime(300); });
    expect(onChange).toHaveBeenLastCalledWith('أحمد');
    fireEvent.click(screen.getByRole('button', { name: 'مسح البحث' }));
    expect((box() as HTMLInputElement).value).toBe('');
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  test('Escape closes the suggestions first, then clears the box', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} onSelect={vi.fn()} />);
    fireEvent.change(box(), { target: { value: 'أحمد' } });
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().getAttribute('aria-expanded')).toBe('false');
    expect((box() as HTMLInputElement).value).toBe('أحمد');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect((box() as HTMLInputElement).value).toBe('');
    expect(onChange).toHaveBeenLastCalledWith('');
  });
});
