<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  ChevronDown,
  ChevronRight,
  Clock3,
  Layers,
  LoaderCircle,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-vue-next';
import AdvancedEntryDialog from '@/components/ledger/AdvancedEntryDialog.vue';
import ImportStatementDialog from '@/components/ledger/ImportStatementDialog.vue';
import UiBadge from '@/components/ui/UiBadge.vue';
import UiButton from '@/components/ui/UiButton.vue';
import type { CategorySuggestion, ImportCommitResult, LedgerEntry } from '@/lib/api';
import { centsToInputString, formatCents, parseCentsInput } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();

const advancedOpen = ref(false);
const importDialogOpen = ref(false);

const entryDate = ref(localDateISO());
const entryAccountId = ref('');
const entryDescription = ref('');
const entryCategoryId = ref('');
const entryInstallment = ref('1');
const entryAmount = ref('');
const entrySuggestion = ref<CategorySuggestion | null>(null);
const entryCategoryTouched = ref(false);
const entryDescInput = ref<HTMLInputElement | null>(null);
const inlineError = ref<string | null>(null);
const inlineSaving = ref(false);
const actionError = ref<string | null>(null);
const importMessage = ref<string | null>(null);
const busyIds = ref<string[]>([]);
const expandedPlanIds = ref<string[]>([]);
const searchInput = ref(store.ledgerFilters.search);

let suggestionTimer: ReturnType<typeof setTimeout> | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let suggestionRequestId = 0;

const currency = computed(() => store.activeWorkspace?.currency ?? 'BRL');
const isGrouped = computed(() => store.ledgerFilters.groupInstallments);
const periodLabel = computed(() =>
  store.ledgerFilters.month ? monthLabel(store.ledgerFilters.month) : 'Todos os meses'
);

const monthOptions = computed(() => {
  const values = new Set<string>();
  const now = new Date();
  for (let offset = -18; offset <= 12; offset += 1) {
    const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    values.add(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`);
  }
  if (store.ledgerFilters.month) values.add(store.ledgerFilters.month);
  return [...values].sort().reverse();
});

watch(
  () => store.accounts.map((account) => account.id).join('|'),
  () => {
    if (!store.accounts.some((account) => account.id === entryAccountId.value)) {
      entryAccountId.value = store.accounts[0]?.id ?? '';
    }
  },
  { immediate: true }
);

watch(
  () => store.activeWorkspace?.id,
  () => {
    inlineError.value = null;
    actionError.value = null;
    entrySuggestion.value = null;
    entryDescription.value = '';
    entryAmount.value = '';
    entryInstallment.value = '1';
    entryCategoryTouched.value = false;
    entryCategoryId.value = '';
    entryDate.value = localDateISO();
    expandedPlanIds.value = [];
    searchInput.value = store.ledgerFilters.search;
  }
);

watch(
  () => store.ledgerFilters.search,
  (value) => {
    if (value !== searchInput.value) searchInput.value = value;
  }
);

onMounted(() => {
  nextTick(() => entryDescInput.value?.focus());
});

onUnmounted(() => {
  if (suggestionTimer) clearTimeout(suggestionTimer);
  if (searchTimer) clearTimeout(searchTimer);
});

function localDateISO(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function formatDateBR(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-');
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}

const MONTH_NAMES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function monthLabel(value: string): string {
  const [year, month] = value.split('-');
  const index = Number(month) - 1;
  return `${MONTH_NAMES[index] ?? month} ${year}`;
}

function formatSigned(cents: number): string {
  if (cents > 0) return `+${formatCents(cents, currency.value)}`;
  return formatCents(cents, currency.value);
}

function amountTextClass(cents: number): string {
  if (cents > 0) return 'text-light-primary dark:text-dark-primary';
  if (cents < 0) return 'text-light-error dark:text-dark-error';
  return 'text-light-on-surface-variant dark:text-dark-on-surface-variant';
}

function entryFieldClass(extra = ''): string {
  return `w-full h-9 min-w-0 bg-transparent px-gutter-sm font-body text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:outline-none focus:ring-2 focus:ring-inset focus:ring-light-primary dark:focus:ring-dark-primary disabled:opacity-50 ${extra}`;
}

function setMonth(event: Event) {
  void store.setLedgerFilters({ month: (event.target as HTMLSelectElement).value });
}

function setAccountFilter(event: Event) {
  void store.setLedgerFilters({ accountId: (event.target as HTMLSelectElement).value });
}

function setCategoryFilter(event: Event) {
  void store.setLedgerFilters({ categoryId: (event.target as HTMLSelectElement).value });
}

function setView(grouped: boolean) {
  if (isGrouped.value === grouped) return;
  expandedPlanIds.value = [];
  void store.setLedgerFilters({ groupInstallments: grouped });
}

function onSearchInput() {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    void store.setLedgerFilters({ search: searchInput.value });
  }, 300);
}

function parseInstallmentCount(raw: string): number | null {
  const clean = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (!clean || clean === '1' || clean === '1x') return 1;
  const match = /^(\d+)x?$/.exec(clean);
  if (!match) return null;
  const count = Number(match[1]);
  return Number.isSafeInteger(count) && count >= 1 ? count : null;
}

function resetInlineEntry() {
  entryDescription.value = '';
  entryAmount.value = '';
  entryInstallment.value = '1';
  entrySuggestion.value = null;
  suggestionRequestId += 1;
  if (!entryCategoryTouched.value) entryCategoryId.value = '';
}

function onEntryCategoryChange() {
  entryCategoryTouched.value = Boolean(entryCategoryId.value);
}

function onDescriptionInput() {
  inlineError.value = null;
  const description = entryDescription.value.trim();
  const requestId = ++suggestionRequestId;
  if (suggestionTimer) clearTimeout(suggestionTimer);

  if (!description) {
    entrySuggestion.value = null;
    if (!entryCategoryTouched.value) entryCategoryId.value = '';
    return;
  }

  suggestionTimer = setTimeout(async () => {
    try {
      const suggestion = await store.suggestCategory(description);
      if (requestId !== suggestionRequestId) return;
      entrySuggestion.value = suggestion;
      if (!entryCategoryTouched.value) entryCategoryId.value = suggestion?.categoryId ?? '';
    } catch {
      if (requestId === suggestionRequestId) entrySuggestion.value = null;
    }
  }, 280);
}

async function submitInline() {
  if (inlineSaving.value) return;
  inlineError.value = null;
  actionError.value = null;

  const description = entryDescription.value.trim();
  const amountCents = parseCentsInput(entryAmount.value);
  const installmentCount = parseInstallmentCount(entryInstallment.value);
  if (!entryDate.value) {
    inlineError.value = 'Informe a data do lançamento.';
    return;
  }
  if (!entryAccountId.value) {
    inlineError.value = 'Selecione uma conta.';
    return;
  }
  if (!description) {
    inlineError.value = 'Informe uma descrição para salvar.';
    entryDescInput.value?.focus();
    return;
  }
  if (amountCents === null || amountCents === 0) {
    inlineError.value = 'Informe um valor diferente de zero (ex: -150,00 ou +5500,00).';
    return;
  }
  if (installmentCount === null) {
    inlineError.value = 'Use 1 para à vista ou algo como 3x para parcelar.';
    return;
  }

  inlineSaving.value = true;
  try {
    await store.createLedgerEntry({
      accountId: entryAccountId.value,
      amountCents,
      description,
      categoryId: entryCategoryId.value || null,
      occurredAt: entryDate.value,
      installmentCount,
    });
    resetInlineEntry();
    await nextTick();
    entryDescInput.value?.focus();
  } catch (err) {
    inlineError.value = (err as Error).message;
  } finally {
    inlineSaving.value = false;
  }
}

async function withRowBusy(entryId: string, action: () => Promise<unknown>, onError?: () => void) {
  if (busyIds.value.includes(entryId)) return;
  actionError.value = null;
  busyIds.value = [...busyIds.value, entryId];
  try {
    await action();
  } catch (err) {
    actionError.value = (err as Error).message;
    onError?.();
  } finally {
    busyIds.value = busyIds.value.filter((id) => id !== entryId);
  }
}

async function onRowDescriptionChange(entry: LedgerEntry, event: Event) {
  const input = event.target as HTMLInputElement;
  const value = input.value.trim();
  if (!value) {
    actionError.value = 'A descrição não pode ficar vazia.';
    input.value = entry.description;
    return;
  }
  if (value === entry.description) return;
  await withRowBusy(
    entry.id,
    () => store.updateLedgerEntry(entry.id, { description: value }),
    () => {
      input.value = entry.description;
    }
  );
}

async function onRowCategoryChange(entry: LedgerEntry, event: Event) {
  const select = event.target as HTMLSelectElement;
  const value = select.value || null;
  if (value === entry.categoryId) return;
  await withRowBusy(
    entry.id,
    () => store.updateLedgerEntry(entry.id, { categoryId: value }),
    () => {
      select.value = entry.categoryId ?? '';
    }
  );
}

async function onRowAmountChange(entry: LedgerEntry, event: Event) {
  const input = event.target as HTMLInputElement;
  const cents = parseCentsInput(input.value);
  if (cents === null || cents === 0) {
    actionError.value = 'Informe um valor válido e diferente de zero.';
    input.value = centsToInputString(entry.amountCents);
    return;
  }
  if (cents === entry.amountCents) return;
  await withRowBusy(
    entry.id,
    () => store.updateLedgerEntry(entry.id, { amountCents: cents }),
    () => {
      input.value = centsToInputString(entry.amountCents);
    }
  );
}

async function toggleStatus(entry: LedgerEntry) {
  const status = entry.status === 'CLEARED' ? 'PENDING' : 'CLEARED';
  await withRowBusy(entry.id, () => store.updateLedgerEntry(entry.id, { status }));
}

async function voidEntry(entry: LedgerEntry) {
  const extra = entry.transferGroupId ? ' As duas pernas da transferência serão anuladas.' : '';
  if (!window.confirm(`Anular "${entry.description}"?${extra} O registro permanecerá no histórico como anulado.`)) {
    return;
  }
  await withRowBusy(entry.id, () => store.voidLedgerEntry(entry.id));
}

function toggleGroup(planId: string) {
  if (expandedPlanIds.value.includes(planId)) {
    expandedPlanIds.value = expandedPlanIds.value.filter((id) => id !== planId);
  } else {
    expandedPlanIds.value = [...expandedPlanIds.value, planId];
  }
}

function openImportDialog() {
  importMessage.value = null;
  importDialogOpen.value = true;
}

function onStatementImported(result: ImportCommitResult) {
  const skipped =
    result.skippedDuplicateCount > 0
      ? ` ${result.skippedDuplicateCount} duplicado(s) ignorado(s).`
      : '';
  importMessage.value = `${result.importedCount} lançamento(s) importado(s) com sucesso.${skipped}`;
}
</script>

<template>
  <div class="flex flex-col gap-section">
    <header
      class="flex flex-wrap items-center justify-between gap-gutter-lg pb-gutter-lg border-b border-light-outline-variant dark:border-dark-outline-variant"
    >
      <div class="flex flex-col gap-gutter-xs">
        <h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
          Livro-Razão
        </h1>
        <p class="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Registre compras em segundos, edite células inline e acompanhe cada centavo do seu saldo.
        </p>
      </div>
      <div class="flex items-center gap-gutter-sm font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        <Layers class="w-4 h-4" />
        <span>{{ store.ledgerEntries.length }} lançamentos • {{ periodLabel }}</span>
      </div>
    </header>

    <div
      v-if="actionError || (store.error && !inlineError)"
      role="alert"
      class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
    >
      {{ actionError || store.error }}
    </div>
    <div
      v-if="importMessage"
      role="status"
      class="px-gutter-md py-gutter-sm rounded border border-light-primary dark:border-dark-primary bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-body text-body-sm"
    >
      {{ importMessage }}
    </div>

    <!-- Filtros e ações -->
    <section aria-label="Filtros do livro-razão" class="flex flex-wrap items-center justify-between gap-gutter-md">
      <div class="flex flex-wrap items-center gap-gutter-sm">
        <div class="relative">
          <label for="filter-month" class="sr-only">Mês</label>
          <select
            id="filter-month"
            :value="store.ledgerFilters.month"
            class="h-9 pl-gutter-md pr-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-label text-label-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
            @change="setMonth"
          >
            <option value="">Todos os meses</option>
            <option v-for="month in monthOptions" :key="month" :value="month">
              {{ monthLabel(month) }}
            </option>
          </select>
        </div>

        <div class="relative">
          <label for="filter-account" class="sr-only">Filtro de conta</label>
          <select
            id="filter-account"
            :value="store.ledgerFilters.accountId"
            class="h-9 pl-gutter-md pr-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-label text-label-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
            @change="setAccountFilter"
          >
            <option value="">Todas as Contas</option>
            <option v-for="account in store.accounts" :key="account.id" :value="account.id">
              {{ account.name }}
            </option>
          </select>
        </div>

        <div class="relative">
          <label for="filter-category" class="sr-only">Filtro de categoria</label>
          <select
            id="filter-category"
            :value="store.ledgerFilters.categoryId"
            class="h-9 pl-gutter-md pr-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-label text-label-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
            @change="setCategoryFilter"
          >
            <option value="">Todas as Categorias</option>
            <option v-for="category in store.categories" :key="category.id" :value="category.id">
              {{ category.name }}
            </option>
          </select>
        </div>

        <div class="relative flex items-center">
          <Search
            class="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant absolute left-gutter-sm pointer-events-none"
          />
          <label for="filter-search" class="sr-only">Buscar transações</label>
          <input
            id="filter-search"
            v-model="searchInput"
            type="search"
            placeholder="Buscar descrição..."
            class="h-9 w-56 pl-8 pr-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant font-body text-body-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
            @input="onSearchInput"
          />
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-gutter-sm">
        <div
          role="group"
          aria-label="Modo de visualização"
          class="inline-flex h-9 p-0.5 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
        >
          <button
            type="button"
            class="px-gutter-sm rounded-sm font-label text-label-sm transition-colors"
            :class="
              !isGrouped
                ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            "
            :aria-pressed="!isGrouped"
            @click="setView(false)"
          >
            Mensal
          </button>
          <button
            type="button"
            class="px-gutter-sm rounded-sm font-label text-label-sm transition-colors"
            :class="
              isGrouped
                ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            "
            :aria-pressed="isGrouped"
            @click="setView(true)"
          >
            Parcelamentos Agrupados
          </button>
        </div>
        <UiButton size="sm" variant="secondary" @click="openImportDialog">
          <Upload class="w-3.5 h-3.5" />
          <span>Importar Extrato</span>
        </UiButton>
        <UiButton variant="primary" @click="advancedOpen = true">
          <Plus class="w-4 h-4" />
          <span>Avançado / Parcelamento</span>
        </UiButton>
      </div>
    </section>

    <!-- Planilha -->
    <section
      aria-label="Planilha de transações"
      class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container overflow-clip flex flex-col"
    >
      <div
        class="px-gutter-md py-gutter-xs border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex flex-wrap items-center justify-between gap-gutter-sm"
      >
        <p class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Digite valor negativo para saídas e positivo para entradas. Use
          <kbd class="font-mono text-mono-sm">Tab</kbd> para avançar e
          <kbd class="font-mono text-mono-sm">Enter</kbd> para salvar.
        </p>
        <p
          v-if="entrySuggestion"
          role="status"
          class="font-mono text-mono-sm text-light-primary dark:text-dark-primary"
        >
          Sugestão: {{ entrySuggestion.categoryName }} •
          {{ entrySuggestion.source === 'RULE' ? 'regra aprendida' : 'ML local' }}
          ({{ Math.round(entrySuggestion.confidence * 100) }}%)
        </p>
      </div>

      <div
        v-if="inlineError"
        role="alert"
        class="px-gutter-md py-gutter-sm border-b border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
      >
        {{ inlineError }}
      </div>

      <div
        class="sticky top-14 z-10 overflow-x-auto bg-light-surface-container dark:bg-dark-surface-container border-b border-light-outline-variant dark:border-dark-outline-variant shadow-sm"
      >
        <table class="w-full min-w-[1040px] border-collapse text-left">
          <thead>
            <tr
              class="border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
            >
              <th scope="col" class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider w-32">Data</th>
              <th scope="col" class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider w-48">Conta</th>
              <th scope="col" class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider">Descrição</th>
              <th scope="col" class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider w-44">Categoria</th>
              <th scope="col" class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider w-24">Parcela</th>
              <th scope="col" class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider text-right w-36">Valor ({{ currency }})</th>
              <th scope="col" class="px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider w-40">Status</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
            <!-- Linha ativa fixa -->
            <tr class="bg-light-surface-container-low dark:bg-dark-surface-container-low ring-1 ring-inset ring-light-primary dark:ring-dark-primary">
              <td class="p-0 border-r border-light-outline-variant dark:border-dark-outline-variant">
                <input
                  v-model="entryDate"
                  type="date"
                  aria-label="Data do novo lançamento"
                  class="w-full h-9 px-gutter-sm bg-transparent border-0 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums focus:outline-none focus:ring-2 focus:ring-inset focus:ring-light-primary dark:focus:ring-dark-primary"
                  @keydown.enter.prevent="submitInline"
                />
              </td>
              <td class="p-0 border-r border-light-outline-variant dark:border-dark-outline-variant">
                <select
                  v-model="entryAccountId"
                  aria-label="Conta do novo lançamento"
                  :class="entryFieldClass()"
                  @keydown.enter.prevent="submitInline"
                >
                  <option value="" disabled>Conta...</option>
                  <option v-for="account in store.accounts" :key="account.id" :value="account.id">
                    {{ account.name }}
                  </option>
                </select>
              </td>
              <td class="p-0 border-r border-light-outline-variant dark:border-dark-outline-variant">
                <input
                  ref="entryDescInput"
                  v-model="entryDescription"
                  type="text"
                  placeholder="Tab para próximo, Enter para salvar..."
                  aria-label="Descrição do novo lançamento"
                  :class="entryFieldClass('font-label text-label-lg')"
                  @input="onDescriptionInput"
                  @keydown.enter.prevent="submitInline"
                />
              </td>
              <td class="p-0 border-r border-light-outline-variant dark:border-dark-outline-variant">
                <select
                  v-model="entryCategoryId"
                  aria-label="Categoria do novo lançamento"
                  :class="entryFieldClass()"
                  @change="onEntryCategoryChange"
                  @keydown.enter.prevent="submitInline"
                >
                  <option value="">Sem categoria</option>
                  <option v-for="category in store.categories" :key="category.id" :value="category.id">
                    {{ category.name }}
                  </option>
                </select>
              </td>
              <td class="p-0 border-r border-light-outline-variant dark:border-dark-outline-variant">
                <input
                  v-model="entryInstallment"
                  type="text"
                  placeholder="1 ou 3x"
                  aria-label="Parcelas do novo lançamento"
                  :class="entryFieldClass('font-mono text-mono-sm tabular-nums')"
                  @keydown.enter.prevent="submitInline"
                />
              </td>
              <td class="p-0 border-r border-light-outline-variant dark:border-dark-outline-variant">
                <input
                  v-model="entryAmount"
                  type="text"
                  inputmode="decimal"
                  placeholder="-R$ 0,00"
                  aria-label="Valor do novo lançamento"
                  :class="entryFieldClass('font-mono text-body-md text-right tabular-nums')"
                  @keydown.enter.prevent="submitInline"
                />
              </td>
              <td class="px-gutter-md py-1.5">
                <button
                  type="button"
                  class="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-light-primary dark:text-dark-primary hover:underline disabled:opacity-50"
                  :disabled="inlineSaving"
                  @click="submitInline"
                >
                  <LoaderCircle v-if="inlineSaving" class="w-3.5 h-3.5 animate-spin" />
                  <span>{{ inlineSaving ? 'Salvando…' : 'Enter ↵' }}</span>
                </button>
              </td>
            </tr>

          </tbody>
        </table>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full min-w-[1040px] border-collapse text-left">
          <tbody class="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
            <!-- Visão plana -->
            <template v-if="!isGrouped">
              <tr
                v-for="entry in store.ledgerEntries"
                :key="entry.id"
                class="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low transition-colors"
              >
                <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums whitespace-nowrap">
                  {{ formatDateBR(entry.occurredAt) }}
                </td>
                <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                  {{ entry.accountName }}
                </td>
                <td class="p-0 border-r border-light-outline-variant dark:border-dark-outline-variant">
                  <input
                    :value="entry.description"
                    type="text"
                    aria-label="Editar descrição"
                    class="w-full h-10 px-gutter-md bg-transparent border-0 font-label text-label-lg text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:ring-2 focus:ring-inset focus:ring-light-primary dark:focus:ring-dark-primary disabled:opacity-50"
                    :disabled="busyIds.includes(entry.id)"
                    @change="onRowDescriptionChange(entry, $event)"
                    @keydown.enter="($event.target as HTMLInputElement).blur()"
                  />
                </td>
                <td class="p-0 border-r border-light-outline-variant dark:border-dark-outline-variant">
                  <select
                    :value="entry.categoryId ?? ''"
                    aria-label="Editar categoria"
                    class="w-full h-10 px-gutter-sm bg-transparent border-0 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant focus:outline-none focus:ring-2 focus:ring-inset focus:ring-light-primary dark:focus:ring-dark-primary disabled:opacity-50"
                    :disabled="busyIds.includes(entry.id)"
                    @change="onRowCategoryChange(entry, $event)"
                  >
                    <option value="">Sem categoria</option>
                    <option v-for="category in store.categories" :key="category.id" :value="category.id">
                      {{ category.name }}
                    </option>
                  </select>
                </td>
                <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums whitespace-nowrap">
                  <template v-if="entry.installmentIndex && entry.installmentTotal">
                    {{ entry.installmentIndex }}/{{ entry.installmentTotal }}
                  </template>
                  <template v-else>—</template>
                </td>
                <td class="p-0 border-r border-light-outline-variant dark:border-dark-outline-variant">
                  <input
                    :value="centsToInputString(entry.amountCents)"
                    type="text"
                    inputmode="decimal"
                    aria-label="Editar valor"
                    class="w-full h-10 px-gutter-md bg-transparent border-0 font-mono text-label-lg text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-inset focus:ring-light-primary dark:focus:ring-dark-primary disabled:opacity-50"
                    :class="amountTextClass(entry.amountCents)"
                    :disabled="busyIds.includes(entry.id)"
                    @change="onRowAmountChange(entry, $event)"
                    @keydown.enter="($event.target as HTMLInputElement).blur()"
                  />
                </td>
                <td class="px-gutter-md py-1.5">
                  <div class="flex items-center justify-between gap-gutter-xs">
                    <button
                      type="button"
                      role="switch"
                      :aria-checked="entry.status === 'CLEARED'"
                      :aria-label="`Alternar status de ${entry.description}`"
                      :title="entry.status === 'CLEARED' ? 'Compensado — clique para marcar como pendente' : 'Pendente — clique para marcar como compensado'"
                      class="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-sm font-label text-label-sm transition-colors disabled:opacity-50"
                      :class="
                        entry.status === 'CLEARED'
                          ? 'bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container'
                          : 'bg-light-warning-container dark:bg-dark-warning-container text-light-on-warning-container dark:text-dark-on-warning-container'
                      "
                      :disabled="busyIds.includes(entry.id)"
                      @click="toggleStatus(entry)"
                    >
                      <CheckCircle2 v-if="entry.status === 'CLEARED'" class="w-3.5 h-3.5" />
                      <Clock3 v-else class="w-3.5 h-3.5" />
                      <span>{{ entry.status === 'CLEARED' ? 'Compensado' : 'Pendente' }}</span>
                    </button>
                    <button
                      type="button"
                      class="w-7 h-7 inline-flex items-center justify-center rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error hover:bg-light-error-container dark:hover:bg-dark-error-container transition-colors disabled:opacity-50"
                      :disabled="busyIds.includes(entry.id)"
                      :aria-label="`Anular lançamento ${entry.description}`"
                      title="Anular lançamento (soft-void)"
                      @click="voidEntry(entry)"
                    >
                      <LoaderCircle v-if="busyIds.includes(entry.id)" class="w-3.5 h-3.5 animate-spin" />
                      <Trash2 v-else class="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="store.ledgerEntries.length === 0">
                <td colspan="7" class="px-gutter-lg py-10 text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Nenhum lançamento encontrado para estes filtros. Use a linha acima para registrar o
                  primeiro.
                </td>
              </tr>
            </template>

            <!-- Resumo agrupado de parcelamentos -->
            <template v-else>
              <template v-for="group in store.installmentGroups" :key="group.planId">
                <tr
                  class="cursor-pointer bg-light-surface-container-low/60 dark:bg-dark-surface-container-low/60 hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors"
                  @click="toggleGroup(group.planId)"
                >
                  <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums whitespace-nowrap">
                    {{ formatDateBR(group.startDate) }}
                  </td>
                  <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                    {{ group.accountName }}
                  </td>
                  <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant">
                    <button
                      type="button"
                      class="inline-flex items-center gap-gutter-sm text-left font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
                      :aria-expanded="expandedPlanIds.includes(group.planId)"
                      @click.stop="toggleGroup(group.planId)"
                    >
                      <ChevronDown v-if="expandedPlanIds.includes(group.planId)" class="w-4 h-4 shrink-0" />
                      <ChevronRight v-else class="w-4 h-4 shrink-0" />
                      <span>{{ group.description }}</span>
                    </button>
                  </td>
                  <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {{ group.categoryName ?? 'Sem categoria' }}
                  </td>
                  <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums whitespace-nowrap">
                    {{ group.installmentCount }}x
                  </td>
                  <td
                    class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-mono text-label-lg text-right tabular-nums whitespace-nowrap"
                    :class="amountTextClass(group.totalAmountCents)"
                  >
                    {{ formatCents(group.totalAmountCents, currency) }}
                  </td>
                  <td class="px-gutter-md py-gutter-sm">
                    <UiBadge variant="status">Agrupado</UiBadge>
                  </td>
                </tr>
                <template v-if="expandedPlanIds.includes(group.planId)">
                  <tr
                    v-for="entry in group.entries"
                    :key="entry.id"
                    class="bg-light-surface-container-low/40 dark:bg-dark-surface-container-low/40"
                  >
                    <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums whitespace-nowrap">
                      {{ formatDateBR(entry.occurredAt) }}
                    </td>
                    <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {{ entry.accountName }}
                    </td>
                    <td class="px-gutter-md py-gutter-sm pl-10 border-r border-light-outline-variant dark:border-dark-outline-variant font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                      {{ entry.description }}
                    </td>
                    <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {{ entry.categoryName ?? 'Sem categoria' }}
                    </td>
                    <td class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums">
                      {{ entry.installmentIndex }}/{{ entry.installmentTotal }}
                    </td>
                    <td
                      class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-mono text-label-lg text-right tabular-nums whitespace-nowrap"
                      :class="amountTextClass(entry.amountCents)"
                    >
                      {{ formatCents(entry.amountCents, currency) }}
                    </td>
                    <td class="px-gutter-md py-gutter-sm">
                      <UiBadge :variant="entry.status === 'CLEARED' ? 'success' : 'warning'">
                        {{ entry.status === 'CLEARED' ? 'Compensado' : 'Pendente' }}
                      </UiBadge>
                    </td>
                  </tr>
                </template>
              </template>
              <tr v-if="store.installmentGroups.length === 0">
                <td colspan="7" class="px-gutter-lg py-10 text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Nenhum parcelamento encontrado para estes filtros. Compras parceladas aparecem aqui
                  agrupadas por plano.
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <footer
        class="px-gutter-md py-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex flex-wrap items-center justify-between gap-gutter-md"
      >
        <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
          {{ store.ledgerEntries.length }} lançamento{{ store.ledgerEntries.length === 1 ? '' : 's' }} exibido{{ store.ledgerEntries.length === 1 ? '' : 's' }} • {{ periodLabel }}
        </span>
        <div class="flex flex-wrap items-center gap-gutter-lg">
          <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
            Entradas:
            <strong class="font-semibold text-light-primary dark:text-dark-primary">
              {{ formatSigned(store.ledgerTotals.incomeCents) }}
            </strong>
          </span>
          <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
            Saídas:
            <strong class="font-semibold text-light-error dark:text-dark-error">
              {{ formatCents(store.ledgerTotals.expenseCents, currency) }}
            </strong>
          </span>
          <span class="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums">
            Líquido:
            <strong
              class="font-semibold"
              :class="
                store.ledgerTotals.netCents < 0
                  ? 'text-light-error dark:text-dark-error'
                  : 'text-light-primary dark:text-dark-primary'
              "
            >
              {{ formatSigned(store.ledgerTotals.netCents) }}
            </strong>
          </span>
        </div>
      </footer>
    </section>

    <AdvancedEntryDialog :open="advancedOpen" @close="advancedOpen = false" />
    <ImportStatementDialog
      :open="importDialogOpen"
      @close="importDialogOpen = false"
      @imported="onStatementImported"
    />
  </div>
</template>
