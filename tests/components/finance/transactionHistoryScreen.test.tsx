import renderer, { act } from 'react-test-renderer';
import { TouchableOpacity, Alert, TextInput } from 'react-native';
import TransactionHistoryScreen from '../../../app/transaction-history';
import { useFinanceStore } from '../../../src/stores/financeStore';
import type { Transaction } from '../../../src/features/finance/types';

const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack }),
  useFocusEffect: jest.fn(),
}));

const makeTransaction = (over: Partial<Transaction> = {}): Transaction => ({
  id: 'txn-1',
  amountMinor: 125050,
  type: 'expense',
  category: 'food',
  description: null,
  date: '2026-11-17',
  currency: 'KES',
  synced: false,
  createdAt: '2026-11-17T10:00:00.000Z',
  updatedAt: '2026-11-17T10:00:00.000Z',
  deletedAt: null,
  ...over,
});

const presetStore = (over: Record<string, unknown> = {}) => {
  useFinanceStore.setState({
    historyFilters: { datePreset: 'all', search: '' },
    historyItems: [],
    historyNextCursor: null,
    historyLoading: false,
    historyLoadingMore: false,
    historyError: null,
    historyLoaded: true,
    historyCurrencies: null,
    isMutating: false,
    deleteTransaction: jest.fn().mockResolvedValue(makeTransaction()),
    setHistoryFilters: jest.fn().mockResolvedValue(undefined),
    reloadHistory: jest.fn().mockResolvedValue(undefined),
    loadMoreHistory: jest.fn().mockResolvedValue(undefined),
    loadHistoryCurrencies: jest.fn().mockResolvedValue(undefined),
    ...over,
  });
};

const renderScreen = () => {
  let component: any;
  act(() => {
    component = renderer.create(<TransactionHistoryScreen />);
  });
  return component;
};

const collectText = (node: unknown): string[] => {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(collectText);
  if (node && typeof node === 'object') {
    const children = (node as { children?: unknown }).children;
    return collectText(children ?? []);
  }
  return [];
};

const textContent = (component: any): string =>
  collectText(component.toJSON()).join(' ');

const findButton = (component: any, label: string) =>
  component.root
    .findAllByType(TouchableOpacity)
    .find((b: any) => b.props.accessibilityLabel === label);

describe('TransactionHistoryScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockBack.mockClear();
    jest.restoreAllMocks();
  });

  it('renders history rows with type, category, amount and date', () => {
    presetStore({
      historyItems: [
        makeTransaction(),
        makeTransaction({
          id: 'txn-2',
          type: 'income',
          category: 'salary',
          amountMinor: 8500000,
          description: 'November salary',
        }),
      ],
    });
    const component = renderScreen();
    const json = textContent(component);
    expect(json).toContain('Transaction history');
    expect(json).toContain('Food');
    expect(json).toContain('Salary');
    expect(json).toContain('November salary');
  });

  it('shows loading, empty and error states', () => {
    presetStore({ historyLoading: true, historyLoaded: false });
    let component = renderScreen();
    expect(textContent(component)).toContain('Loading transactions');

    presetStore({ historyLoading: false, historyItems: [] });
    component = renderScreen();
    expect(textContent(component)).toContain('No transactions found');

    presetStore({ historyError: 'db gone', historyItems: [] });
    component = renderScreen();
    expect(textContent(component)).toContain('db gone');
  });

  it('renders filter controls for type, date, category and currency', () => {
    presetStore({
      historyCurrencies: { codes: ['KES', 'USD'], hasUnknown: true },
    });
    const component = renderScreen();
    const json = textContent(component);
    expect(json).toContain('All dates');
    expect(json).toContain('This month');
    expect(json).toContain('Last month');
    expect(json).toContain('Custom');
    expect(json).toContain('Category');
    expect(json).toContain('Currency');
    // Currency options come from persisted data only.
    expect(findButton(component, 'Currency filter: KES')).toBeDefined();
    expect(findButton(component, 'Currency filter: USD')).toBeDefined();
    expect(
      findButton(component, 'Currency filter: Unknown currency')
    ).toBeDefined();
  });

  it('type chips call setHistoryFilters with the right type', () => {
    const setHistoryFilters = jest.fn().mockResolvedValue(undefined);
    presetStore({ setHistoryFilters });
    const component = renderScreen();

    act(() => findButton(component, 'Type filter: Income').props.onPress());
    expect(setHistoryFilters).toHaveBeenCalledWith({ type: 'income' });

    act(() => findButton(component, 'Type filter: Expenses').props.onPress());
    expect(setHistoryFilters).toHaveBeenCalledWith({ type: 'expense' });
  });

  it('category options follow the selected type taxonomy', () => {
    presetStore({
      historyFilters: { type: 'expense', datePreset: 'all', search: '' },
    });
    const component = renderScreen();
    // Expense categories present...
    expect(findButton(component, 'Category filter: Food')).toBeDefined();
    // ...income-only categories absent.
    expect(
      component.root
        .findAllByType(TouchableOpacity)
        .find(
          (b: any) => b.props.accessibilityLabel === 'Category filter: Salary'
        )
    ).toBeUndefined();
  });

  it('date preset chips call setHistoryFilters', () => {
    const setHistoryFilters = jest.fn().mockResolvedValue(undefined);
    presetStore({ setHistoryFilters });
    const component = renderScreen();

    act(() => findButton(component, 'Date filter: This month').props.onPress());
    expect(setHistoryFilters).toHaveBeenCalledWith({
      datePreset: 'this_month',
    });
  });

  it('custom range validates dates before applying', () => {
    const setHistoryFilters = jest.fn().mockResolvedValue(undefined);
    presetStore({
      setHistoryFilters,
      historyFilters: {
        datePreset: 'custom',
        from: '2026-12-01',
        to: '2026-12-31',
        search: '',
      },
    });
    const component = renderScreen();

    // Invalid range — end before start — must not reach the store.
    // The last two TextInputs are the custom range fields (the first
    // is the search box).
    const inputs = component.root.findAllByType(TextInput);
    const fromInput = inputs[inputs.length - 2];
    const toInput = inputs[inputs.length - 1];
    act(() => {
      fromInput.props.onChangeText('2026-12-31');
      toInput.props.onChangeText('2026-12-01');
    });
    act(() => findButton(component, 'Apply custom date range').props.onPress());
    expect(setHistoryFilters).not.toHaveBeenCalledWith(
      expect.objectContaining({ datePreset: 'custom' })
    );
    expect(textContent(component)).toContain(
      'End date cannot be before the start date'
    );

    // Valid range applies.
    act(() => {
      fromInput.props.onChangeText('2026-12-01');
      toInput.props.onChangeText('2026-12-31');
    });
    act(() => findButton(component, 'Apply custom date range').props.onPress());
    expect(setHistoryFilters).toHaveBeenCalledWith({
      datePreset: 'custom',
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });

  it('shows Load more only when a next cursor exists', () => {
    presetStore({
      historyItems: [makeTransaction()],
      historyNextCursor: 'cursor-1',
    });
    let component = renderScreen();
    const loadMore = findButton(component, 'Load more transactions');
    expect(loadMore).toBeDefined();
    act(() => loadMore.props.onPress());
    expect(useFinanceStore.getState().loadMoreHistory).toHaveBeenCalled();

    presetStore({
      historyNextCursor: null,
      historyItems: [makeTransaction()],
    });
    component = renderScreen();
    expect(
      component.root
        .findAllByType(TouchableOpacity)
        .find(
          (b: any) => b.props.accessibilityLabel === 'Load more transactions'
        )
    ).toBeUndefined();
    expect(textContent(component)).toContain('End of results');
  });

  it('navigates to edit and confirms before delete', () => {
    const deleteTransaction = jest.fn().mockResolvedValue(makeTransaction());
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    presetStore({
      historyItems: [makeTransaction()],
      deleteTransaction,
    });
    const component = renderScreen();

    const row = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) =>
        String(b.props.accessibilityLabel).startsWith('expense transaction:')
      );
    act(() => row.props.onPress());
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/transaction-form',
      params: { id: 'txn-1' },
    });

    const del = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) =>
        String(b.props.accessibilityLabel).startsWith('Delete transaction:')
      );
    act(() => del.props.onPress());
    const buttons = (alertSpy.mock.calls[0]?.[2] ?? []) as {
      style?: string;
      onPress?: () => void;
    }[];
    const destructive = buttons.find((b) => b.style === 'destructive');
    act(() => destructive?.onPress?.());
    expect(deleteTransaction).toHaveBeenCalledWith('txn-1');
  });

  it('goes back via the header back button', () => {
    presetStore({});
    const component = renderScreen();
    // The header back button is the first TouchableOpacity rendered.
    const back = component.root.findAllByType(TouchableOpacity)[0];
    act(() => back.props.onPress());
    expect(mockBack).toHaveBeenCalled();
  });
});
