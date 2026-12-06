export type AccountType = 'checking' | 'wallet' | 'savings' | 'reserve';

export type TransactionType = 'income' | 'expense' | 'card_expense' | 'transfer';

export type CategoryType = 'income' | 'expense';

export type GoalType = 'emergency_reserve' | 'savings' | 'debt_payoff' | 'custom';

export type ExternalProvider = 'pluggy' | null;

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  initialBalanceCents: number;
  overdraftLimitCents: number;
  overdraftRateMonthly: number;
  color: string;
  icon: string;
  archived: boolean;
  externalProvider: ExternalProvider;
  externalId: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
}

export interface CreditCard {
  id: string;
  name: string;
  creditLimitCents: number;
  closingDay: number;
  dueDay: number;
  defaultAccountId: string | null;
  color: string;
  externalProvider: ExternalProvider;
  externalId: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  type: CategoryType;
  isEssential: boolean;
  icon: string;
  color: string;
  monthlyBudgetCents: number;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  amountCents: number;
  description: string;
  date: string;
  dueDate: string | null;
  isPaid: boolean;
  isFixed: boolean;
  isEssential: boolean;
  accountId: string | null;
  cardId: string | null;
  categoryId: string | null;
  installmentGroupId: string | null;
  installmentCurrent: number | null;
  installmentTotal: number | null;
  importHash: string | null;
  externalProvider: ExternalProvider;
  externalId: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
}

export interface Goal {
  id: string;
  name: string;
  targetAmountCents: number;
  currentAmountCents: number;
  monthlyTargetCents: number;
  deadline: string | null;
  type: GoalType;
  color: string;
}

export interface AppSetting {
  key: string;
  value: string;
}

export interface AccountBalanceSnapshot {
  accountId: string;
  accountName: string;
  accountType: AccountType;
  realBalanceCents: number;
  overdraftLimitCents: number;
  isInOverdraft: boolean;
  overdraftUsedCents: number;
  overdraftAvailableCents: number;
  estimatedMonthlyInterestCents: number;
  estimatedDailyInterestCents: number;
}

export interface CardInvoiceSummary {
  cardId: string;
  cardName: string;
  yearMonth: string;
  totalCents: number;
  paidCents: number;
  openCents: number;
  transactionCount: number;
}

export interface DailyProjectionPoint {
  date: string;
  day: number;
  incomeCents: number;
  expenseCents: number;
  cumulativeBalanceCents: number;
  isProjected: boolean;
}

export interface MonthlyFinanceSummary {
  yearMonth: string;
  initialBalanceCents: number;
  currentBalanceCents: number;
  projectedEndOfMonthBalanceCents: number;
  realFreeBalanceCents: number;
  incomeTotalCents: number;
  incomePaidCents: number;
  expensePaidCents: number;
  expensePendingCents: number;
  fixedPendingCents: number;
  currentInvoiceTotalCents: number;
  totalOverdraftUsedCents: number;
  estimatedOverdraftInterestCents: number;
  overdueCount: number;
  dueTodayCount: number;
  accountSnapshots: AccountBalanceSnapshot[];
  cardInvoices: CardInvoiceSummary[];
  dailyProjection: DailyProjectionPoint[];
}
