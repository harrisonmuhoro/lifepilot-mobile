import renderer, { act } from 'react-test-renderer';
import { TextInput, TouchableOpacity } from 'react-native';
import BudgetFormScreen from '../../../app/budget-form';
import { useFinanceStore } from '../../../src/stores/financeStore';
import type {
  Budget,
  BudgetEnvelope,
} from '../../../src/features/finance/types';

const mockBack = jest.fn();
const mockParams: { id?: string; month?: string } = {};

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, push: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));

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
  spentMinor: 0,
  remainingMinor: 1500000,
  overspentMinor: 0,
  utilizationPercent: 0,
  isOverBudget: false,
};

const presetStore = (over: Record<string, unknown> = {}) => {
  useFinanceStore.setState({
    budgets: [sampleEnvelope],
    budgetsLoaded: true,
    summaryMonth: '2026-12',
    isBudgetMutating: false,
    createBudget: jest.fn().mockResolvedValue(sampleBudget),
    updateBudget: jest.fn().mockResolvedValue(sampleBudget),
    ...over,
  });
};

const renderForm = () => {
  let component: any;
  act(() => {
    component = renderer.create(<BudgetFormScreen />);
  });
  return component;
};

const inputs = (component: any): any[] =>
  component.root.findAllByType(TextInput);

const setInput = (component: any, index: number, value: string) => {
  act(() => {
    inputs(component)[index]?.props.onChangeText(value);
  });
};

const pressSubmit = (component: any) => {
  // The form's primary Button renders a pressable — find by title text.
  const btn = component.root
    .findAll(
      (n: any) =>
        n.props?.title === 'Add Budget' || n.props?.title === 'Save Changes'
    )
    .map((n: any) => n.findAllByType(TouchableOpacity)[0])
    .find(Boolean);
  act(() => btn?.props.onPress());
};

const textContent = (component: any): string => {
  const collect = (node: unknown): string[] => {
    if (typeof node === 'string') return [node];
    if (Array.isArray(node)) return node.flatMap(collect);
    if (node && typeof node === 'object') {
      return collect((node as { children?: unknown }).children ?? []);
    }
    return [];
  };
  return collect(component.toJSON()).join(' ');
};

describe('BudgetFormScreen', () => {
  beforeEach(() => {
    mockBack.mockClear();
    delete mockParams.id;
    delete mockParams.month;
    jest.restoreAllMocks();
  });

  it('creates a budget with parsed minor units and defaults', async () => {
    const createBudget = jest.fn().mockResolvedValue(sampleBudget);
    presetStore({ createBudget });
    const component = renderForm();

    // Fields: month (prefilled), category chips, amount, currency.
    setInput(component, 1, '1250.50'); // amount input (index 0 = month)
    await act(async () => {
      pressSubmit(component);
      await Promise.resolve();
    });

    expect(createBudget).toHaveBeenCalledWith({
      month: '2026-12',
      category: 'food',
      amountMinor: 125050,
      currency: 'KES',
    });
    expect(mockBack).toHaveBeenCalled();
  });

  it('honors the month param and a chosen category/currency', async () => {
    mockParams.month = '2027-03';
    const createBudget = jest.fn().mockResolvedValue(sampleBudget);
    presetStore({ createBudget });
    const component = renderForm();

    // Pick the Transport category chip, then USD currency.
    const transport = component.root
      .findAllByType(TouchableOpacity)
      .find((b: any) => b.props.accessibilityLabel === 'Category: Transport');
    act(() => transport?.props.onPress());

    setInput(component, 1, '10');
    setInput(component, 2, 'usd');
    await act(async () => {
      pressSubmit(component);
      await Promise.resolve();
    });

    expect(createBudget).toHaveBeenCalledWith({
      month: '2027-03',
      category: 'transport',
      amountMinor: 1000,
      currency: 'USD',
    });
  });

  it('keeps the form open and shows the error on invalid input', async () => {
    const createBudget = jest
      .fn()
      .mockRejectedValue(new Error('An active budget already exists'));
    presetStore({ createBudget });
    const component = renderForm();

    setInput(component, 1, '50');
    await act(async () => {
      pressSubmit(component);
      await Promise.resolve();
    });

    expect(createBudget).toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    expect(textContent(component)).toContain('already exists');
  });

  it('rejects malformed amounts before calling the store', async () => {
    const createBudget = jest.fn();
    presetStore({ createBudget });
    const component = renderForm();

    setInput(component, 1, '12.345'); // 3 decimal places
    await act(async () => {
      pressSubmit(component);
      await Promise.resolve();
    });

    expect(createBudget).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    expect(textContent(component)).toContain('decimal places');
  });

  it('edit mode prefills values and calls updateBudget', async () => {
    mockParams.id = 'budget-1';
    const updateBudget = jest.fn().mockResolvedValue(sampleBudget);
    presetStore({ updateBudget });
    const component = renderForm();

    expect(textContent(component)).toContain('Edit Budget');
    // Prefilled amount "15000.00" (minorToMajorInput of 1500000).
    expect(inputs(component)[1]?.props.value).toBe('15000.00');
    expect(inputs(component)[0]?.props.value).toBe('2026-12');
    expect(inputs(component)[2]?.props.value).toBe('KES');

    setInput(component, 1, '20000');
    await act(async () => {
      pressSubmit(component);
      await Promise.resolve();
    });

    expect(updateBudget).toHaveBeenCalledWith('budget-1', {
      month: '2026-12',
      category: 'food',
      amountMinor: 2000000,
      currency: 'KES',
    });
    expect(mockBack).toHaveBeenCalled();
  });

  it('edit mode shows not-found when the budget is absent', () => {
    mockParams.id = 'missing';
    presetStore({ budgets: [] });
    const component = renderForm();
    expect(textContent(component)).toContain('Budget not found');
  });
});
