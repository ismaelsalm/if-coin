<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import UiButton from '@/components/ui/UiButton.vue';
import UiDialog from '@/components/ui/UiDialog.vue';
import type { Account, AccountType } from '@/lib/api';
import { centsToInputString, parseCentsInput } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

interface Props {
  open: boolean;
  account?: Account | null;
}

const props = defineProps<Props>();
const emit = defineEmits<{ close: [] }>();
const store = useFinanceStore();

const name = ref('');
const institution = ref('');
const type = ref<AccountType>('CHECKING');
const initialBalanceText = ref('0,00');
const creditLimitText = ref('');
const closingDay = ref<number | null>(25);
const dueDay = ref<number | null>(5);
const delegatedWorkspaceIds = ref<string[]>([]);
const submitting = ref(false);
const formError = ref<string | null>(null);

const isEditing = computed(() => Boolean(props.account));
const otherWorkspaces = computed(() =>
  store.workspaces.filter((w) => w.id !== (props.account?.workspaceId ?? store.activeWorkspace?.id))
);

watch(
  () => [props.open, props.account] as const,
  ([isOpen, acc]) => {
    if (!isOpen) return;
    formError.value = null;
    if (acc) {
      name.value = acc.name;
      institution.value = acc.institution;
      type.value = acc.type;
      initialBalanceText.value = centsToInputString(acc.initialBalanceCents);
      creditLimitText.value = acc.creditLimitCents ? centsToInputString(acc.creditLimitCents) : '';
      closingDay.value = acc.closingDay ?? 25;
      dueDay.value = acc.dueDay ?? 5;
      delegatedWorkspaceIds.value = acc.delegations.map((d) => d.targetWorkspaceId);
    } else {
      name.value = '';
      institution.value = '';
      type.value = 'CHECKING';
      initialBalanceText.value = '0,00';
      creditLimitText.value = '';
      closingDay.value = 25;
      dueDay.value = 5;
      delegatedWorkspaceIds.value = [];
    }
  },
  { immediate: true }
);

function toggleDelegation(wsId: string) {
  if (delegatedWorkspaceIds.value.includes(wsId)) {
    delegatedWorkspaceIds.value = delegatedWorkspaceIds.value.filter((id) => id !== wsId);
  } else {
    delegatedWorkspaceIds.value = [...delegatedWorkspaceIds.value, wsId];
  }
}

async function handleSubmit() {
  formError.value = null;
  if (!name.value.trim() || !institution.value.trim()) {
    formError.value = 'Nome e instituição são obrigatórios.';
    return;
  }

  const initialCents = parseCentsInput(initialBalanceText.value);
  if (initialCents === null) {
    formError.value = 'Informe um saldo inicial válido (ex: 1.500,00).';
    return;
  }

  let limitCents: number | null = null;
  if (type.value === 'CREDIT_CARD' && creditLimitText.value.trim()) {
    limitCents = parseCentsInput(creditLimitText.value);
    if (limitCents === null || limitCents < 0) {
      formError.value = 'Limite de crédito inválido.';
      return;
    }
  }

  submitting.value = true;
  try {
    if (props.account) {
      await store.updateAccount(props.account.id, {
        name: name.value.trim(),
        institution: institution.value.trim(),
        creditLimitCents: type.value === 'CREDIT_CARD' ? limitCents : null,
        closingDay: type.value === 'CREDIT_CARD' ? closingDay.value : null,
        dueDay: type.value === 'CREDIT_CARD' ? dueDay.value : null,
      });

      const currentSet = new Set(props.account.delegations.map((d) => d.targetWorkspaceId));
      const nextSet = new Set(delegatedWorkspaceIds.value);
      for (const ws of otherWorkspaces.value) {
        const had = currentSet.has(ws.id);
        const wants = nextSet.has(ws.id);
        if (had !== wants) {
          await store.setDelegation(props.account.id, ws.id, wants, true);
        }
      }
    } else {
      await store.createAccount({
        name: name.value.trim(),
        institution: institution.value.trim(),
        type: type.value,
        initialBalanceCents: initialCents,
        creditLimitCents: type.value === 'CREDIT_CARD' ? limitCents : null,
        closingDay: type.value === 'CREDIT_CARD' ? closingDay.value : null,
        dueDay: type.value === 'CREDIT_CARD' ? dueDay.value : null,
      });
    }
    emit('close');
  } catch (err) {
    formError.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <UiDialog
    :open="props.open"
    :title="isEditing ? 'Editar Conta' : 'Nova Conta'"
    :description="
      isEditing
        ? 'Atualize metadados, limites ou delegações entre espaços.'
        : 'Crie uma conta real e registre seu saldo de abertura no razão.'
    "
    @close="emit('close')"
  >
    <form class="flex flex-col gap-gutter-md" @submit.prevent="handleSubmit">
      <div
        v-if="formError"
        class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
      >
        {{ formError }}
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
        <div class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
            Nome da Conta
          </label>
          <input
            v-model="name"
            type="text"
            placeholder="Ex: Nubank Corrente"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-body text-body-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
          />
        </div>

        <div class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
            Instituição
          </label>
          <input
            v-model="institution"
            type="text"
            placeholder="Ex: Nubank, Inter, XP"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-body text-body-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
          />
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
        <div class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
            Tipo
          </label>
          <select
            v-model="type"
            :disabled="isEditing"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-body text-body-md disabled:opacity-60 focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
          >
            <option value="CHECKING">Conta Corrente</option>
            <option value="SAVINGS">Caixinha / Poupança</option>
            <option value="CREDIT_CARD">Cartão de Crédito</option>
            <option value="INVESTMENT">Investimentos</option>
            <option value="CASH">Carteira (Espécie)</option>
          </select>
        </div>

        <div class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
            Saldo Inicial ({{ store.activeWorkspace?.currency ?? 'BRL' }})
          </label>
          <input
            v-model="initialBalanceText"
            type="text"
            :disabled="isEditing"
            placeholder="0,00"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-mono text-body-md tabular-nums disabled:opacity-60 focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
          />
        </div>
      </div>

      <!-- Credit Card Settings -->
      <div
        v-if="type === 'CREDIT_CARD'"
        class="p-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low grid grid-cols-3 gap-gutter-md"
      >
        <div class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Limite (R$)
          </label>
          <input
            v-model="creditLimitText"
            type="text"
            placeholder="15.000,00"
            class="h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-mono text-body-sm tabular-nums"
          />
        </div>
        <div class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Fechamento (Dia)
          </label>
          <input
            v-model.number="closingDay"
            type="number"
            min="1"
            max="31"
            class="h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-mono text-body-sm tabular-nums"
          />
        </div>
        <div class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Vencimento (Dia)
          </label>
          <input
            v-model.number="dueDay"
            type="number"
            min="1"
            max="31"
            class="h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-mono text-body-sm tabular-nums"
          />
        </div>
      </div>

      <!-- Option A Cross-Workspace Delegation (Edit mode) -->
      <div
        v-if="isEditing && otherWorkspaces.length > 0"
        class="p-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex flex-col gap-gutter-sm"
      >
        <span class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
          Delegar transparência para outro espaço (Opção A)
        </span>
        <div class="flex flex-wrap gap-gutter-sm">
          <label
            v-for="ws in otherWorkspaces"
            :key="ws.id"
            class="inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container cursor-pointer font-label text-label-sm"
          >
            <input
              type="checkbox"
              :checked="delegatedWorkspaceIds.includes(ws.id)"
              @change="toggleDelegation(ws.id)"
            />
            <span>{{ ws.name }}</span>
          </label>
        </div>
      </div>

      <footer class="flex items-center justify-end gap-gutter-sm pt-gutter-sm">
        <UiButton variant="secondary" @click="emit('close')">Cancelar</UiButton>
        <UiButton variant="success" type="submit" :disabled="submitting">
          {{ submitting ? 'Salvando...' : isEditing ? 'Salvar Alterações' : 'Criar Conta' }}
        </UiButton>
      </footer>
    </form>
  </UiDialog>
</template>
