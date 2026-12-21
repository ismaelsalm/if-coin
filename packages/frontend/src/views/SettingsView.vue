<script setup lang="ts">
import { ref } from 'vue';
import { Plus } from 'lucide-vue-next';
import UiBadge from '@/components/ui/UiBadge.vue';
import UiButton from '@/components/ui/UiButton.vue';
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();

const wsName = ref('');
const wsCurrency = ref('BRL');
const wsShared = ref(false);
const saving = ref(false);
const msg = ref<string | null>(null);

async function handleCreateWorkspace() {
  if (!wsName.value.trim()) return;
  saving.value = true;
  msg.value = null;
  try {
    await store.createWorkspace({
      name: wsName.value.trim(),
      currency: wsCurrency.value,
      isShared: wsShared.value,
    });
    wsName.value = '';
    wsShared.value = false;
    msg.value = 'Espaço de trabalho criado e ativado.';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-section max-w-3xl">
    <div class="pb-gutter-lg border-b border-light-outline-variant dark:border-dark-outline-variant">
      <h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
        Configurações e Espaços de Trabalho
      </h1>
      <p
        class="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        Gerencie seus espaços isolados (Pessoal, Casa, Venture) e moeda padrão.
      </p>
    </div>

    <section
      class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col gap-gutter-md"
    >
      <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
        Espaços Disponíveis
      </h2>
      <div class="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
        <div
          v-for="ws in store.workspaces"
          :key="ws.id"
          class="py-gutter-sm flex items-center justify-between gap-gutter-md"
        >
          <div class="flex items-center gap-gutter-sm">
            <span class="font-label text-label-lg">{{ ws.name }}</span>
            <UiBadge variant="numeric">{{ ws.currency }}</UiBadge>
            <UiBadge variant="status">{{ ws.isShared ? 'Compartilhado' : 'Pessoal' }}</UiBadge>
          </div>
          <UiButton
            size="sm"
            :variant="ws.id === store.activeWorkspace?.id ? 'primary' : 'secondary'"
            @click="store.switchWorkspace(ws.id)"
          >
            {{ ws.id === store.activeWorkspace?.id ? 'Ativo' : 'Ativar' }}
          </UiButton>
        </div>
      </div>
    </section>

    <section
      class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col gap-gutter-md"
    >
      <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
        Criar Novo Espaço
      </h2>

      <div
        v-if="msg"
        class="px-gutter-md py-gutter-sm rounded bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-body text-body-sm"
      >
        {{ msg }}
      </div>

      <form class="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md items-end" @submit.prevent="handleCreateWorkspace">
        <div class="flex flex-col gap-gutter-xs sm:col-span-2">
          <label class="font-label text-label-md">Nome do Espaço</label>
          <input
            v-model="wsName"
            type="text"
            placeholder="Ex: Casa Praia ou Projeto X"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-body text-body-md"
          />
        </div>
        <div class="flex flex-col gap-gutter-xs">
          <label class="font-label text-label-md">Moeda</label>
          <select
            v-model="wsCurrency"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-mono text-body-md"
          >
            <option value="BRL">BRL (R$)</option>
            <option value="USD">USD ($)</option>
            <option value="EUR">EUR (€)</option>
          </select>
        </div>

        <label class="sm:col-span-2 inline-flex items-center gap-gutter-sm font-label text-label-md cursor-pointer">
          <input v-model="wsShared" type="checkbox" />
          <span>Espaço compartilhado (Apartamento / Venture)</span>
        </label>

        <div class="flex justify-end">
          <UiButton variant="primary" type="submit" :disabled="saving">
            <Plus class="w-4 h-4" />
            <span>Criar Espaço</span>
          </UiButton>
        </div>
      </form>
    </section>
  </div>
</template>
