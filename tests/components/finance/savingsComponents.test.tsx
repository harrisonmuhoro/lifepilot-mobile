import renderer, { act } from 'react-test-renderer';
import { TouchableOpacity } from 'react-native';
import { SavingsTargetCard } from '../../../src/components/finance/SavingsTargetCard';
import { SavingsProgressBar } from '../../../src/components/finance/SavingsProgressBar';
import { SavingsContributionRow } from '../../../src/components/finance/SavingsContributionRow';
import type {
  SavingsContribution,
  SavingsTargetProgress,
} from '../../../src/features/finance/types';

const makeProgress = (
  over: Partial<SavingsTargetProgress> = {},
  targetOver: Record<string, unknown> = {}
): SavingsTargetProgress => ({
  target: {
    id: 't1',
    name: 'Emergency fund',
    description: null,
    targetAmountMinor: 1000000,
    currency: 'KES',
    targetDate: '2027-01-31',
    status: 'active',
    synced: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    ...targetOver,
  },
  totalSavedMinor: 400000,
  remainingMinor: 600000,
  oversavedMinor: 0,
  progressPercent: 40,
  contributionCount: 3,
  isTargetReached: false,
  ...over,
});

const makeContribution = (
  over: Partial<SavingsContribution> = {}
): SavingsContribution => ({
  id: 'c1',
  targetId: 't1',
  amountMinor: 50000,
  contributionDate: '2026-12-05',
  description: 'December saving',
  synced: false,
  createdAt: '2026-12-05T00:00:00.000Z',
  updatedAt: '2026-12-05T00:00:00.000Z',
  deletedAt: null,
  ...over,
});

describe('Savings UI components', () => {
  describe('SavingsProgressBar', () => {
    it('caps the visual fill at 100% while percent may exceed it', () => {
      let component: any;
      act(() => {
        component = renderer.create(<SavingsProgressBar percent={130} />);
      });
      const json = JSON.stringify(component.toJSON());
      expect(json).toContain('100%');
      expect(json).not.toContain('130%');
    });

    it('renders an empty track for zero percent', () => {
      let component: any;
      act(() => {
        component = renderer.create(<SavingsProgressBar percent={0} />);
      });
      expect(component.toJSON()).toBeDefined();
    });
  });

  describe('SavingsTargetCard', () => {
    it('renders name, currency, amounts, percent and target date', () => {
      let component: any;
      act(() => {
        component = renderer.create(
          <SavingsTargetCard progress={makeProgress()} />
        );
      });
      const json = JSON.stringify(component.toJSON());
      expect(json).toContain('Emergency fund');
      expect(json).toContain('KES');
      expect(json).toContain('2027-01-31');
      expect(json).toContain('"40"');
      expect(json).toContain('% complete');
      expect(json).toContain('Remaining');
    });

    it('shows oversaved state with accurate percent beyond 100', () => {
      const progress = makeProgress({
        totalSavedMinor: 1300000,
        remainingMinor: -300000,
        oversavedMinor: 300000,
        progressPercent: 130,
        isTargetReached: true,
      });
      let component: any;
      act(() => {
        component = renderer.create(<SavingsTargetCard progress={progress} />);
      });
      const json = JSON.stringify(component.toJSON());
      expect(json).toContain('Oversaved');
      expect(json).toContain('"130"');
      expect(json).toContain('% complete');
      expect(json).toContain('target reached');
    });

    it('shows status label for completed and archived targets', () => {
      for (const status of ['completed', 'archived'] as const) {
        let component: any;
        act(() => {
          component = renderer.create(
            <SavingsTargetCard progress={makeProgress({}, { status })} />
          );
        });
        const label = status === 'completed' ? 'Completed' : 'Archived';
        expect(JSON.stringify(component.toJSON())).toContain(label);
      }
    });

    it('fires onPress, onEdit and onDelete callbacks', () => {
      const onPress = jest.fn();
      const onEdit = jest.fn();
      const onDelete = jest.fn();
      let component: any;
      act(() => {
        component = renderer.create(
          <SavingsTargetCard
            progress={makeProgress()}
            onPress={onPress}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        );
      });

      const touchables = component.root.findAllByType(TouchableOpacity);
      // Card body press → onPress(progress)
      act(() => {
        touchables[0]?.props.onPress();
      });
      expect(onPress).toHaveBeenCalledWith(
        expect.objectContaining({
          target: expect.objectContaining({ id: 't1' }),
        })
      );
      // Edit and delete icon buttons
      act(() => {
        touchables
          .find(
            (t: any) =>
              t.props.accessibilityLabel ===
              'Edit savings target: Emergency fund'
          )
          ?.props.onPress();
      });
      expect(onEdit).toHaveBeenCalled();
      act(() => {
        touchables
          .find(
            (t: any) =>
              t.props.accessibilityLabel ===
              'Delete savings target: Emergency fund'
          )
          ?.props.onPress();
      });
      expect(onDelete).toHaveBeenCalled();
    });

    it('disables interactions while a mutation is in flight', () => {
      let component: any;
      act(() => {
        component = renderer.create(
          <SavingsTargetCard progress={makeProgress()} disabled />
        );
      });
      const touchables = component.root.findAllByType(TouchableOpacity);
      expect(touchables.every((t: any) => t.props.disabled === true)).toBe(
        true
      );
    });
  });

  describe('SavingsContributionRow', () => {
    it('renders amount, date and description in the target currency', () => {
      let component: any;
      act(() => {
        component = renderer.create(
          <SavingsContributionRow
            contribution={makeContribution()}
            currency="KES"
          />
        );
      });
      const json = JSON.stringify(component.toJSON());
      expect(json).toContain('December saving');
      expect(json).toContain('2026-12-05');
    });

    it('fires onEdit and onDelete with the contribution', () => {
      const onEdit = jest.fn();
      const onDelete = jest.fn();
      const contribution = makeContribution();
      let component: any;
      act(() => {
        component = renderer.create(
          <SavingsContributionRow
            contribution={contribution}
            currency="KES"
            onEdit={onEdit}
            onDelete={onDelete}
          />
        );
      });

      const touchables = component.root.findAllByType(TouchableOpacity);
      act(() => {
        touchables
          .find(
            (t: any) =>
              t.props.accessibilityLabel === 'Edit contribution 2026-12-05'
          )
          ?.props.onPress();
      });
      expect(onEdit).toHaveBeenCalledWith(contribution);
      act(() => {
        touchables
          .find(
            (t: any) =>
              t.props.accessibilityLabel === 'Delete contribution 2026-12-05'
          )
          ?.props.onPress();
      });
      expect(onDelete).toHaveBeenCalledWith(contribution);
    });
  });
});
