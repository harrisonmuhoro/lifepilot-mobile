import renderer, { act } from 'react-test-renderer';
import { TouchableOpacity, Alert } from 'react-native';
import FinanceScreen from '../../../app/(tabs)/finance';
import { useFinanceStore } from '../../../src/stores/financeStore';
import type {
  Budget,
  BudgetEnvelope,
  Transaction,
} from '../../../src/features/finance/types';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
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

const sampleSummary = {
  month: '2026-12',
  currencies: [
    {
      currency: 'KES',
      incomeMinor: 8500000,
      expenseMinor: 175050,
      netCashFlowMinor: 8324950,
    },
  ],
};

const sampleBudget: Budget = {
  id: 'budget-1',
  month: '2026-12',
  category: 'food',
  amountMinor: 1500000,
  currency: 'KES',
  synced: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  deletedAt: null,
};

const sampleEnvelope: BudgetEnvelope = {
  budget: sampleBudget,
  spentMinor: 400000,
  remainingMinor: 1100000,
  overspentMinor: 0,
  utilizationPercent: 27,
  isOverBudget: false,
};

const presetStore = (over: Record<string, unknown> = {}) => {
  useFinanceStore.setState({
    transactions: [],
    filter: 'all',
    isLoading: false,
    isMutating: false,
    error: null,
    refreshWarning: null,
    summaryMonth: '2026-12',
    summary: null,
    summaryLoading: false,
    summaryError: null,
    budgets: [],
    budgetsLoading: false,
    budgetsError: null,
    isBudgetMutating: false,
    budgetRefreshWarning: null,
    budgetsLoaded: false,
    loadBudgets: jest.fn().mockResolvedValue(undefined),
    refreshBudgets: jest.fn().mockResolvedValue(undefined),
    createBudget: jest.fn(),
    updateBudget: jest.fn(),
    deleteBudget: jest.fn().mockResolvedValue(sampleBudget),
    loadTransactions: jest.fn().mockResolvedValue(undefined),
    setFilter: jest.fn().mockResolvedValue(undefined),
    createTransaction: jest.fn(),
    updateTransaction: jest.fn(),
    deleteTransaction: jest.fn().mockResolvedValue(makeTransaction()),
    loadSummary: jest.fn().mockResolvedValue(undefined),
    setSummaryMonth: jest.fn().mockResolvedValue(undefined),
    recentTransactions: [],
    recentLoading: false,
    recentError: null,
    loadRecent: jest.fn().mockResolvedValue(undefined),
    expenseBreakdown: [],
    breakdownLoading: false,
    breakdownError: null,
    loadBreakdown: jest.fn().mockResolvedValue(undefined),
    ...over,
  });
};

const renderScreen = () => {
  let component: any;
  act(() => {
    component = renderer.create(<FinanceScreen />);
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

describe('FinanceScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    jest.restoreAllMocks();
  });

  it('renders recent transactions from the store', () => {
    presetStore({
      recentTransactions: [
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
    expect(json).toContain('Recent transactions');
    expect(json).toContain('Food');
    expect(json).toContain('Salary');
    expect(json).toContain('November salary');
    // No hardcoded placeholder totals.
    expect(json).not.toContain('KES 0.00');
  });

  it('shows the empty state with a working record action', () => {
    presetStore({ recentTransactions: [] });
    const component = renderScreen();
    expect(textContent(component)).toContain('No transactions yet');

    // EmptyState action navigates to the transaction form — locate the
    // Button by its title prop, then press its inner TouchableOpacity.
    const recordButton = component.root
      .findAllByProps({ title: 'Record Transaction' })[0]
      ?.findByType(TouchableOpacity);
    expect(recordButton).toBeDefined();
    act(() => recordButton.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/transaction-form');
  });

  it('shows the loading state instead of a premature empty state', () => {
    presetStore({ recentLoading: true, recentTransactions: [] });
    const component = renderScreen();
    expect(textContent(component)).toContain('Loading recent transactions');
    expect(textContent(component)).not.toContain('No transactions yet');
  });

  it('shows an error state when loading fails', () => {
    presetStore({ recentError: 'db gone' });
    const component = renderScreen();
    expect(textContent(component)).toContain('db gone');
  });

  it('shows the refresh warning after a persisted mutation with stale list', () => {
    presetStore({
      recentTransactions: [makeTransaction()],
      refreshWarning: 'Saved, but the transaction list could not be refreshed.',
    });
    const component = renderScreen();
    expect(textContent(component)).toContain('could not be refreshed');
  });

  it('navigates to create, edit and the full history routes', () => {
    presetStore({ recentTransactions: [makeTransaction()] });
    const component = renderScreen();

    const addButton = findButton(component, 'Add transaction');
    act(() => addButton.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/transaction-form');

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

    const viewAll = findButton(component, 'View all transactions');
    act(() => viewAll.props.onPress());
    expect(mockPush).toHaveBeenCalledWith('/transaction-history');
  });

  it('confirms before deleting and cancel does not mutate', () => {
    const deleteTransaction = jest.fn().mockResolvedValue(makeTransaction());
    presetStore({
      recentTransactions: [makeTransaction()],
      deleteTransaction,
    });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    const component = renderScreen();
    const deleteButton = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) =>
        String(b.props.accessibilityLabel).startsWith('Delete transaction:')
      );
    act(() => deleteButton.props.onPress());

    expect(alertSpy).toHaveBeenCalled();
    const buttons = (alertSpy.mock.calls[0]?.[2] ?? []) as {
      text: string;
      style?: string;
      onPress?: () => void;
    }[];
    const cancel = buttons.find((b) => b.style === 'cancel');
    const destructive = buttons.find((b) => b.style === 'destructive');

    act(() => cancel?.onPress?.());
    expect(deleteTransaction).not.toHaveBeenCalled();

    act(() => destructive?.onPress?.());
    expect(deleteTransaction).toHaveBeenCalledWith('txn-1');
  });

  it('surfaces delete failures via an alert', async () => {
    const deleteTransaction = jest
      .fn()
      .mockRejectedValue(new Error('disk full'));
    presetStore({
      recentTransactions: [makeTransaction()],
      deleteTransaction,
    });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    const component = renderScreen();
    const deleteButton = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) =>
        String(b.props.accessibilityLabel).startsWith('Delete transaction:')
      );
    act(() => deleteButton.props.onPress());

    const buttons = (alertSpy.mock.calls[0]?.[2] ?? []) as {
      text: string;
      style?: string;
      onPress?: () => void;
    }[];
    const destructive = buttons.find((b) => b.style === 'destructive');
    await act(async () => {
      destructive?.onPress?.();
      await Promise.resolve();
    });

    expect(alertSpy).toHaveBeenCalledWith(
      'Transaction action failed',
      'disk full'
    );
  });

  it('disables transaction interactions while a mutation is in flight', () => {
    presetStore({
      recentTransactions: [makeTransaction()],
      isMutating: true,
    });
    const component = renderScreen();
    const row = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) =>
        String(b.props.accessibilityLabel).startsWith('expense transaction:')
      );
    expect(row.props.disabled).toBe(true);
  });

  describe('monthly summary card', () => {
    it('renders per-currency income, expenses and net cash flow', () => {
      presetStore({ summary: sampleSummary });
      const component = renderScreen();
      const json = textContent(component);
      expect(json).toContain('December 2026');
      expect(json).toContain('KES');
      expect(json).toContain('Income:');
      expect(json).toContain('Expenses:');
      expect(json).toContain('Net cash flow:');
      // Never labeled as a balance.
      expect(json).not.toContain('Available Balance');
      expect(json).not.toContain('Balance');
    });

    it('shows the empty-month state when there are no currency groups', () => {
      presetStore({ summary: { month: '2026-12', currencies: [] } });
      const component = renderScreen();
      expect(textContent(component)).toContain(
        'No transactions recorded for this month'
      );
    });

    it('shows loading and error states for the summary', () => {
      presetStore({ summaryLoading: true });
      let component = renderScreen();
      expect(textContent(component)).toContain('Loading summary');

      presetStore({ summaryLoading: false, summaryError: 'aggregate broke' });
      component = renderScreen();
      expect(textContent(component)).toContain('aggregate broke');
    });

    it('navigates months through the store with shifted YYYY-MM values', () => {
      const setSummaryMonth = jest.fn().mockResolvedValue(undefined);
      presetStore({ summary: sampleSummary, setSummaryMonth });
      const component = renderScreen();

      const prev = findButton(component, 'Previous month');
      act(() => prev.props.onPress());
      expect(setSummaryMonth).toHaveBeenCalledWith('2026-11');

      const next = findButton(component, 'Next month');
      act(() => next.props.onPress());
      expect(setSummaryMonth).toHaveBeenCalledWith('2027-01');
    });

    it('marks unknown currency explicitly', () => {
      presetStore({
        summary: {
          month: '2026-12',
          currencies: [
            {
              currency: null,
              incomeMinor: 5000,
              expenseMinor: 1000,
              netCashFlowMinor: 4000,
            },
          ],
        },
      });
      const component = renderScreen();
      const json = textContent(component);
      expect(json).toContain('unknown currency');
    });
  });

  describe('budget section', () => {
    it('shows the empty state and an Add budget action', () => {
      presetStore({ budgets: [] });
      const component = renderScreen();
      const json = textContent(component);
      expect(json).toContain('Budgets');
      expect(json).toContain('No budgets for this month');

      const add = findButton(component, 'Add budget');
      act(() => add.props.onPress());
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/budget-form',
        params: { month: '2026-12' },
      });
    });

    it('renders real envelopes with amounts, currency and utilization', () => {
      presetStore({ budgets: [sampleEnvelope] });
      const component = renderScreen();
      const json = textContent(component);
      expect(json).toContain('Food');
      expect(json).toContain('KES');
      expect(json).toContain('2026-12');
      expect(json).toContain('Budget');
      expect(json).toContain('Spent');
      expect(json).toContain('Remaining');
      expect(json).toMatch(/27\s*%\s*used/);
      // Formatted minor units, never a "balance".
      expect(json).toContain('KES 15,000.00');
      expect(json).toContain('KES 4,000.00');
      expect(json).not.toContain('Balance');
    });

    it('shows overspending honestly without clamping', () => {
      presetStore({
        budgets: [
          {
            ...sampleEnvelope,
            spentMinor: 620000,
            remainingMinor: -120000,
            overspentMinor: 120000,
            utilizationPercent: 41,
            isOverBudget: false,
          },
          {
            budget: { ...sampleBudget, amountMinor: 500000 },
            spentMinor: 620000,
            remainingMinor: -120000,
            overspentMinor: 120000,
            utilizationPercent: 124,
            isOverBudget: true,
          },
        ],
      });
      const component = renderScreen();
      const json = textContent(component);
      expect(json).toContain('Overspent');
      expect(json).toMatch(/124\s*%\s*used/);
      expect(json).toContain('over budget');
      expect(json).toContain('KES 1,200.00');
    });

    it('navigates to edit with the budget id and confirms before delete', () => {
      const deleteBudget = jest.fn().mockResolvedValue(sampleBudget);
      presetStore({ budgets: [sampleEnvelope], deleteBudget });
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

      const component = renderScreen();

      const edit = findButton(component, 'Edit budget: Food');
      act(() => edit.props.onPress());
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/budget-form',
        params: { id: 'budget-1' },
      });

      const del = findButton(component, 'Delete budget: Food');
      act(() => del.props.onPress());
      expect(alertSpy).toHaveBeenCalledWith(
        'Delete budget?',
        expect.stringContaining('food'),
        expect.any(Array)
      );
      const buttons = (alertSpy.mock.calls[0]?.[2] ?? []) as {
        text: string;
        style?: string;
        onPress?: () => void;
      }[];
      const cancel = buttons.find((b) => b.style === 'cancel');
      const destructive = buttons.find((b) => b.style === 'destructive');

      act(() => cancel?.onPress?.());
      expect(deleteBudget).not.toHaveBeenCalled();
      act(() => destructive?.onPress?.());
      expect(deleteBudget).toHaveBeenCalledWith('budget-1');
    });

    it('shows loading, error-with-retry and refresh warning states', () => {
      const loadBudgets = jest.fn().mockResolvedValue(undefined);
      presetStore({ budgetsLoading: true, loadBudgets });
      let component = renderScreen();
      expect(textContent(component)).toContain('Loading budgets');

      presetStore({
        budgetsLoading: false,
        budgetsError: 'budgets broke',
        loadBudgets,
      });
      component = renderScreen();
      expect(textContent(component)).toContain('budgets broke');
      const retry = findButton(component, 'Retry loading budgets');
      act(() => retry.props.onPress());
      expect(loadBudgets).toHaveBeenCalled();

      presetStore({
        budgetsError: null,
        budgetRefreshWarning:
          'Saved, but the budget list could not be refreshed.',
      });
      component = renderScreen();
      expect(textContent(component)).toContain('could not be refreshed');
    });

    it('disables budget actions while a budget mutation is in flight', () => {
      presetStore({
        budgets: [sampleEnvelope],
        isBudgetMutating: true,
      });
      const component = renderScreen();
      const add = findButton(component, 'Add budget');
      expect(add.props.disabled).toBe(true);
      const edit = findButton(component, 'Edit budget: Food');
      expect(edit.props.disabled).toBe(true);
    });
  });

  describe('expense breakdown card', () => {
    const breakdown = [
      {
        currency: 'KES',
        totalMinor: 10000,
        categories: [
          { category: 'food', totalMinor: 6000, sharePercent: 60 },
          { category: 'transport', totalMinor: 4000, sharePercent: 40 },
        ],
      },
    ];

    it('renders per-currency category totals and shares', () => {
      presetStore({ expenseBreakdown: breakdown });
      const component = renderScreen();
      const json = textContent(component);
      expect(json).toContain('Spending by category');
      expect(json).toContain('KES');
      expect(json).toContain('Food');
      expect(json).toContain('Transport');
      // RN splits text children — match the percent across nodes.
      expect(json).toMatch(/60\s*%/);
      expect(json).toMatch(/40\s*%/);
    });

    it('shows empty, loading and error states', () => {
      presetStore({ expenseBreakdown: [] });
      let component = renderScreen();
      expect(textContent(component)).toContain(
        'No expenses recorded for this month'
      );

      presetStore({ breakdownLoading: true });
      component = renderScreen();
      expect(textContent(component)).toContain('Loading breakdown');

      const loadBreakdown = jest.fn().mockResolvedValue(undefined);
      presetStore({
        breakdownLoading: false,
        breakdownError: 'aggregate broke',
        loadBreakdown,
      });
      component = renderScreen();
      expect(textContent(component)).toContain('aggregate broke');
    });
  });
});
