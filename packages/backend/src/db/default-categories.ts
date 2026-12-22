import type { CategoryKind } from './schema.js';

export interface DefaultCategoryDefinition {
  name: string;
  kind: CategoryKind;
}

export const DEFAULT_CATEGORIES: readonly DefaultCategoryDefinition[] = [
  { name: 'Alimentação', kind: 'EXPENSE' },
  { name: 'Moradia', kind: 'EXPENSE' },
  { name: 'Casa / Móveis', kind: 'EXPENSE' },
  { name: 'Transporte', kind: 'EXPENSE' },
  { name: 'Saúde', kind: 'EXPENSE' },
  { name: 'Lazer', kind: 'EXPENSE' },
  { name: 'Educação', kind: 'EXPENSE' },
  { name: 'Renda', kind: 'INCOME' },
  { name: 'Investimentos', kind: 'TRANSFER' },
  { name: 'Transferência', kind: 'TRANSFER' },
];
