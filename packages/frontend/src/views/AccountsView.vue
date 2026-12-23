<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Landmark,
  CreditCard,
  TrendingUp,
  PiggyBank,
  Banknote,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Share2,
  Pencil,
  Archive,
} from 'lucide-vue-next';
import UiBadge from '@/components/ui/UiBadge.vue';
import UiButton from '@/components/ui/UiButton.vue';
import AccountFormDialog from '@/components/accounts/AccountFormDialog.vue';
import ReconcilePanel from '@/components/accounts/ReconcilePanel.vue';
import type { Account } from '@/lib/api';
import { formatCents } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();

const dialogOpen = ref(false);
const editingAccount = ref<Account | null>(null);
const expandedReconcileId = ref<string | null>(null);

const currency = computed(() => store.activeWorkspace?.currency ?? 'BRL');

const checkingAndCash = computed(() =>
  store.accounts.filter(
    (a) => a.type === 'CHECKING' || a.type === 'SAVINGS' || a.type === 'CASH'
  )
);
const creditCards = computed(() => store.accounts.filter((a) => a.type === 'CREDIT_CARD'));
const investments = computed(() => store.accounts.filter((a) => a.type === 'INVESTMENT'));

const checkingTotalCents = computed(() =>
  checkingAndCash.value.reduce((sum, a) => sum + a.currentBalanceCents, 0)
);
const cardsDebtCents = computed(() =>
  creditCards.value.reduce((sum, a) => sum + a.currentBalanceCents, 0)
);
const investmentsTotalCents = computed(() =>
  investments.value.reduce((sum, a) => sum + a.currentBalanceCents, 0)
);

function accountDiff(acc: Account) {
  if (acc.lastCheckedCents === null) return 0;
  return acc.lastCheckedCents - acc.currentBalanceCents;
}

function cardUtilizationPct(acc: Account): number {
  if (!acc.creditLimitCents || acc.creditLimitCents <= 0) return 0;
  const used = acc.currentBalanceCents < 0 ? Math.abs(acc.currentBalanceCents) : 0;
  return Math.min(100, Math.round((used / acc.creditLimitCents) * 100));
}

function cardAvailableCents(acc: Account): number {
  if (!acc.creditLimitCents) return 0;
  const used = acc.currentBalanceCents < 0 ? Math.abs(acc.currentBalanceCents) : 0;
  return Math.max(0, acc.creditLimitCents - used);
}

function openCreate() {
  editingAccount.value = null;
  dialogOpen.value = true;
}

function openEdit(acc: Account) {
  editingAccount.value = acc;
  dialogOpen.value = true;
}

function toggleReconcile(accId: string) {
  expandedReconcileId.value = expandedReconcileId.value === accId ? null : accId;
}

async function handleArchive(acc: Account) {
  if (!window.confirm(`Arquivar a conta "${acc.name}"? O histórico no razão será preservado.`)) {
    return;
  }
  await store.archiveAccount(acc.id);
}

function iconFor(type: Account['type']) {
  if (type === 'SAVINGS') return PiggyBank;
  if (type === 'CASH') return Banknote;
  if (type === 'CREDIT_CARD') return CreditCard;
  if (type === 'INVESTMENT') return TrendingUp;
  return Landmark;
}
</script>

<template>
  <div class="flex flex-col gap-section">
    <!-- Page Header -->
    <div
      class="flex flex-wrap items-center justify-between gap-gutter-lg pb-gutter-lg border-b border-light-outline-variant dark:border-dark-outline-variant"
    >
      <div class="flex flex-col gap-gutter-xs">
        <h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
          Contas
        </h1>
        <p
          class="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Concilie extratos bancários com seu livro-razão e gerencie delegações entre espaços.
        </p>
      </div>
      <UiButton variant="success" @click="openCreate">
        <Plus class="w-4 h-4" />
        <span>Nova Conta</span>
      </UiButton>
    </div>

    <!-- Group 1: Checking, Savings & Cash -->
    <section aria-labelledby="checking-heading" class="flex flex-col gap-gutter-md">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-gutter-sm">
          <h2
            id="checking-heading"
            class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface"
          >
            Conta Corrente, Caixinhas e Dinheiro
          </h2>
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            {{ checkingAndCash.length }} contas
          </span>
        </div>
        <span class="font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
          Total: {{ formatCents(checkingTotalCents, currency) }}
        </span>
      </div>

      <div class="flex flex-col gap-gutter-md">
        <article
          v-for="acc in checkingAndCash"
          :key="acc.id"
          class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container overflow-hidden"
        >
          <div class="p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-lg">
            <div class="flex items-center gap-gutter-md min-w-0">
              <div
                class="w-9 h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-center shrink-0"
              >
                <component
                  :is="iconFor(acc.type)"
                  class="w-4 h-4 text-light-on-surface dark:text-dark-on-surface"
                />
              </div>
              <div class="flex flex-col gap-0.5 min-w-0">
                <div class="flex items-center gap-gutter-sm flex-wrap">
                  <h3 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {{ acc.name }}
                  </h3>
                  <span
                    class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  >
                    ({{ acc.ownerName }})
                  </span>
                  <UiBadge v-if="acc.isDelegated" variant="status">
                    <Share2 class="w-3 h-3" />
                    <span>Delegado para este espaço</span>
                  </UiBadge>
                  <UiBadge
                    v-for="del in acc.delegations"
                    v-else
                    :key="del.targetWorkspaceId"
                    variant="status"
                  >
                    <Share2 class="w-3 h-3" />
                    <span>Delegado para: {{ del.targetWorkspaceName }}</span>
                  </UiBadge>
                  <UiBadge v-if="accountDiff(acc) !== 0" variant="warning">
                    <AlertTriangle class="w-3.5 h-3.5" />
                    <span>Dif: {{ formatCents(accountDiff(acc), acc.currency) }}</span>
                  </UiBadge>
                  <UiBadge v-else variant="success">
                    <CheckCircle2 class="w-3.5 h-3.5" />
                    <span>Conciliado</span>
                  </UiBadge>
                </div>
                <p
                  class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  {{ acc.institution }} • {{ acc.type }}
                </p>
              </div>
            </div>

            <div class="flex items-center gap-gutter-md">
              <div class="flex flex-col items-end">
                <span
                  class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Saldo Esperado no Razão
                </span>
                <span
                  class="font-headline text-headline-md tabular-nums"
                  :class="
                    acc.currentBalanceCents < 0
                      ? 'text-light-error dark:text-dark-error'
                      : 'text-light-primary dark:text-dark-primary'
                  "
                >
                  {{ formatCents(acc.currentBalanceCents, acc.currency) }}
                </span>
              </div>

              <div class="flex items-center gap-1">
                <UiButton size="sm" variant="secondary" @click="toggleReconcile(acc.id)">
                  Conferir Saldo
                </UiButton>
                <UiButton
                  v-if="!acc.isDelegated"
                  size="icon"
                  variant="ghost"
                  aria-label="Editar conta"
                  @click="openEdit(acc)"
                >
                  <Pencil class="w-4 h-4" />
                </UiButton>
                <UiButton
                  v-if="!acc.isDelegated"
                  size="icon"
                  variant="ghost"
                  aria-label="Arquivar conta"
                  @click="handleArchive(acc)"
                >
                  <Archive class="w-4 h-4" />
                </UiButton>
              </div>
            </div>
          </div>

          <ReconcilePanel
            v-if="expandedReconcileId === acc.id"
            :account="acc"
            @done="expandedReconcileId = null"
          />
        </article>
      </div>
    </section>

    <!-- Group 2: Credit Cards -->
    <section aria-labelledby="cards-heading" class="flex flex-col gap-gutter-md">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-gutter-sm">
          <h2
            id="cards-heading"
            class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface"
          >
            Cartões de Crédito
          </h2>
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            {{ creditCards.length }} cartões ativos
          </span>
        </div>
        <span class="font-mono text-mono-sm text-light-error dark:text-dark-error tabular-nums">
          Dívida Total: {{ formatCents(cardsDebtCents, currency) }}
        </span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg items-stretch">
        <article
          v-for="acc in creditCards"
          :key="acc.id"
          class="h-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container overflow-hidden flex flex-col justify-between"
        >
          <div class="p-gutter-lg flex flex-col gap-gutter-lg">
            <div class="flex items-start justify-between gap-gutter-md">
              <div class="flex items-center gap-gutter-md min-w-0">
                <div
                  class="w-9 h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-center shrink-0"
                >
                  <CreditCard class="w-4 h-4 text-light-error dark:text-dark-error" />
                </div>
                <div class="flex flex-col gap-0.5 min-w-0">
                  <div class="flex items-center gap-gutter-sm flex-wrap">
                    <h3 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                      {{ acc.name }}
                    </h3>
                    <span
                      class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      ({{ acc.ownerName }})
                    </span>
                  </div>
                  <p
                    class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
                  >
                    Fechamento dia {{ acc.closingDay ?? '—' }} • Vencimento dia {{ acc.dueDay ?? '—' }}
                  </p>
                </div>
              </div>

              <div class="flex flex-col items-end shrink-0">
                <span
                  class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Fatura Aberta
                </span>
                <span class="font-headline text-headline-md text-light-error dark:text-dark-error tabular-nums">
                  {{ formatCents(acc.currentBalanceCents, acc.currency) }}
                </span>
              </div>
            </div>

            <div v-if="acc.creditLimitCents" class="flex flex-col gap-gutter-sm">
              <div class="flex items-baseline justify-between gap-gutter-sm">
                <span
                  class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Limite Utilizado
                </span>
                <span class="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums">
                  {{ formatCents(Math.abs(acc.currentBalanceCents), acc.currency) }} /
                  {{ formatCents(acc.creditLimitCents, acc.currency) }} ({{ cardUtilizationPct(acc) }}%)
                </span>
              </div>
              <div
                class="w-full h-2 rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high overflow-hidden"
              >
                <div
                  class="h-full rounded-full bg-light-error dark:bg-dark-error"
                  :style="{ width: `${cardUtilizationPct(acc)}%` }"
                />
              </div>
            </div>

            <footer
              class="pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-gutter-sm"
            >
              <UiBadge v-if="accountDiff(acc) !== 0" variant="warning">
                <AlertTriangle class="w-3.5 h-3.5" />
                <span>Dif: {{ formatCents(accountDiff(acc), acc.currency) }}</span>
              </UiBadge>
              <UiBadge v-else variant="success">
                <CheckCircle2 class="w-3.5 h-3.5" />
                <span>Conciliado</span>
              </UiBadge>

              <div class="flex items-center gap-gutter-sm">
                <span
                  v-if="acc.creditLimitCents"
                  class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
                >
                  Disponível: {{ formatCents(cardAvailableCents(acc), acc.currency) }}
                </span>
                <UiButton size="sm" variant="secondary" @click="toggleReconcile(acc.id)">
                  Conferir
                </UiButton>
                <UiButton
                  v-if="!acc.isDelegated"
                  size="icon"
                  variant="ghost"
                  aria-label="Editar cartão"
                  @click="openEdit(acc)"
                >
                  <Pencil class="w-4 h-4" />
                </UiButton>
              </div>
            </footer>
          </div>

          <ReconcilePanel
            v-if="expandedReconcileId === acc.id"
            :account="acc"
            @done="expandedReconcileId = null"
          />
        </article>
      </div>
    </section>

    <!-- Group 3: Investments -->
    <section aria-labelledby="investments-heading" class="flex flex-col gap-gutter-md">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-gutter-sm">
          <h2
            id="investments-heading"
            class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface"
          >
            Investimentos
          </h2>
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            {{ investments.length }} corretoras
          </span>
        </div>
        <span class="font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
          Total: {{ formatCents(investmentsTotalCents, currency) }}
        </span>
      </div>

      <div class="flex flex-col gap-gutter-md">
        <article
          v-for="acc in investments"
          :key="acc.id"
          class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container overflow-hidden"
        >
          <div class="p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-lg">
            <div class="flex items-center gap-gutter-md min-w-0">
              <div
                class="w-9 h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-center shrink-0"
              >
                <TrendingUp class="w-4 h-4 text-light-primary dark:text-dark-primary" />
              </div>
              <div class="flex flex-col gap-0.5 min-w-0">
                <div class="flex items-center gap-gutter-sm flex-wrap">
                  <h3 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {{ acc.name }}
                  </h3>
                  <span
                    class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  >
                    ({{ acc.ownerName }})
                  </span>
                  <UiBadge v-if="accountDiff(acc) !== 0" variant="warning">
                    <AlertTriangle class="w-3.5 h-3.5" />
                    <span>Dif: {{ formatCents(accountDiff(acc), acc.currency) }}</span>
                  </UiBadge>
                  <UiBadge v-else variant="success">
                    <CheckCircle2 class="w-3.5 h-3.5" />
                    <span>Conciliado</span>
                  </UiBadge>
                </div>
                <p
                  class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  {{ acc.institution }} • Corretora
                </p>
              </div>
            </div>

            <div class="flex items-center gap-gutter-md">
              <div class="flex flex-col items-end">
                <span
                  class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Saldo Esperado no Razão
                </span>
                <span
                  class="font-headline text-headline-md text-light-primary dark:text-dark-primary tabular-nums"
                >
                  {{ formatCents(acc.currentBalanceCents, acc.currency) }}
                </span>
              </div>
              <UiButton size="sm" variant="secondary" @click="toggleReconcile(acc.id)">
                Conferir Saldo
              </UiButton>
              <UiButton
                v-if="!acc.isDelegated"
                size="icon"
                variant="ghost"
                aria-label="Editar corretora"
                @click="openEdit(acc)"
              >
                <Pencil class="w-4 h-4" />
              </UiButton>
            </div>
          </div>

          <ReconcilePanel
            v-if="expandedReconcileId === acc.id"
            :account="acc"
            @done="expandedReconcileId = null"
          />
        </article>
      </div>
    </section>

    <AccountFormDialog
      :open="dialogOpen"
      :account="editingAccount"
      @close="dialogOpen = false"
    />
  </div>
</template>
