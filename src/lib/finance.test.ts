import { describe, expect, it } from 'vitest';
import {
  assertSplitSumsToTotal,
  calculateEqualSplit,
  calculateExactSplit,
  calculateNetBalancesMinor,
  calculatePercentSplit,
  formatMinorCurrency,
  fromMinorUnits,
  simplifyDebts,
  toMinorUnits,
} from './finance';
import type { Expense, Settlement } from '../types/schemas';

describe('Integer / Paise-Cents Math Utilities', () => {
  it('converts floating-point edge cases cleanly to integer minor units', () => {
    expect(toMinorUnits(100.5)).toBe(10050);
    expect(toMinorUnits(19.99)).toBe(1999);
    expect(toMinorUnits(0.1 + 0.2)).toBe(30);
    expect(toMinorUnits('33.33')).toBe(3333);
    expect(fromMinorUnits(10050)).toBe(100.5);
  });

  it('formats Indian Rupee currency strings with optional sign', () => {
    expect(formatMinorCurrency(123450)).toBe('₹1,234.50');
    expect(formatMinorCurrency(-5000)).toBe('-₹50.00');
    expect(formatMinorCurrency(5000, { showSign: true })).toBe('+₹50.00');
    expect(formatMinorCurrency(0, { showSign: true })).toBe('₹0.00');
  });
});

describe('The Remainder Rule (Equal Splits)', () => {
  it('distributes ₹100.00 among 3 people as 33.34, 33.33, 33.33', () => {
    const result = calculateEqualSplit(10000, ['u1', 'u2', 'u3']);
    expect(result.isValid).toBe(true);
    expect(result.sharesMinor).toEqual({ u1: 3334, u2: 3333, u3: 3333 });
    expect(result.sharesMajor).toEqual({ u1: 33.34, u2: 33.33, u3: 33.33 });
    expect(assertSplitSumsToTotal(100, result.sharesMajor)).toBe(true);
  });

  it('distributes ₹100.00 among 6 people with 4 remainder paise to first 4 users', () => {
    const result = calculateEqualSplit(10000, ['a', 'b', 'c', 'd', 'e', 'f']);
    expect(result.isValid).toBe(true);
    expect(result.sharesMinor).toEqual({
      a: 1667,
      b: 1667,
      c: 1667,
      d: 1667,
      e: 1666,
      f: 1666,
    });
    const sum = Object.values(result.sharesMinor).reduce((acc, v) => acc + v, 0);
    expect(sum).toBe(10000);
  });

  it('handles tiny ₹0.01 bill among 3 people without losing the paise', () => {
    const result = calculateEqualSplit(1, ['u1', 'u2', 'u3']);
    expect(result.isValid).toBe(true);
    expect(result.sharesMinor).toEqual({ u1: 1, u2: 0, u3: 0 });
  });
});

describe('Exact Amount Splits', () => {
  it('rejects when sum does not equal TotalAmount down to the paise', () => {
    const under = calculateExactSplit(10000, ['u1', 'u2'], { u1: '60', u2: '39.99' });
    expect(under.isValid).toBe(false);
    expect(under.difference).toBe(1);

    const over = calculateExactSplit(10000, ['u1', 'u2'], { u1: '60', u2: '40.01' });
    expect(over.isValid).toBe(false);
    expect(over.difference).toBe(-1);
  });

  it('accepts when exact amounts match TotalAmount', () => {
    const ok = calculateExactSplit(10050, ['u1', 'u2'], { u1: '60.25', u2: '40.25' });
    expect(ok.isValid).toBe(true);
    expect(ok.sharesMinor).toEqual({ u1: 6025, u2: 4025 });
    expect(assertSplitSumsToTotal(100.5, ok.sharesMajor)).toBe(true);
  });
});

describe('Percentage Splits', () => {
  it('rejects when percentages do not sum to 100%', () => {
    const bad = calculatePercentSplit(10000, ['u1', 'u2'], { u1: '50', u2: '49.5' });
    expect(bad.isValid).toBe(false);
    expect(bad.difference).toBeCloseTo(0.5);
  });

  it('applies Remainder Rule when percentage currency shares have rounding leftovers', () => {
    // 33.34%, 33.33%, 33.33% of ₹10.00 (1000 minor) -> floor(333.4)=333, floor(333.3)=333, floor(333.3)=333 -> rem 1 -> u1 gets +1
    const ok = calculatePercentSplit(1000, ['u1', 'u2', 'u3'], {
      u1: '33.34',
      u2: '33.33',
      u3: '33.33',
    });
    expect(ok.isValid).toBe(true);
    expect(ok.sharesMinor).toEqual({ u1: 334, u2: 333, u3: 333 });
    expect(assertSplitSumsToTotal(10, ok.sharesMajor)).toBe(true);
  });
});

describe('Net Balance Calculation & Zero-Sum Sanity Check', () => {
  const expenses: Expense[] = [
    {
      ExpenseID: 'e1',
      GroupID: 'g1',
      Description: 'Dinner',
      TotalAmount: 100,
      PaidByUserID: 'alice',
      SplitType: 'EQUAL',
      SplitDetails: { alice: 33.34, bob: 33.33, charlie: 33.33 },
      ReceiptDriveURL: '',
      AddedByUserID: 'alice',
      Date: '2026-01-01T10:00:00Z',
      IsDeleted: false,
    },
    {
      ExpenseID: 'e2',
      GroupID: 'g1',
      Description: 'Deleted Taxi',
      TotalAmount: 90,
      PaidByUserID: 'bob',
      SplitType: 'EQUAL',
      SplitDetails: { alice: 30, bob: 30, charlie: 30 },
      ReceiptDriveURL: '',
      AddedByUserID: 'bob',
      Date: '2026-01-02T10:00:00Z',
      IsDeleted: true,
    },
  ];

  const settlements: Settlement[] = [
    {
      SettlementID: 's1',
      GroupID: 'g1',
      PaidByUserID: 'bob',
      PaidToUserID: 'alice',
      Amount: 33.33,
      Date: '2026-01-03T10:00:00Z',
    },
  ];

  it('ignores deleted expenses, incorporates settlements, and preserves zero-sum', () => {
    const balances = calculateNetBalancesMinor(
      expenses,
      settlements,
      ['alice', 'bob', 'charlie'],
      'g1'
    );

    // After Dinner: alice +6666, bob -3333, charlie -3333
    // After Settlement (bob pays alice 3333): alice +3333, bob 0, charlie -3333
    expect(balances).toEqual({
      alice: 3333,
      bob: 0,
      charlie: -3333,
    });
    const sum = Object.values(balances).reduce((a, b) => a + b, 0);
    expect(sum).toBe(0);
  });

  it('throws when corrupted expense data violates the zero-sum invariant', () => {
    const corrupted: Expense[] = [
      {
        ExpenseID: 'bad',
        GroupID: 'g1',
        Description: 'Corrupted',
        TotalAmount: 100,
        PaidByUserID: 'alice',
        SplitType: 'EXACT',
        SplitDetails: { alice: 50, bob: 49.99 },
        ReceiptDriveURL: '',
        AddedByUserID: 'alice',
        Date: '2026-01-01T10:00:00Z',
        IsDeleted: false,
      },
    ];
    expect(() => calculateNetBalancesMinor(corrupted, [])).toThrow(/Zero-sum/);
  });
});

describe('Greedy Debt Simplification Algorithm', () => {
  it('matches largest debtor with largest creditor until all balances reach zero', () => {
    // Creditors: A (+5000), B (+2000)
    // Debtors:   C (-4000), D (-3000)
    // Step 1: C pays A 4000 -> A(+1000), B(+2000), D(-3000)
    // Step 2: D pays B 2000 -> A(+1000), D(-1000)
    // Step 3: D pays A 1000 -> all 0
    const plan = simplifyDebts({
      A: 5000,
      B: 2000,
      C: -4000,
      D: -3000,
    });

    expect(plan).toEqual([
      { fromUserId: 'C', toUserId: 'A', amountMinor: 4000, amount: 40 },
      { fromUserId: 'D', toUserId: 'B', amountMinor: 2000, amount: 20 },
      { fromUserId: 'D', toUserId: 'A', amountMinor: 1000, amount: 10 },
    ]);
  });

  it('returns an empty list when everyone is settled up', () => {
    expect(simplifyDebts({ A: 0, B: 0, C: 0 })).toEqual([]);
  });
});
