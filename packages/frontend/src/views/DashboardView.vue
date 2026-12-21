<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import {
  Wallet,
  Banknote,
  CreditCard,
  TrendingUp,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
} from 'lucide-vue-next';
import UiBadge from '@/components/ui/UiBadge.vue';
import { formatCents } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();

const currency = computed(() => store.activeWorkspace?.currency ?? 'BRL');
const liquidCount = computed(
  () =>
    store.accounts.filter(
      (a) => a.type === 'CHECKING' || a.type === 'SAVINGS' || a.type === 'CASH'
    ).length
);

const totalEnvelopesCents = computed(() =>
  store.envelopes.reduce((acc, env) => acc + env.balanceCents, 0)
);

function accountDiff(acc: { currentBalanceCents: number; lastCheckedCents: number | null }) {
  if (acc.lastCheckedCents === null) return 0;
  return acc.lastCheckedCents - acc.currentBalanceCents;
}

function envelopeProgress(balanceCents: number, targetCents: number | null): number {
  if (!targetCents || targetCents <= 0) return 100;
  return Math.min(100, Math.round((balanceCents / targetCents) * 100));
}
</script>

<template>
  <div class="flex flex-col gap-section">
    <!-- Section 1: 4 Compact KPI Cards -->
    <section
      aria-label="Indicadores Financeiros"
      class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-lg items-stretch"
    >
      <article
        class="h-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col justify-between gap-gutter-sm"
      >
        <header class="flex items-center justify-between gap-gutter-sm">
          <h2
            class="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Patrimônio Líquido
          </h2>
          <Wallet class="w-4 h-4 text-light-primary dark:text-dark-primary" />
        </header>
        <div class="flex flex-col gap-gutter-xs">
          <p
            class="font-headline text-headline-lg text-light-primary dark:text-dark-primary tabular-nums whitespace-nowrap"
          >
            {{ formatCents(store.summary.netWorthCents, currency) }}
          </p>
          <span
            class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
          >
            {{ store.accounts.length }} contas no espaço
          </span>
        </div>
      </article>

      <article
        class="h-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col justify-between gap-gutter-sm"
      >
        <header class="flex items-center justify-between gap-gutter-sm">
          <h2
            class="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Caixa Líquido
          </h2>
          <Banknote class="w-4 h-4 text-light-primary dark:text-dark-primary" />
        </header>
        <div class="flex flex-col gap-gutter-xs">
          <p
            class="font-headline text-headline-lg text-light-primary dark:text-dark-primary tabular-nums whitespace-nowrap"
          >
            {{ formatCents(store.summary.liquidCashCents, currency) }}
          </p>
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Em {{ liquidCount }} contas líquidas
          </span>
        </div>
      </article>

      <article
        class="h-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col justify-between gap-gutter-sm"
      >
        <header class="flex items-center justify-between gap-gutter-sm">
          <h2
            class="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Dívida do Cartão
          </h2>
          <CreditCard class="w-4 h-4 text-light-error dark:text-dark-error" />
        </header>
        <div class="flex flex-col gap-gutter-xs">
          <p
            class="font-headline text-headline-lg text-light-error dark:text-dark-error tabular-nums whitespace-nowrap"
          >
            {{ formatCents(store.summary.creditDebtCents, currency) }}
          </p>
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Faturas abertas
          </span>
        </div>
      </article>

      <article
        class="h-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col justify-between gap-gutter-sm"
      >
        <header class="flex items-center justify-between gap-gutter-sm">
          <h2
            class="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Investimentos
          </h2>
          <TrendingUp class="w-4 h-4 text-light-primary dark:text-dark-primary" />
        </header>
        <div class="flex flex-col gap-gutter-xs">
          <p
            class="font-headline text-headline-lg text-light-primary dark:text-dark-primary tabular-nums whitespace-nowrap"
          >
            {{ formatCents(store.summary.investmentsCents, currency) }}
          </p>
          <span
            class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
          >
            Ativos alocados
          </span>
        </div>
      </article>
    </section>

    <!-- Section 2: Runway Preview Banner (M3 link) -->
    <section aria-labelledby="prediction-heading">
      <article
        class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-lg"
      >
        <div class="flex items-center gap-gutter-lg min-w-0">
          <div
            class="w-10 h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-center shrink-0"
          >
            <TrendingUp class="w-5 h-5 text-light-primary dark:text-dark-primary" />
          </div>
          <div class="flex flex-col gap-0.5 min-w-0">
            <div class="flex items-center gap-gutter-sm flex-wrap">
              <h2
                id="prediction-heading"
                class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface"
              >
                Previsão de Caixa e Autonomia
              </h2>
              <UiBadge variant="status">Marco 3</UiBadge>
            </div>
            <p
              class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
            >
              Saldo base disponível: {{ formatCents(store.summary.liquidCashCents, currency) }} •
              Simule meses até o vermelho e cenários "e se".
            </p>
          </div>
        </div>

        <RouterLink
          to="/projection"
          class="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-label text-label-md transition-colors duration-state-change ease-state-change hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high"
        >
          <span>Abrir Simulador</span>
          <ArrowRight class="w-4 h-4" />
        </RouterLink>
      </article>
    </section>

    <!-- Section 3: Accounts & Balance Check Cards -->
    <section aria-labelledby="accounts-heading" class="flex flex-col gap-gutter-md">
      <div class="flex items-center justify-between gap-gutter-md">
        <div class="flex items-center gap-gutter-sm">
          <h2
            id="accounts-heading"
            class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface"
          >
            Contas e Conferência de Saldo
          </h2>
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            {{ store.accounts.length }} livros ativos
          </span>
        </div>

        <RouterLink
          to="/accounts"
          class="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-label text-label-md hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high"
        >
          <CheckCircle2 class="w-4 h-4" />
          <span>Gerenciar / Conciliar</span>
        </RouterLink>
      </div>

      <div
        v-if="store.accounts.length === 0"
        class="rounded-md border border-dashed border-light-outline-variant dark:border-dark-outline-variant p-gutter-xl text-center"
      >
        <p class="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Nenhuma conta ativa neste espaço.
          <RouterLink to="/accounts" class="text-light-primary dark:text-dark-primary hover:underline">
            Criar primeira conta
          </RouterLink>
        </p>
      </div>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-gutter-lg items-stretch">
        <article
          v-for="acc in store.accounts"
          :key="acc.id"
          class="h-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col justify-between gap-gutter-md"
        >
          <header class="flex items-start justify-between gap-gutter-sm">
            <div class="flex flex-col gap-0.5 min-w-0">
              <div class="flex items-center gap-gutter-sm flex-wrap">
                <h3 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  {{ acc.name }}
                </h3>
                <UiBadge v-if="acc.isDelegated" variant="status">Compartilhado</UiBadge>
              </div>
              <p
                class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                {{ acc.institution }} • {{ acc.ownerName }}
              </p>
            </div>
          </header>

          <div>
            <p
              class="font-headline text-headline-md tabular-nums"
              :class="
                acc.currentBalanceCents < 0
                  ? 'text-light-error dark:text-dark-error'
                  : 'text-light-primary dark:text-dark-primary'
              "
            >
              {{ formatCents(acc.currentBalanceCents, acc.currency) }}
            </p>
          </div>

          <footer
            class="pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-gutter-sm"
          >
            <UiBadge v-if="accountDiff(acc) === 0" variant="success">
              <CheckCircle2 class="w-3.5 h-3.5" />
              <span>Conciliado</span>
            </UiBadge>
            <UiBadge v-else variant="warning">
              <AlertTriangle class="w-3.5 h-3.5" />
              <span>Dif: {{ formatCents(accountDiff(acc), acc.currency) }}</span>
            </UiBadge>

            <RouterLink
              to="/accounts"
              class="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface hover:underline"
            >
              Verificar
            </RouterLink>
          </footer>
        </article>
      </div>
    </section>

    <!-- Section 4: Bottom Split (Virtual Envelopes | Recent Audit Entries) -->
    <section
      aria-label="Envelopes e Atividade Recente"
      class="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch"
    >
      <article
        class="lg:col-span-5 h-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col justify-between gap-gutter-lg"
      >
        <header
          class="flex items-center justify-between pb-gutter-md border-b border-light-outline-variant dark:border-dark-outline-variant"
        >
          <div>
            <h2 class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface">
              Envelopes Virtuais e Metas
            </h2>
            <p
              class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              Alocado dentro das suas contas reais
            </p>
          </div>
          <RouterLink
            to="/envelopes"
            class="font-label text-label-md text-light-primary dark:text-dark-primary hover:underline"
          >
            Gerenciar
          </RouterLink>
        </header>

        <div class="flex flex-col gap-gutter-lg flex-1 justify-center">
          <div
            v-if="store.envelopes.length === 0"
            class="py-6 text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Nenhum envelope criado neste espaço.
          </div>

          <div v-for="env in store.envelopes" :key="env.id" class="flex flex-col gap-gutter-sm">
            <div class="flex items-baseline justify-between gap-gutter-sm">
              <span class="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                {{ env.name }}
              </span>
              <span
                class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
              >
                <strong class="font-semibold text-light-primary dark:text-dark-primary">
                  {{ formatCents(env.balanceCents, currency) }}
                </strong>
                <template v-if="env.targetAmountCents">
                  / {{ formatCents(env.targetAmountCents, currency) }}
                </template>
              </span>
            </div>
            <div
              class="w-full h-2 rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high overflow-hidden"
            >
              <div
                class="h-full rounded-full bg-light-primary dark:bg-dark-primary transition-all"
                :style="{ width: `${envelopeProgress(env.balanceCents, env.targetAmountCents)}%` }"
                role="progressbar"
                :aria-valuenow="envelopeProgress(env.balanceCents, env.targetAmountCents)"
                aria-valuemin="0"
                aria-valuemax="100"
              />
            </div>
            <div class="flex items-center justify-between">
              <span
                class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                {{ env.accountName }}
              </span>
              <span class="font-mono text-mono-sm text-light-primary dark:text-dark-primary tabular-nums">
                {{ envelopeProgress(env.balanceCents, env.targetAmountCents) }}%
              </span>
            </div>
          </div>
        </div>

        <footer
          class="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between"
        >
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Total reservado
          </span>
          <span class="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums">
            {{ formatCents(totalEnvelopesCents, currency) }}
          </span>
        </footer>
      </article>

      <!-- Recent Audit / Ledger Activity -->
      <article
        class="lg:col-span-7 h-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col gap-gutter-md"
      >
        <header
          class="flex items-center justify-between pb-gutter-md border-b border-light-outline-variant dark:border-dark-outline-variant"
        >
          <div>
            <h2 class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface">
              Registros Imutáveis do Razão
            </h2>
            <p
              class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              Saldos de abertura e ajustes de conciliação
            </p>
          </div>
          <RouterLink
            to="/ledger"
            class="font-label text-label-md text-light-primary dark:text-dark-primary hover:underline"
          >
            Abrir Livro-Razão
          </RouterLink>
        </header>

        <div class="divide-y divide-light-outline-variant dark:divide-dark-outline-variant flex-1">
          <div
            v-if="store.ledgerEntries.length === 0"
            class="py-6 text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Sem movimentações registradas neste espaço.
          </div>

          <div
            v-for="entry in store.ledgerEntries"
            :key="entry.id"
            class="py-gutter-md flex items-center justify-between gap-gutter-md"
          >
            <div class="flex flex-col min-w-0">
              <div class="flex items-center gap-gutter-sm">
                <span class="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface truncate">
                  {{ entry.description }}
                </span>
                <UiBadge variant="numeric">{{ entry.type }}</UiBadge>
              </div>
              <span
                class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                {{ entry.accountName }}
              </span>
            </div>

            <div class="flex flex-col items-end shrink-0">
              <span
                class="font-label text-label-lg tabular-nums"
                :class="
                  entry.amountCents < 0
                    ? 'text-light-error dark:text-dark-error'
                    : 'text-light-primary dark:text-dark-primary'
                "
              >
                {{ entry.amountCents > 0 ? '+' : '' }}{{ formatCents(entry.amountCents, currency) }}
              </span>
              <span
                class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
              >
                {{ new Date(entry.createdAt).toLocaleDateString('pt-BR') }}
              </span>
            </div>
          </div>
        </div>
      </article>
    </section>
  </div>
</template>
