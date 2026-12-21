<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { CheckSquare, Flag, Wand2 } from 'lucide-vue-next';
import UiButton from '@/components/ui/UiButton.vue';
import type { Account } from '@/lib/api';
import { centsToInputString, formatCents, parseCentsInput } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

interface Props {
  account: Account;
}

const props = defineProps<Props>();
const emit = defineEmits<{ done: [] }>();
const store = useFinanceStore();

const realInput = ref('');
const saving = ref(false);

watch(
  () => props.account,
  (acc) => {
    const initialCents = acc.lastCheckedCents ?? acc.currentBalanceCents;
    realInput.value = centsToInputString(initialCents);
  },
  { immediate: true }
);

const parsedActualCents = computed(() => parseCentsInput(realInput.value));

const diffCents = computed(() => {
  if (parsedActualCents.value === null) return 0;
  return parsedActualCents.value - props.account.currentBalanceCents;
});

const diffSummary = computed(() => {
  if (parsedActualCents.value === null) return 'Informe um valor válido';
  if (diffCents.value < 0) {
    return `${formatCents(diffCents.value, props.account.currency)} (Despesa ausente)`;
  }
  if (diffCents.value > 0) {
    return `+${formatCents(diffCents.value, props.account.currency)} (Depósito não lançado)`;
  }
  return `${formatCents(0, props.account.currency)} (Saldo exato)`;
});

async function submitFlagOnly() {
  if (parsedActualCents.value === null) return;
  saving.value = true;
  try {
    await store.reconcileAccount(props.account.id, parsedActualCents.value, false);
    emit('done');
  } finally {
    saving.value = false;
  }
}

async function submitAdjustment() {
  if (parsedActualCents.value === null) return;
  saving.value = true;
  try {
    await store.reconcileAccount(
      props.account.id,
      parsedActualCents.value,
      true,
      'Ajuste de conferência de saldo'
    );
    emit('done');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div
    class="border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-lg flex flex-col gap-gutter-lg"
  >
    <div class="flex items-center justify-between gap-gutter-md">
      <div class="flex items-center gap-gutter-sm">
        <CheckSquare class="w-4 h-4 text-light-warning dark:text-dark-warning" />
        <h4 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
          Conferência de Saldo
        </h4>
      </div>
      <span
        class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        {{
          props.account.lastCheckedAt
            ? `Última checagem: ${new Date(props.account.lastCheckedAt).toLocaleDateString('pt-BR')}`
            : 'Nunca verificado'
        }}
      </span>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg items-end">
      <div
        class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-md flex flex-col gap-gutter-xs"
      >
        <span
          class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Saldo Esperado no Razão
        </span>
        <span
          class="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tabular-nums"
        >
          {{ formatCents(props.account.currentBalanceCents, props.account.currency) }}
        </span>
      </div>

      <div class="flex flex-col gap-gutter-xs">
        <label
          :for="`real-balance-${props.account.id}`"
          class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
        >
          Saldo Real no Banco
        </label>
        <input
          :id="`real-balance-${props.account.id}`"
          v-model="realInput"
          type="text"
          class="w-full h-10 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-mono text-label-lg tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary"
        />
      </div>

      <div
        class="rounded border p-gutter-md flex flex-col gap-gutter-xs"
        :class="
          diffCents === 0
            ? 'border-light-primary dark:border-dark-primary bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container'
            : 'border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container'
        "
      >
        <span class="font-label text-label-sm">Diferença (Dif)</span>
        <span class="font-mono text-title-md tabular-nums">{{ diffSummary }}</span>
      </div>
    </div>

    <div
      class="flex flex-wrap items-center justify-end gap-gutter-md pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant"
    >
      <UiButton
        variant="secondary"
        :disabled="saving || parsedActualCents === null"
        @click="submitFlagOnly"
      >
        <Flag class="w-4 h-4" />
        <span>{{ diffCents === 0 ? 'Confirmar Conciliado' : 'Manter Sinalizado e Investigar' }}</span>
      </UiButton>

      <UiButton
        v-if="diffCents !== 0"
        variant="destructive"
        :disabled="saving || parsedActualCents === null"
        @click="submitAdjustment"
      >
        <Wand2 class="w-4 h-4" />
        <span>Criar Lançamento de Ajuste</span>
      </UiButton>
    </div>
  </div>
</template>
