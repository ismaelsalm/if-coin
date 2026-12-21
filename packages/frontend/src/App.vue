<script setup lang="ts">
import { onMounted } from 'vue';
import { RouterView } from 'vue-router';
import AppShell from '@/components/layout/AppShell.vue';
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();

onMounted(() => {
  store.init();
});
</script>

<template>
  <AppShell>
    <RouterView />
  </AppShell>
</template>
