<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Plus,
  PiggyBank,
  Wallet,
  Repeat,
  Pencil,
  Trash2,
  Copy,
  CheckCircle2,
  CalendarDays,
} from 'lucide-vue-next';
import UiButton from '@/components/ui/UiButton.vue';
import UiDialog from '@/components/ui/UiDialog.vue';
import UiBadge from '@/components/ui/UiBadge.vue';
import type {
  BudgetStatus,
  Envelope,
  RecurringRuleKind,
  RecurringRuleWithStatus,
} from '@/lib/api';
import { centsToInputString, formatCents, parseCentsInput } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();
const currency = computed(() => store.activeWorkspace?.currency ?? 'BRL');

// ---------------------------------------------------------------------------
// Navigation tabs
// ---------------------------------------------------------------------------

type PlanningTab = 'budgets' | 'recurring' | 'envelopes';
const activeTab = ref<PlanningTab>('budgets');

const tabs = computed(() => [
  { id: 'budgets' as const, label: 'Orçamentos Mensais', icon: Wallet },
  { id: 'recurring' as const, label: 'Contas Recorrentes', icon: Repeat },
  { id: 'envelopes' as const, label: 'Envelopes Virtuais', icon: PiggyBank },
]);

const pendingRecurringCount = computed(
  () => store.recurringRules.filter((rule) => rule.isActive && !rule.paid).length
);

function formatMonthLabel(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const label = new Intl.DateTimeFormat('pt-BR', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)));
  return label.replace('.', '').replace(/^./, (char) => char.toUpperCase());
}

function formatDueDate(dueDate: string): string {
  const parts = dueDate.split('-');
  if (parts.length !== 3) return dueDate;
  return `${parts[2]}/${parts[1]}`;
}

// ---------------------------------------------------------------------------
// Monthly budgets (Planned vs. Actual)
// ---------------------------------------------------------------------------

const limitDrafts = ref<Record<string, string>>({});
const savingBudgetFor = ref<string | null>(null);
const copyingBudgets = ref(false);
const copyOverwrite = ref(false);
const budgetMessage = ref<string | null>(null);
const budgetError = ref<string | null>(null);

watch(
  () => store.budgets,
  (rows) => {
    const next: Record<string, string> = {};
    for (const row of rows) {
      next[row.categoryId] = row.limitCents === null ? '' : centsToInputString(row.limitCents);
    }
    limitDrafts.value = next;
  },
  { immediate: true }
);

const budgetTotals = computed(() => {
  let plannedCents = 0;
  let spentCents = 0;
  let overCount = 0;
  let setCount = 0;
  for (const row of store.budgets) {
    if (row.limitCents === null) continue;
    setCount += 1;
    plannedCents += row.limitCents;
    spentCents += row.spentCents;
    if (row.spentCents > row.limitCents) overCount += 1;
  }
  return {
    plannedCents,
    spentCents,
    remainingCents: plannedCents - spentCents,
    overCount,
    setCount,
  };
});

function limitDraft(row: BudgetStatus): string {
  return limitDrafts.value[row.categoryId] ?? '';
}

function onLimitInput(row: BudgetStatus, event: Event) {
  const target = event.target as HTMLInputElement;
  limitDrafts.value = { ...limitDrafts.value, [row.categoryId]: target.value };
}

function restoreLimitDraft(row: BudgetStatus, value?: number | null) {
  const cents = value === undefined ? row.limitCents : value;
  limitDrafts.value = {
    ...limitDrafts.value,
    [row.categoryId]: cents === null ? '' : centsToInputString(cents),
  };
}

async function commitLimit(row: BudgetStatus) {
  const raw = (limitDrafts.value[row.categoryId] ?? '').trim();
  if (!raw) {
    restoreLimitDraft(row);
    return;
  }
  const cents = parseCentsInput(raw);
  if (cents === null || cents < 0) {
    budgetError.value = 'Limite inválido. Use reais, por exemplo 1.500,00 (sem valores negativos).';
    restoreLimitDraft(row);
    return;
  }
  if (row.limitCents === cents) {
    restoreLimitDraft(row, cents);
    return;
  }
  budgetError.value = null;
  savingBudgetFor.value = row.categoryId;
  try {
    const saved = await store.upsertBudget({
      categoryId: row.categoryId,
      monthKey: store.budgetMonth,
      limitCents: cents,
    });
    restoreLimitDraft(row, saved.limitCents);
    budgetMessage.value = `Orçamento de ${row.categoryName} salvo: ${formatCents(cents, currency.value)}.`;
  } catch (err) {
    budgetError.value = (err as Error).message;
    restoreLimitDraft(row);
  } finally {
    savingBudgetFor.value = null;
  }
}

function budgetProgressPct(row: BudgetStatus): number {
  if (row.limitCents === null) return 0;
  if (row.limitCents <= 0) return row.spentCents > 0 ? 100 : 0;
  return Math.min(100, Math.round((row.spentCents / row.limitCents) * 100));
}

function isOverBudget(row: BudgetStatus): boolean {
  return row.limitCents !== null && row.spentCents > row.limitCents;
}

async function onBudgetMonthChange(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  if (!/^\d{4}-\d{2}$/.test(value)) return;
  budgetMessage.value = null;
  budgetError.value = null;
  try {
    await store.setBudgetMonth(value);
  } catch (err) {
    budgetError.value = (err as Error).message;
  }
}

async function handleCopyPreviousBudgets() {
  copyingBudgets.value = true;
  budgetMessage.value = null;
  budgetError.value = null;
  try {
    const result = await store.copyBudgetsFromPrevious(store.budgetMonth, copyOverwrite.value);
    if (result.copiedCount === 0) {
      budgetMessage.value = `Nenhum orçamento novo para copiar de ${formatMonthLabel(result.sourceMonthKey)}.`;
    } else {
      budgetMessage.value = `${result.copiedCount} orçamento(s) copiado(s) de ${formatMonthLabel(result.sourceMonthKey)}.`;
    }
  } catch (err) {
    budgetError.value = (err as Error).message;
  } finally {
    copyingBudgets.value = false;
  }
}

// ---------------------------------------------------------------------------
// Recurring rules & bills
// ---------------------------------------------------------------------------

const recurringMessage = ref<string | null>(null);
const recurringError = ref<string | null>(null);
const payingRuleId = ref<string | null>(null);

const recurringSummary = computed(() => {
  let incomeCents = 0;
  let expenseCents = 0;
  let activeCount = 0;
  let pendingCount = 0;
  for (const rule of store.recurringRules) {
    if (!rule.isActive) continue;
    activeCount += 1;
    if (rule.kind === 'INCOME') incomeCents += rule.amountCents;
    else expenseCents += rule.amountCents;
    if (!rule.paid) pendingCount += 1;
  }
  return { incomeCents, expenseCents, activeCount, pendingCount };
});

async function onRecurringMonthChange(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  if (!/^\d{4}-\d{2}$/.test(value)) return;
  recurringMessage.value = null;
  recurringError.value = null;
  try {
    await store.setRecurringMonth(value);
  } catch (err) {
    recurringError.value = (err as Error).message;
  }
}

async function handlePayRule(rule: RecurringRuleWithStatus) {
  if (rule.paid || !rule.isActive || payingRuleId.value) return;
  payingRuleId.value = rule.id;
  recurringMessage.value = null;
  recurringError.value = null;
  try {
    const result = await store.payRecurringRule(rule.id, store.recurringMonth);
    const sign = result.entry.amountCents > 0 ? '+' : '';
    recurringMessage.value = `"${rule.name}" lançado em ${formatMonthLabel(store.recurringMonth)} (${sign}${formatCents(result.entry.amountCents, currency.value)}). Saldo da conta atualizado.`;
  } catch (err) {
    recurringError.value = (err as Error).message;
  } finally {
    payingRuleId.value = null;
  }
}

const ruleDialogOpen = ref(false);
const editingRuleId = ref<string | null>(null);
const ruleName = ref('');
const ruleKind = ref<RecurringRuleKind>('EXPENSE');
const ruleAmountText = ref('');
const ruleDueDay = ref<number | string>(10);
const ruleAccountId = ref('');
const ruleCategoryId = ref('');
const ruleActive = ref(true);
const ruleFormError = ref<string | null>(null);
const savingRule = ref(false);

const ruleCategories = computed(() =>
  store.categories.filter((category) =>
    ruleKind.value === 'INCOME' ? category.kind === 'INCOME' : category.kind === 'EXPENSE'
  )
);

function openCreateRule() {
  editingRuleId.value = null;
  ruleName.value = '';
  ruleKind.value = 'EXPENSE';
  ruleAmountText.value = '';
  ruleDueDay.value = 10;
  ruleAccountId.value = store.accounts[0]?.id ?? '';
  ruleCategoryId.value = '';
  ruleActive.value = true;
  ruleFormError.value = null;
  ruleDialogOpen.value = true;
}

function openEditRule(rule: RecurringRuleWithStatus) {
  editingRuleId.value = rule.id;
  ruleName.value = rule.name;
  ruleKind.value = rule.kind;
  ruleAmountText.value = centsToInputString(rule.amountCents);
  ruleDueDay.value = rule.dueDay;
  ruleAccountId.value = rule.accountId;
  ruleCategoryId.value = rule.categoryId ?? '';
  ruleActive.value = rule.isActive;
  ruleFormError.value = null;
  ruleDialogOpen.value = true;
}

function onRuleKindChange() {
  if (!ruleCategoryId.value) return;
  const selected = store.categories.find((category) => category.id === ruleCategoryId.value);
  const wanted = ruleKind.value === 'INCOME' ? 'INCOME' : 'EXPENSE';
  if (!selected || selected.kind !== wanted) ruleCategoryId.value = '';
}

async function handleRuleSubmit() {
  ruleFormError.value = null;
  const name = ruleName.value.trim();
  if (!name) {
    ruleFormError.value = 'Informe um nome para a recorrência.';
    return;
  }
  const amountCents = parseCentsInput(ruleAmountText.value);
  if (amountCents === null || amountCents <= 0) {
    ruleFormError.value = 'Informe um valor maior que zero.';
    return;
  }
  const dueDay = Number(ruleDueDay.value);
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
    ruleFormError.value = 'O dia de vencimento deve estar entre 1 e 31.';
    return;
  }
  if (!ruleAccountId.value) {
    ruleFormError.value = 'Selecione a conta de lançamento.';
    return;
  }

  const payload = {
    accountId: ruleAccountId.value,
    categoryId: ruleCategoryId.value ? ruleCategoryId.value : null,
    name,
    kind: ruleKind.value,
    amountCents,
    dueDay,
    isActive: ruleActive.value,
  };

  savingRule.value = true;
  try {
    if (editingRuleId.value) {
      await store.updateRecurringRule(editingRuleId.value, payload);
      recurringMessage.value = `Recorrência "${name}" atualizada.`;
    } else {
      await store.createRecurringRule(payload);
      recurringMessage.value = `Recorrência "${name}" criada.`;
    }
    ruleDialogOpen.value = false;
  } catch (err) {
    ruleFormError.value = (err as Error).message;
  } finally {
    savingRule.value = false;
  }
}

async function handleDeleteRule(rule: RecurringRuleWithStatus) {
  if (
    !window.confirm(
      `Excluir a recorrência "${rule.name}"? Os lançamentos já feitos no livro-razão serão mantidos.`
    )
  ) {
    return;
  }
  recurringMessage.value = null;
  recurringError.value = null;
  try {
    await store.deleteRecurringRule(rule.id);
    recurringMessage.value = `Recorrência "${rule.name}" excluída.`;
  } catch (err) {
    recurringError.value = (err as Error).message;
  }
}

// ---------------------------------------------------------------------------
// Virtual envelopes (existing CRUD, preserved)
// ---------------------------------------------------------------------------

const dialogOpen = ref(false);
const editing = ref<Envelope | null>(null);
const name = ref('');
const accountId = ref('');
const balanceText = ref('0,00');
const targetText = ref('');
const formError = ref<string | null>(null);
const saving = ref(false);

function openCreate() {
  editing.value = null;
  name.value = '';
  accountId.value = store.accounts[0]?.id ?? '';
  balanceText.value = '0,00';
  targetText.value = '';
  formError.value = null;
  dialogOpen.value = true;
}

function openEdit(env: Envelope) {
  editing.value = env;
  name.value = env.name;
  accountId.value = env.accountId;
  balanceText.value = centsToInputString(env.balanceCents);
  targetText.value = env.targetAmountCents ? centsToInputString(env.targetAmountCents) : '';
  formError.value = null;
  dialogOpen.value = true;
}

function progressPct(env: Envelope): number {
  if (!env.targetAmountCents || env.targetAmountCents <= 0) return 100;
  return Math.min(100, Math.round((env.balanceCents / env.targetAmountCents) * 100));
}

async function handleSubmit() {
  formError.value = null;
  if (!name.value.trim()) {
    formError.value = 'Informe um nome para o envelope.';
    return;
  }
  const balanceCents = parseCentsInput(balanceText.value);
  if (balanceCents === null || balanceCents < 0) {
    formError.value = 'Saldo alocado inválido.';
    return;
  }
  let targetAmountCents: number | null = null;
  if (targetText.value.trim()) {
    targetAmountCents = parseCentsInput(targetText.value);
    if (targetAmountCents === null || targetAmountCents < 0) {
      formError.value = 'Meta inválida.';
      return;
    }
  }

  saving.value = true;
  try {
    if (editing.value) {
      await store.updateEnvelope(editing.value.id, {
        name: name.value.trim(),
        balanceCents,
        targetAmountCents,
      });
    } else {
      if (!accountId.value) {
        formError.value = 'Selecione uma conta física de origem.';
        return;
      }
      await store.createEnvelope({
        accountId: accountId.value,
        name: name.value.trim(),
        balanceCents,
        targetAmountCents,
      });
    }
    dialogOpen.value = false;
  } catch (err) {
    formError.value = (err as Error).message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-section">
    <!-- Page header -->
    <div
      class="flex flex-wrap items-start justify-between gap-gutter-lg pb-gutter-lg border-b border-light-outline-variant dark:border-dark-outline-variant"
    >
      <div class="flex flex-col gap-gutter-xs">
        <h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
          Orçamentos, Recorrências e Envelopes
        </h1>
        <p class="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Planeje limites mensais por categoria, acompanhe contas fixas e organize reservas virtuais.
        </p>
      </div>
    </div>

    <!-- Tabs -->
    <div
      role="tablist"
      aria-label="Seções de planejamento"
      class="flex flex-wrap items-center gap-gutter-xs border-b border-light-outline-variant dark:border-dark-outline-variant"
    >
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        class="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm -mb-px border-b-2 font-label text-label-lg transition-colors duration-state-change ease-state-change"
        :class="
          activeTab === tab.id
            ? 'border-light-primary dark:border-dark-primary text-light-primary dark:text-dark-primary'
            : 'border-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
        "
        @click="activeTab = tab.id"
      >
        <component :is="tab.icon" class="w-4 h-4" />
        <span>{{ tab.label }}</span>
        <span
          v-if="tab.id === 'recurring' && pendingRecurringCount > 0"
          class="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-light-warning-container dark:bg-dark-warning-container text-light-on-warning-container dark:text-dark-on-warning-container font-mono text-mono-sm tabular-nums"
          :title="`${pendingRecurringCount} recorrência(s) pendente(s) no mês`"
        >
          {{ pendingRecurringCount }}
        </span>
      </button>
    </div>

    <!-- =====================================================================
         TAB 1 — Monthly budgets
         ===================================================================== -->
    <section
      v-if="activeTab === 'budgets'"
      role="tabpanel"
      aria-label="Orçamentos Mensais"
      class="flex flex-col gap-gutter-lg"
    >
      <div
        class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col gap-gutter-md"
      >
        <div class="flex flex-wrap items-end justify-between gap-gutter-md">
          <div class="flex flex-wrap items-end gap-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <label for="budget-month" class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Mês de referência
              </label>
              <input
                id="budget-month"
                type="month"
                :value="store.budgetMonth"
                aria-label="Mês dos orçamentos"
                class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-mono text-body-md tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
                @change="onBudgetMonthChange"
              />
            </div>
            <div class="flex items-center gap-gutter-sm h-9">
              <UiButton variant="secondary" :disabled="copyingBudgets" @click="handleCopyPreviousBudgets">
                <Copy class="w-4 h-4" />
                <span>{{ copyingBudgets ? 'Copiando...' : 'Copiar mês anterior' }}</span>
              </UiButton>
              <label class="inline-flex items-center gap-1.5 cursor-pointer font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <input
                  v-model="copyOverwrite"
                  type="checkbox"
                  class="w-3.5 h-3.5 rounded-sm border-light-outline-variant dark:border-dark-outline-variant text-light-primary dark:text-dark-primary focus:ring-light-primary dark:focus:ring-dark-primary"
                />
                <span>Sobrescrever existentes</span>
              </label>
            </div>
          </div>

          <div class="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Planejado vs. Real de <span class="text-light-on-surface dark:text-dark-on-surface font-mono tabular-nums">{{ formatMonthLabel(store.budgetMonth) }}</span>
          </div>
        </div>

        <!-- Summary strip -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md">
          <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col gap-0.5">
            <span class="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Planejado</span>
            <span class="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">{{ formatCents(budgetTotals.plannedCents, currency) }}</span>
          </div>
          <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col gap-0.5">
            <span class="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Gasto real</span>
            <span class="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">{{ formatCents(budgetTotals.spentCents, currency) }}</span>
          </div>
          <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col gap-0.5">
            <span class="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Sobrou / Estourou</span>
            <span
              class="font-headline text-headline-md tabular-nums"
              :class="
                budgetTotals.remainingCents < 0
                  ? 'text-light-error dark:text-dark-error'
                  : 'text-light-primary dark:text-dark-primary'
              "
            >
              {{ formatCents(budgetTotals.remainingCents, currency) }}
            </span>
          </div>
          <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col gap-0.5">
            <span class="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Categorias</span>
            <span class="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
              {{ budgetTotals.setCount }} com meta
              <span
                v-if="budgetTotals.overCount > 0"
                class="font-body text-body-sm text-light-error dark:text-dark-error"
              >
                • {{ budgetTotals.overCount }} estourada(s)
              </span>
            </span>
          </div>
        </div>

        <div
          v-if="budgetMessage"
          role="status"
          class="px-gutter-md py-gutter-sm rounded border border-light-primary dark:border-dark-primary bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-body text-body-sm"
        >
          {{ budgetMessage }}
        </div>
        <div
          v-if="budgetError"
          role="alert"
          class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
        >
          {{ budgetError }}
        </div>
      </div>

      <div
        class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container overflow-hidden"
      >
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-left">
            <thead>
              <tr class="border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low">
                <th scope="col" class="px-gutter-md py-gutter-sm font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Categoria</th>
                <th scope="col" class="px-gutter-md py-gutter-sm font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant text-right">Planejado (limite)</th>
                <th scope="col" class="px-gutter-md py-gutter-sm font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant text-right">Gasto Real</th>
                <th scope="col" class="px-gutter-md py-gutter-sm font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant text-right">Situação</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              <tr
                v-for="row in store.budgets"
                :key="row.categoryId"
                class="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
              >
                <td class="px-gutter-md py-gutter-sm align-middle">
                  <div class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {{ row.categoryName }}
                  </div>
                  <div class="mt-1.5 w-40 h-1.5 rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high overflow-hidden">
                    <div
                      class="h-full rounded-full transition-all duration-200"
                      :class="
                        isOverBudget(row)
                          ? 'bg-light-error dark:bg-dark-error'
                          : 'bg-light-primary dark:bg-dark-primary'
                      "
                      :style="{ width: `${budgetProgressPct(row)}%` }"
                    />
                  </div>
                </td>
                <td class="px-gutter-md py-gutter-sm align-middle text-right">
                  <div class="inline-flex items-center gap-1 justify-end">
                    <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">R$</span>
                    <input
                      :value="limitDraft(row)"
                      type="text"
                      inputmode="decimal"
                      :aria-label="`Limite mensal de ${row.categoryName}`"
                      :placeholder="row.limitCents === null ? 'Definir limite' : ''"
                      class="w-32 h-8 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-right font-mono text-body-sm tabular-nums text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary"
                      :disabled="savingBudgetFor === row.categoryId"
                      @input="onLimitInput(row, $event)"
                      @blur="commitLimit(row)"
                      @keydown.enter="($event.target as HTMLInputElement).blur()"
                      @keydown.esc="restoreLimitDraft(row)"
                    />
                  </div>
                </td>
                <td class="px-gutter-md py-gutter-sm align-middle text-right font-mono text-body-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {{ formatCents(row.spentCents, currency) }}
                </td>
                <td class="px-gutter-md py-gutter-sm align-middle text-right">
                  <UiBadge v-if="row.limitCents === null" variant="status">Sem orçamento</UiBadge>
                  <UiBadge v-else-if="isOverBudget(row)" variant="error">
                    Estourou {{ formatCents(Math.abs(row.remainingCents ?? 0), currency) }}
                  </UiBadge>
                  <UiBadge v-else variant="success">
                    Sobrou {{ formatCents(row.remainingCents ?? 0, currency) }}
                  </UiBadge>
                </td>
              </tr>
              <tr v-if="store.budgets.length === 0">
                <td colspan="4" class="px-gutter-lg py-gutter-xl text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Nenhuma categoria de despesa encontrada neste espaço de trabalho.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="px-gutter-lg py-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Edite o limite diretamente na célula (Enter ou clique fora para salvar). O gasto real soma lançamentos
          <span class="font-mono text-mono-sm">EXPENSE</span> não anulados da categoria no mês.
        </p>
      </div>
    </section>

    <!-- =====================================================================
         TAB 2 — Recurring bills & subscriptions
         ===================================================================== -->
    <section
      v-if="activeTab === 'recurring'"
      role="tabpanel"
      aria-label="Contas Recorrentes"
      class="flex flex-col gap-gutter-lg"
    >
      <div
        class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col gap-gutter-md"
      >
        <div class="flex flex-wrap items-end justify-between gap-gutter-md">
          <div class="flex flex-wrap items-end gap-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <label for="recurring-month" class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Mês de referência
              </label>
              <input
                id="recurring-month"
                type="month"
                :value="store.recurringMonth"
                aria-label="Mês das recorrências"
                class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-mono text-body-md tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
                @change="onRecurringMonthChange"
              />
            </div>
            <UiButton variant="primary" :disabled="store.accounts.length === 0" @click="openCreateRule">
              <Plus class="w-4 h-4" />
              <span>Nova Recorrência</span>
            </UiButton>
          </div>
          <div class="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Status de <span class="text-light-on-surface dark:text-dark-on-surface font-mono tabular-nums">{{ formatMonthLabel(store.recurringMonth) }}</span>
          </div>
        </div>

        <div class="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md">
          <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col gap-0.5">
            <span class="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Receitas fixas</span>
            <span class="font-headline text-headline-md text-light-primary dark:text-dark-primary tabular-nums">+{{ formatCents(recurringSummary.incomeCents, currency) }}</span>
          </div>
          <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col gap-0.5">
            <span class="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Despesas fixas</span>
            <span class="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">-{{ formatCents(recurringSummary.expenseCents, currency) }}</span>
          </div>
          <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col gap-0.5">
            <span class="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Saldo recorrente</span>
            <span
              class="font-headline text-headline-md tabular-nums"
              :class="
                recurringSummary.incomeCents - recurringSummary.expenseCents < 0
                  ? 'text-light-error dark:text-dark-error'
                  : 'text-light-primary dark:text-dark-primary'
              "
            >
              {{ formatCents(recurringSummary.incomeCents - recurringSummary.expenseCents, currency) }}
            </span>
          </div>
          <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-md flex flex-col gap-0.5">
            <span class="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Pendentes no mês</span>
            <span class="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
              {{ recurringSummary.pendingCount }} de {{ recurringSummary.activeCount }} ativas
            </span>
          </div>
        </div>

        <div
          v-if="recurringMessage"
          role="status"
          class="px-gutter-md py-gutter-sm rounded border border-light-primary dark:border-dark-primary bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-body text-body-sm"
        >
          {{ recurringMessage }}
        </div>
        <div
          v-if="recurringError"
          role="alert"
          class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
        >
          {{ recurringError }}
        </div>
      </div>

      <div
        v-if="store.recurringRules.length === 0"
        class="rounded-md border border-dashed border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        Nenhuma recorrência cadastrada neste espaço. Use "Nova Recorrência" para adicionar contas fixas ou receitas mensais.
      </div>

      <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
        <article
          v-for="rule in store.recurringRules"
          :key="rule.id"
          class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col gap-gutter-md"
          :class="!rule.isActive ? 'opacity-70' : ''"
        >
          <header class="flex items-start justify-between gap-gutter-sm">
            <div class="flex items-start gap-gutter-sm min-w-0">
              <div
                class="w-8 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-center shrink-0"
              >
                <Repeat class="w-4 h-4 text-light-primary dark:text-dark-primary" />
              </div>
              <div class="min-w-0">
                <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                  {{ rule.name }}
                </h2>
                <p class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                  {{ rule.kind === 'INCOME' ? 'Receita' : 'Despesa' }} • {{ rule.accountName }}
                  <template v-if="rule.categoryName"> • {{ rule.categoryName }}</template>
                </p>
              </div>
            </div>
            <div class="flex items-center gap-gutter-xs shrink-0">
              <UiBadge v-if="!rule.isActive" variant="status">Inativa</UiBadge>
              <UiBadge v-if="rule.paid" variant="success">PAGO</UiBadge>
              <UiBadge v-else variant="warning">PENDENTE</UiBadge>
            </div>
          </header>

          <div class="flex flex-wrap items-end justify-between gap-gutter-md">
            <div class="flex flex-col gap-0.5">
              <span class="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Valor mensal</span>
              <span
                class="font-headline text-headline-md tabular-nums"
                :class="
                  rule.kind === 'INCOME'
                    ? 'text-light-primary dark:text-dark-primary'
                    : 'text-light-on-surface dark:text-dark-on-surface'
                "
              >
                {{ rule.kind === 'INCOME' ? '+' : '-' }}{{ formatCents(rule.amountCents, currency) }}
              </span>
            </div>
            <div class="flex items-center gap-gutter-xs font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
              <CalendarDays class="w-3.5 h-3.5" />
              <span :title="rule.dueDate">Vence {{ formatDueDate(rule.dueDate) }}</span>
            </div>
          </div>

          <footer class="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant">
            <div class="flex items-center gap-gutter-xs">
              <UiButton
                variant="primary"
                size="sm"
                :disabled="rule.paid || !rule.isActive || payingRuleId === rule.id"
                :title="
                  !rule.isActive
                    ? 'Reative a recorrência para lançar'
                    : rule.paid
                      ? 'Já lançado neste mês'
                      : 'Cria um lançamento real no livro-razão'
                "
                @click="handlePayRule(rule)"
              >
                <CheckCircle2 class="w-3.5 h-3.5" />
                <span>{{
                  payingRuleId === rule.id ? 'Lançando...' : rule.paid ? 'Lançado' : 'Lançar'
                }}</span>
              </UiButton>
              <UiButton size="sm" variant="ghost" @click="openEditRule(rule)">
                <Pencil class="w-3.5 h-3.5" />
                <span>Editar</span>
              </UiButton>
            </div>
            <UiButton size="sm" variant="ghost" @click="handleDeleteRule(rule)">
              <Trash2 class="w-3.5 h-3.5" />
              <span>Excluir</span>
            </UiButton>
          </footer>
        </article>
      </div>
    </section>

    <!-- =====================================================================
         TAB 3 — Virtual envelopes (existing CRUD preserved)
         ===================================================================== -->
    <section
      v-if="activeTab === 'envelopes'"
      role="tabpanel"
      aria-label="Envelopes Virtuais"
      class="flex flex-col gap-gutter-lg"
    >
      <div class="flex flex-wrap items-center justify-between gap-gutter-lg">
        <p class="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Aloque reservas virtuais sobre o saldo real das suas contas bancárias (Modelo 2).
        </p>
        <UiButton variant="primary" :disabled="store.accounts.length === 0" @click="openCreate">
          <Plus class="w-4 h-4" />
          <span>Novo Envelope</span>
        </UiButton>
      </div>

      <div
        v-if="store.envelopes.length === 0"
        class="rounded-md border border-dashed border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        Nenhum envelope criado neste espaço. Crie uma conta primeiro e aloque seus objetivos.
      </div>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-lg">
        <article
          v-for="env in store.envelopes"
          :key="env.id"
          class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col justify-between gap-gutter-md"
        >
          <header class="flex items-start justify-between gap-gutter-sm">
            <div class="flex items-center gap-gutter-sm">
              <div
                class="w-8 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-center"
              >
                <PiggyBank class="w-4 h-4 text-light-primary dark:text-dark-primary" />
              </div>
              <div>
                <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  {{ env.name }}
                </h2>
                <p
                  class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Conta: {{ env.accountName }}
                </p>
              </div>
            </div>
            <UiButton size="sm" variant="ghost" @click="openEdit(env)">Editar</UiButton>
          </header>

          <div class="flex flex-col gap-gutter-sm">
            <div class="flex items-baseline justify-between">
              <span class="font-headline text-headline-md text-light-primary dark:text-dark-primary tabular-nums">
                {{ formatCents(env.balanceCents, currency) }}
              </span>
              <span
                v-if="env.targetAmountCents"
                class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
              >
                Meta: {{ formatCents(env.targetAmountCents, currency) }}
              </span>
            </div>

            <div
              class="w-full h-2 rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high overflow-hidden"
            >
              <div
                class="h-full rounded-full bg-light-primary dark:bg-dark-primary"
                :style="{ width: `${progressPct(env)}%` }"
              />
            </div>

            <div class="flex justify-end">
              <span class="font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
                {{ progressPct(env) }}%
              </span>
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- =====================================================================
         Recurring rule dialog (create / edit)
         ===================================================================== -->
    <UiDialog
      :open="ruleDialogOpen"
      :title="editingRuleId ? 'Editar Recorrência' : 'Nova Recorrência'"
      description="Contas fixas e receitas mensais lançadas manualmente no livro-razão com um clique."
      @close="ruleDialogOpen = false"
    >
      <form class="flex flex-col gap-gutter-md" @submit.prevent="handleRuleSubmit">
        <div
          v-if="ruleFormError"
          role="alert"
          class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
        >
          {{ ruleFormError }}
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <div class="flex flex-col gap-gutter-xs sm:col-span-2">
            <label class="font-label text-label-md" for="rule-name">Nome</label>
            <input
              id="rule-name"
              v-model="ruleName"
              type="text"
              maxlength="120"
              placeholder="Ex: Aluguel, Internet, Salário"
              class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-body text-body-md"
            />
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <label class="font-label text-label-md" for="rule-kind">Tipo</label>
            <select
              id="rule-kind"
              v-model="ruleKind"
              class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-body text-body-md"
              @change="onRuleKindChange"
            >
              <option value="EXPENSE">Despesa</option>
              <option value="INCOME">Receita</option>
            </select>
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <label class="font-label text-label-md" for="rule-amount">Valor mensal (R$)</label>
            <input
              id="rule-amount"
              v-model="ruleAmountText"
              type="text"
              inputmode="decimal"
              placeholder="1.500,00"
              class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-mono text-body-md tabular-nums"
            />
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <label class="font-label text-label-md" for="rule-due-day">Dia de vencimento</label>
            <input
              id="rule-due-day"
              v-model.number="ruleDueDay"
              type="number"
              min="1"
              max="31"
              step="1"
              class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-mono text-body-md tabular-nums"
            />
            <span class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Dias 29–31 são ajustados ao último dia de meses curtos.
            </span>
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <label class="font-label text-label-md" for="rule-active">Situação</label>
            <label class="inline-flex items-center gap-gutter-sm h-9 font-body text-body-md">
              <input
                id="rule-active"
                v-model="ruleActive"
                type="checkbox"
                class="w-4 h-4 rounded-sm border-light-outline-variant dark:border-dark-outline-variant text-light-primary dark:text-dark-primary focus:ring-light-primary dark:focus:ring-dark-primary"
              />
              <span>Recorrência ativa</span>
            </label>
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <label class="font-label text-label-md" for="rule-account">Conta</label>
            <select
              id="rule-account"
              v-model="ruleAccountId"
              class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-body text-body-md"
            >
              <option value="" disabled>Selecione a conta</option>
              <option v-for="acc in store.accounts" :key="acc.id" :value="acc.id">
                {{ acc.name }}
              </option>
            </select>
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <label class="font-label text-label-md" for="rule-category">Categoria (opcional)</label>
            <select
              id="rule-category"
              v-model="ruleCategoryId"
              class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-body text-body-md"
            >
              <option value="">Sem categoria</option>
              <option v-for="cat in ruleCategories" :key="cat.id" :value="cat.id">
                {{ cat.name }}
              </option>
            </select>
          </div>
        </div>

        <footer class="flex justify-end gap-gutter-sm pt-gutter-sm">
          <UiButton variant="secondary" @click="ruleDialogOpen = false">Cancelar</UiButton>
          <UiButton variant="primary" type="submit" :disabled="savingRule">
            {{ savingRule ? 'Salvando...' : 'Salvar' }}
          </UiButton>
        </footer>
      </form>
    </UiDialog>

    <!-- =====================================================================
         Envelope dialog
         ===================================================================== -->
    <UiDialog
      :open="dialogOpen"
      :title="editing ? 'Editar Envelope' : 'Novo Envelope'"
      @close="dialogOpen = false"
    >
      <form class="flex flex-col gap-gutter-md" @submit.prevent="handleSubmit">
        <div
          v-if="formError"
          class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
        >
          {{ formError }}
        </div>

        <div class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-md">Nome do Envelope</label>
          <input
            v-model="name"
            type="text"
            placeholder="Ex: Reserva de Emergência"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-body text-body-md"
          />
        </div>

        <div v-if="!editing" class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-md">Conta de Origem</label>
          <select
            v-model="accountId"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-body text-body-md"
          >
            <option v-for="acc in store.accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }} ({{ formatCents(acc.currentBalanceCents, acc.currency) }})
            </option>
          </select>
        </div>

        <div class="grid grid-cols-2 gap-gutter-md">
          <div class="flex flex-col gap-gutter-xs">
            <label class="font-label text-label-md">Valor Alocado</label>
            <input
              v-model="balanceText"
              type="text"
              class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-mono text-body-md tabular-nums"
            />
          </div>
          <div class="flex flex-col gap-gutter-xs">
            <label class="font-label text-label-md">Meta (Opcional)</label>
            <input
              v-model="targetText"
              type="text"
              placeholder="25.000,00"
              class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-mono text-body-md tabular-nums"
            />
          </div>
        </div>

        <footer class="flex justify-end gap-gutter-sm pt-gutter-sm">
          <UiButton variant="secondary" @click="dialogOpen = false">Cancelar</UiButton>
          <UiButton variant="primary" type="submit" :disabled="saving">
            {{ saving ? 'Salvando...' : 'Salvar' }}
          </UiButton>
        </footer>
      </form>
    </UiDialog>
  </div>
</template>
