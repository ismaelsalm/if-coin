<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, PiggyBank } from 'lucide-vue-next';
import UiButton from '@/components/ui/UiButton.vue';
import UiDialog from '@/components/ui/UiDialog.vue';
import type { Envelope } from '@/lib/api';
import { centsToInputString, formatCents, parseCentsInput } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();
const currency = computed(() => store.activeWorkspace?.currency ?? 'BRL');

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
    <div
      class="flex flex-wrap items-center justify-between gap-gutter-lg pb-gutter-lg border-b border-light-outline-variant dark:border-dark-outline-variant"
    >
      <div class="flex flex-col gap-gutter-xs">
        <h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
          Envelopes Virtuais e Metas
        </h1>
        <p
          class="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Aloque reservas virtuais sobre o saldo real das suas contas bancárias (Modelo 2).
        </p>
      </div>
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
