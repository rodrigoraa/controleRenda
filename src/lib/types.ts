export type Person = { id: `person_${string}`; name: string };
export type Owner = "me" | "mother" | "unknown" | Person["id"];
export type Entry = {
  id: string;
  description: string;
  amount: number;
  date: string;
  kind: "income" | "expense";
  method: "account" | "card";
  owner: Owner;
  category: string;
  repeat: "none" | "monthly";
  endMonth?: string;
  installment?: { index: number; total: number; group: string };
  bankPurchaseKey?: string;
};
export type Override = Pick<
  Entry,
  "description" | "amount" | "owner" | "category"
>;
export type Transfer = {
  id: string;
  month: string;
  amount: number;
  date: string;
  personId?: Person["id"];
  afterBalanceAnchor?: boolean;
};
export type State = {
  version: 1;
  people?: Person[];
  settings: {
    initialMonth: string;
    openingBalance: number;
    invoiceDay: number;
    cardName: string;
    balanceAnchor?: { date: string; amount: number };
  };
  entries: Entry[];
  overrides: Record<string, Override>;
  skipped: string[];
  settled: Record<string, { date: string; afterBalanceAnchor?: boolean }>;
  payments: Transfer[];
  reimbursements: Transfer[];
  bankReviewKeys?: string[];
};
export type Occurrence = Entry & {
  key: string;
  month: string;
  settledOn?: string;
  settledAfterBalanceAnchor?: boolean;
};
export type Invoice = {
  otherParts: {
    owner: Person["id"];
    name: string;
    amount: number;
    received?: number;
    toReceive?: number;
  }[];
  total: number;
  me: number;
  mother: number;
  unknown: number;
  paid: number;
  outstanding: number;
  received: number;
  toReceive: number;
  credit: number;
};
export type Summary = {
  available: number;
  starting: number;
  inflows: number;
  outflows: number;
  confirmedInflows: number;
  confirmedOutflows: number;
  monthlyChange: number;
  nextMonthlyChange: number;
  closing: number;
  nextClosing: number;
  income: number;
  expenses: number;
  personalExpenses: number;
  pendingIncome: number;
  pendingExpenses: number;
  invoice: Invoice;
};
